import "server-only";
import type { DateRange } from "@/core/tenant/period";
import { deductionFor, markDepositsDeducted, releaseDeposits } from "./deposits";
import { cancelApprovals, requestApproval, requiresApproval } from "@/core/approvals";
import { audit } from "@/core/audit";
import type { Db } from "@/core/db/client";
import { emit } from "@/core/events";
import { businessRule, notFound } from "@/core/errors";
import { sendMail } from "@/core/mail";
import { computeLine, d, splitInstallments, type Decimal, type Numeric } from "@/core/money";
import { nextNumber } from "@/core/numbering";
import type { TenantContext } from "@/core/tenant/context";
import "@/modules/registry";
import { assertOrgRefs } from "@/modules/org/service";
import { assertProject } from "@/modules/projects/refs";
import { formatMoney } from "@/lib/reference-data";
import type { z } from "zod";
import { lineData, parseDate, resolveLines } from "@/core/documents/lines";
import { getOrder, refreshOrderStatus } from "./orders";
import { autoCertify } from "./fne/service";
import type { creditNoteSchema, invoiceSchema, invoiceTrackingSchema, issueInvoiceSchema, reminderSchema, updateInvoiceSchema } from "./schemas";

type Ctx = TenantContext;
const blank = (v?: string | null) => (v && v.trim() ? v.trim() : null);
const DAY = 86_400_000;

// ── Calculs ───────────────────────────────────────────────────

export const invoiceBalance = (inv: { total: Numeric; amountPaid: Numeric; creditedAmount: Numeric }): Decimal => d(inv.total).minus(d(inv.amountPaid)).minus(d(inv.creditedAmount));

const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };

export function isOverdue(inv: { status: string; dueDate: Date | null; total: Numeric; amountPaid: Numeric; creditedAmount: Numeric }, today = startOfToday()) {
  return (inv.status === "ISSUED" || inv.status === "PARTIALLY_PAID") && inv.dueDate !== null && inv.dueDate < today && invoiceBalance(inv).gt(0);
}

/** Jours de retard d'une facture échue (0 si non échue). */
export const daysLate = (due: Date | null) => (due ? Math.max(0, Math.floor((startOfToday().getTime() - due.getTime()) / DAY) + 0) : 0);

export type InvoiceStatusT = "DRAFT" | "ISSUED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED";

/** Recalcule le statut d'une facture émise d'après ses encaissements et avoirs. */
export async function applyInvoiceSettlement(tx: Db, invoiceId: string) {
  const inv = await tx.invoice.findFirstOrThrow({ where: { id: invoiceId } });
  if (inv.status === "DRAFT" || inv.status === "CANCELLED") return inv;
  const balance = invoiceBalance(inv);
  const status: InvoiceStatusT = balance.lte(0) ? "PAID" : d(inv.amountPaid).gt(0) ? "PARTIALLY_PAID" : "ISSUED";
  return status === inv.status ? inv : tx.invoice.update({ where: { id: invoiceId }, data: { status } });
}

/** Solde client : encours (factures émises non soldées), part échue et trop-perçu. */
export async function customerBalance(ctx: Pick<Ctx, "db">, customerId: string) {
  const invs = await ctx.db.invoice.findMany({ where: { customerId, status: { in: ["ISSUED", "PARTIALLY_PAID", "PAID"] } }, select: { status: true, dueDate: true, total: true, amountPaid: true, creditedAmount: true } });
  let outstanding = d(0);
  let overdue = d(0);
  let credit = d(0);
  for (const i of invs) {
    const b = invoiceBalance(i);
    if (b.gt(0)) { outstanding = outstanding.plus(b); if (isOverdue(i)) overdue = overdue.plus(b); } else if (b.lt(0)) credit = credit.plus(b.neg());
  }
  return { outstanding, overdue, credit };
}

// ── Lecture ───────────────────────────────────────────────────

export async function listInvoices(ctx: Ctx, p: { q?: string; status?: InvoiceStatusT | "OVERDUE"; customerId?: string; period?: DateRange; due?: DateRange; skip: number; take: number }) {
  const today = startOfToday();
  const where = {
    ...(p.period ? { issueDate: p.period } : {}),
    ...(p.due && (p.due.gte || p.due.lt) ? { dueDate: p.status === "OVERDUE" ? { ...p.due, lt: p.due.lt && p.due.lt < today ? p.due.lt : today } : p.due } : {}),
    ...(p.status === "OVERDUE" ? { status: { in: ["ISSUED", "PARTIALLY_PAID"] as InvoiceStatusT[] }, dueDate: { lt: today } } : p.status ? { status: p.status } : {}),
    ...(p.customerId ? { customerId: p.customerId } : {}),
    ...(p.q ? { OR: [{ number: { contains: p.q, mode: "insensitive" as const } }, { customerOrderRef: { contains: p.q, mode: "insensitive" as const } }, { customer: { name: { contains: p.q, mode: "insensitive" as const } } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    ctx.db.invoice.count({ where }),
    ctx.db.invoice.findMany({ where, orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }], skip: p.skip, take: p.take, include: { customer: { select: { id: true, name: true } } } }),
  ]);
  return { total, rows };
}

export async function getInvoice(ctx: Ctx, id: string) {
  const inv = await ctx.db.invoice.findFirst({
    where: { id },
    include: {
      lines: { orderBy: { position: "asc" } }, customer: true, installments: { orderBy: { position: "asc" } },
      payments: { orderBy: { date: "desc" } }, creditNotes: { orderBy: { createdAt: "desc" } }, reminders: { orderBy: { sentAt: "desc" } },
    },
  });
  if (!inv) throw notFound("Facture");
  return inv;
}

async function assertCustomer(ctx: Ctx, customerId: string) {
  const c = await ctx.db.customer.findFirst({ where: { id: customerId, deletedAt: null } });
  if (!c) throw notFound("Client");
  if (!c.isActive) throw businessRule("Ce client est inactif.");
  return c;
}

// ── Création / modification (brouillon) ───────────────────────

export async function createInvoice(ctx: Ctx, input: z.output<typeof invoiceSchema>) {
  const customer = await assertCustomer(ctx, input.customerId);
  await assertOrgRefs(ctx.db, { branchId: input.branchId, costCenterId: input.costCenterId });
  await assertProject(ctx.db, input.projectId);
  const { lines, totals } = await resolveLines(ctx, input.lines);
  const issue = parseDate(input.issueDate) ?? new Date();
  const inv = await ctx.db.invoice.create({
    data: {
      companyId: ctx.company.id, customerId: customer.id, status: "DRAFT", issueDate: issue, dueDate: parseDate(input.dueDate) ?? new Date(issue.getTime() + customer.paymentTermsDays * DAY),
      customerOrderRef: blank(input.customerOrderRef), receivedDate: parseDate(input.receivedDate), servicePeriod: blank(input.servicePeriod),
      currency: ctx.company.currency, ...totals, notes: blank(input.notes), terms: blank(input.terms), costCenterId: input.costCenterId || null, branchId: input.branchId || null, projectId: input.projectId || null, createdById: ctx.user.id,
      lines: { create: lines.map((l) => ({ companyId: ctx.company.id, ...lineData(l) })) },
    },
  });
  await audit(ctx, { action: "invoice.create", resource: "Invoice", resourceId: inv.id, summary: `${ctx.user.name} a créé une facture brouillon pour ${customer.name}.`, after: { total: totals.total } });
  return inv;
}

export async function updateInvoice(ctx: Ctx, input: z.output<typeof updateInvoiceSchema>) {
  const before = await getInvoice(ctx, input.id);
  if (before.status !== "DRAFT") throw businessRule("Une facture émise n'est plus modifiable : annulez-la ou émettez un avoir.");
  const customer = await assertCustomer(ctx, input.customerId);
  await assertOrgRefs(ctx.db, { branchId: input.branchId, costCenterId: input.costCenterId });
  await assertProject(ctx.db, input.projectId);
  const { lines, totals } = await resolveLines(ctx, input.lines);
  const issue = parseDate(input.issueDate) ?? before.issueDate;
  // Les lignes sont recréées : celles qui viennent d'une commande gardent leur lien (même client, même désignation et même article),
  // sans quoi les quantités facturées de la commande et le suivi par bon de commande seraient perdus.
  const linked = customer.id === before.customerId ? before.lines.filter((l) => l.orderLineId) : [];
  const orderLineFor = (l: (typeof lines)[number]) => {
    const i = linked.findIndex((o) => o.description === l.description && (o.productId ?? null) === l.productId);
    return i < 0 ? null : linked.splice(i, 1)[0]!.orderLineId;
  };
  const after = await ctx.tx(async (tx) => {
    await tx.invoiceLine.deleteMany({ where: { invoiceId: input.id } });
    return tx.invoice.update({
      where: { id: input.id },
      data: {
        customerId: customer.id, issueDate: issue, dueDate: parseDate(input.dueDate) ?? new Date(issue.getTime() + customer.paymentTermsDays * DAY), ...totals, notes: blank(input.notes), terms: blank(input.terms),
        customerOrderRef: blank(input.customerOrderRef), receivedDate: parseDate(input.receivedDate), servicePeriod: blank(input.servicePeriod),
        costCenterId: input.costCenterId || null, branchId: input.branchId || null, projectId: input.projectId || null, lines: { create: lines.map((l) => ({ companyId: ctx.company.id, ...lineData(l), orderLineId: orderLineFor(l) })) },
      },
    });
  });
  await audit(ctx, { action: "invoice.update", resource: "Invoice", resourceId: after.id, summary: `${ctx.user.name} a modifié la facture brouillon.`, before: { total: before.total }, after: { total: totals.total } });
  return after;
}

export async function deleteInvoice(ctx: Ctx, id: string) {
  const inv = await getInvoice(ctx, id);
  if (inv.status !== "DRAFT") throw businessRule("Seule une facture en brouillon peut être supprimée.");
  await ctx.tx(async (tx) => {
    if (inv.quoteId) await tx.quote.updateMany({ where: { id: inv.quoteId, convertedInvoiceId: id }, data: { status: "ACCEPTED", convertedInvoiceId: null } });
    await cancelApprovals(tx, "discount", id);
    await releaseDeposits(tx, id);
    await tx.invoice.delete({ where: { id } });
  });
  await audit(ctx, { action: "invoice.delete", resource: "Invoice", resourceId: id, summary: `${ctx.user.name} a supprimé une facture brouillon.` });
}

/** Commande → facture brouillon : quantités restant à facturer, sans ressaisie. */
export async function createInvoiceFromOrder(ctx: Ctx, orderId: string, opts: { onlyDelivered?: boolean } = {}) {
  const order = await getOrder(ctx, orderId);
  if (order.status === "DRAFT" || order.status === "CANCELLED") throw businessRule("Confirmez la commande avant de la facturer.");
  const toInvoice = order.lines
    .map((l) => ({ l, qty: (opts.onlyDelivered ? d(l.deliveredQty) : d(l.quantity)).minus(l.invoicedQty) }))
    .filter((x) => x.qty.gt(0));
  if (toInvoice.length === 0) throw businessRule("Tout a déjà été facturé pour cette commande.");
  const issue = new Date();
  const lines = toInvoice.map(({ l, qty }, i) => {
    const a = computeLine({ quantity: qty, unitPrice: l.unitPrice, discountPct: l.discountPct, taxRate: l.taxRate }, order.currency);
    return { companyId: ctx.company.id, position: i, orderLineId: l.id, productId: l.productId, description: l.description, unit: l.unit, quantity: qty.toString(), unitPrice: l.unitPrice.toString(), discountPct: l.discountPct.toString(), taxId: l.taxId, taxRate: l.taxRate.toString(), netAmount: a.net.toString(), taxAmount: a.tax.toString(), total: a.total.toString(), gross: a.gross, discount: a.discount };
  });
  const sum = (f: (x: (typeof lines)[number]) => Numeric) => lines.reduce((a, x) => a.plus(d(f(x))), d(0));
  const inv = await ctx.tx(async (tx) => {
    // acomptes déjà facturés : déduits par des lignes négatives (voir deposits.ts)
    const ded = await deductionFor(tx, ctx.company.id, { orderId: order.id, quoteId: order.quoteId }, order.currency, sum((x) => x.total), lines.length);
    const created = await tx.invoice.create({
      data: {
        companyId: ctx.company.id, customerId: order.customerId, orderId: order.id, quoteId: order.quoteId, customerOrderRef: order.customerRef, customerGlobalRef: order.customerGlobalRef, status: "DRAFT", issueDate: issue, dueDate: new Date(issue.getTime() + order.customer.paymentTermsDays * DAY), currency: order.currency,
        subtotal: sum((x) => x.gross).plus(ded?.gross ?? 0).toString(), discountTotal: sum((x) => x.discount).toString(), taxTotal: sum((x) => x.taxAmount).plus(ded?.tax ?? 0).toString(), total: sum((x) => x.total).plus(ded?.total ?? 0).toString(), notes: order.notes, createdById: ctx.user.id,
        lines: { create: [...lines.map(({ gross: _g, discount: _d, ...rest }) => rest), ...(ded?.lines ?? [])] },
      },
    });
    if (ded) await markDepositsDeducted(tx, ded.depositIds, created.id);
    return created;
  });
  await audit(ctx, { action: "invoice.create", resource: "Invoice", resourceId: inv.id, summary: `${ctx.user.name} a créé une facture brouillon depuis la commande ${order.number}.`, after: { orderId } });
  return inv;
}

// ── Émission / annulation ─────────────────────────────────────

/**
 * Remise commerciale : si les règles de validation de l'entreprise (type « Remises commerciales ») l'exigent pour ce montant de remise,
 * la facture ne peut être émise qu'après approbation. Une demande approuvée vaut pour CE montant de remise : si la remise change,
 * une nouvelle validation est nécessaire. La demande est créée (et conservée) avant de refuser l'émission.
 */
async function ensureDiscountApproved(ctx: Ctx, inv: { id: string; discountTotal: Numeric; currency: string }, customerName: string) {
  const discount = d(inv.discountTotal);
  if (discount.lte(0) || !(await requiresApproval(ctx, "discount", discount))) return;
  const last = await ctx.db.approvalRequest.findFirst({ where: { resourceType: "discount", resourceId: inv.id }, orderBy: { createdAt: "desc" } });
  const same = last !== null && d(last.amount).eq(discount);
  const money = formatMoney(discount.toNumber(), inv.currency);
  if (last?.status === "APPROVED" && same) return;
  if (last?.status === "PENDING" && same) throw businessRule(`La remise de ${money} est en attente de validation (menu « Validations »).`);
  if (last?.status === "REJECTED" && same) throw businessRule(`La remise de ${money} a été refusée : modifiez-la avant d'émettre la facture.`);
  await ctx.tx((tx) => requestApproval(tx, ctx, { type: "discount", resourceId: inv.id, title: `Remise de ${money} — facture de ${customerName}`, amount: discount, detail: `${ctx.user.name} demande la validation d'une remise de ${money} (client ${customerName}).` }));
  throw businessRule(`Une remise de ${money} doit être validée avant l'émission de la facture. La demande vient d'être envoyée aux validateurs.`);
}

export async function issueInvoice(ctx: Ctx, input: z.output<typeof issueInvoiceSchema>) {
  const inv = await getInvoice(ctx, input.id);
  if (inv.status !== "DRAFT") throw businessRule("Cette facture est déjà émise.");
  if (inv.lines.length === 0 || d(inv.total).lte(0)) throw businessRule("Une facture doit avoir un montant positif.");
  const customer = await assertCustomer(ctx, inv.customerId);
  await ensureDiscountApproved(ctx, inv, customer.name);

  if (customer.creditLimit) {
    const { outstanding } = await customerBalance(ctx, customer.id);
    if (outstanding.plus(inv.total).gt(customer.creditLimit)) {
      if (!(input.allowOverLimit && ctx.can("sales.discount.approve"))) {
        throw businessRule(`Plafond de crédit dépassé pour ${customer.name} : encours ${formatMoney(outstanding.toNumber(), inv.currency)} + cette facture > plafond ${formatMoney(d(customer.creditLimit).toNumber(), inv.currency)}.`);
      }
    }
  }

  const issued = await ctx.tx(async (tx) => {
    const issueDate = inv.issueDate;
    const number = await nextNumber(tx, ctx.company.id, "invoice", issueDate);
    const due = inv.dueDate ?? new Date(issueDate.getTime() + customer.paymentTermsDays * DAY);
    const parts = splitInstallments(inv.total, input.installments, inv.currency);
    await tx.invoiceInstallment.createMany({ data: parts.map((amount, i) => ({ companyId: ctx.company.id, invoiceId: inv.id, position: i, dueDate: new Date(due.getTime() + i * 30 * DAY), amount: amount.toString() })) });

    // rattachement à la commande : quantités facturées
    const orderIds = new Set<string>();
    for (const l of inv.lines) {
      if (!l.orderLineId) continue;
      const ol = await tx.orderLine.findFirst({ where: { id: l.orderLineId } });
      if (!ol) continue;
      const next = d(ol.invoicedQty).plus(l.quantity);
      if (next.gt(ol.quantity)) throw businessRule(`« ${ol.description} » : la quantité facturée dépasserait la commande.`);
      await tx.orderLine.update({ where: { id: ol.id }, data: { invoicedQty: next.toString() } });
      orderIds.add(ol.orderId);
    }
    for (const oid of orderIds) await refreshOrderStatus(tx, oid);

    const res = await tx.invoice.update({ where: { id: inv.id }, data: { number, status: "ISSUED", issuedAt: new Date(), dueDate: due } });
    await emit(tx, ctx, "invoice.issued", { invoiceId: inv.id });
    return res;
  });
  await audit(ctx, { action: "invoice.issue", resource: "Invoice", resourceId: inv.id, summary: `${ctx.user.name} a émis la facture ${issued.number} (${customer.name}, ${formatMoney(d(inv.total).toNumber(), inv.currency)}).`, after: { number: issued.number, total: inv.total } });
  // certification FNE (si activée) APRÈS l'émission : un refus ou une panne de la FNE n'annule jamais l'émission,
  // l'état est enregistré sur la facture et la certification peut être relancée depuis sa fiche
  const fne = await autoCertify(ctx, "invoice", inv.id, { template: input.fneTemplate, paymentMethod: input.fnePaymentMethod });
  return Object.assign(issued, { fne });
}

/**
 * Suivi d'une facture émise, modifiable depuis le rapport « Suivi des factures » :
 *  - toujours : n° de BC client et global, date de réception, période facturée, désignation, unité et quantité commandée des lignes ;
 *  - sur une facture REPRISE (registre FNE, soldes d'ouverture : ni écriture comptable ni mouvement de stock) : le détail des
 *    lignes (quantités, prix, lignes ajoutées ou retirées), à condition que le total HT reste celui de la facture certifiée.
 *    La TVA et le TTC de la facture ne changent jamais.
 * Le client, le numéro, la date d'émission et les montants certifiés ne se modifient pas.
 */
async function trackingState(ctx: Ctx, id: string) {
  const inv = await ctx.db.invoice.findFirst({
    where: { id },
    select: {
      id: true, number: true, status: true, issueDate: true, currency: true, importSource: true, customerOrderRef: true, customerGlobalRef: true, receivedDate: true, servicePeriod: true,
      subtotal: true, discountTotal: true, taxTotal: true, total: true, amountPaid: true, creditedAmount: true, dueDate: true, customer: { select: { name: true } },
      payments: { where: { status: { not: "CANCELLED" } }, orderBy: [{ date: "asc" }, { createdAt: "asc" }], select: { id: true, number: true, date: true, amount: true, method: true, reference: true, status: true } }, order: { select: { customerRef: true, customerGlobalRef: true } },
      lines: { orderBy: { position: "asc" }, select: { id: true, orderLineId: true, productId: true, description: true, unit: true, quantity: true, orderedQty: true, unitPrice: true, discountPct: true, taxRate: true, netAmount: true } },
    },
  });
  if (!inv) throw notFound("Facture");
  const orderLines = inv.lines.some((l) => l.orderLineId)
    ? await ctx.db.orderLine.findMany({ where: { id: { in: inv.lines.map((l) => l.orderLineId).filter((x): x is string => Boolean(x)) } }, select: { id: true, quantity: true } })
    : [];
  const credited = await ctx.db.creditNoteLine.count({ where: { invoiceLineId: { in: inv.lines.map((l) => l.id) } } });
  const rates = new Set(inv.lines.map((l) => d(l.taxRate).toString()));
  const lockedReason = inv.status === "CANCELLED" ? "Facture annulée."
    : !inv.importSource ? "Facture émise depuis Global Gest : ses quantités et ses prix sont comptabilisés. Pour les corriger, émettez un avoir."
    : credited > 0 ? "Un avoir porte sur les lignes de cette facture : leurs quantités et prix ne se modifient plus."
    : inv.lines.some((l) => l.orderLineId || l.productId || !d(l.discountPct).isZero()) || rates.size > 1 ? "Les lignes de cette facture sont reliées à une commande, à des articles ou à plusieurs taux de TVA : seules les désignations se corrigent."
    : null;
  return { inv, orderQty: new Map(orderLines.map((o) => [o.id, o.quantity])), lockedReason };
}

/** Données de la fenêtre « Modifier la facture » du rapport de suivi. */
export async function getInvoiceTracking(ctx: Ctx, id: string) {
  const { inv, orderQty, lockedReason } = await trackingState(ctx, id);
  const day = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : "");
  return {
    id: inv.id, number: inv.number ?? "", customer: inv.customer.name, issueDate: day(inv.issueDate), currency: inv.currency, status: inv.status,
    customerOrderRef: inv.customerOrderRef ?? inv.order?.customerRef ?? "", customerGlobalRef: inv.customerGlobalRef ?? inv.order?.customerGlobalRef ?? "",
    receivedDate: day(inv.receivedDate), servicePeriod: inv.servicePeriod ?? "",
    net: d(inv.subtotal).minus(inv.discountTotal).toNumber(), taxTotal: d(inv.taxTotal).toNumber(), total: d(inv.total).toNumber(),
    amountsEditable: lockedReason === null, lockedReason,
    dueDate: day(inv.dueDate), paid: d(inv.amountPaid).toNumber(), credited: d(inv.creditedAmount).toNumber(),
    balance: d(inv.total).minus(inv.amountPaid).minus(inv.creditedAmount).toNumber(),
    payments: inv.payments.map((p) => ({ id: p.id, number: p.number, date: day(p.date), amount: d(p.amount).toNumber(), method: p.method, reference: p.reference ?? "", status: p.status })),
    lines: inv.lines.map((l) => ({
      id: l.id, description: l.description, unit: l.unit, quantity: d(l.quantity).toNumber(), unitPrice: d(l.unitPrice).toNumber(), netAmount: d(l.netAmount).toNumber(),
      // quantité commandée : celle de la ligne de commande quand la facture en vient (non modifiable ici), sinon celle saisie
      orderedQty: l.orderLineId ? (orderQty.has(l.orderLineId) ? d(orderQty.get(l.orderLineId)!).toNumber() : null) : l.orderedQty === null ? null : d(l.orderedQty).toNumber(),
      fromOrder: Boolean(l.orderLineId),
    })),
  };
}

export async function updateInvoiceTracking(ctx: Ctx, input: z.output<typeof invoiceTrackingSchema>) {
  const { inv, lockedReason } = await trackingState(ctx, input.id);
  if (inv.status === "CANCELLED") throw businessRule("Facture annulée : son suivi n'est plus modifiable.");
  const day = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : null);
  // champ absent = inchangé ; champ vide = effacé
  const keep = <T,>(v: string | undefined, cur: T, parse: (x: string) => T) => (v === undefined ? cur : parse(v));
  const data = {
    customerOrderRef: keep(input.customerOrderRef, inv.customerOrderRef, blank), customerGlobalRef: keep(input.customerGlobalRef, inv.customerGlobalRef, blank),
    receivedDate: keep(input.receivedDate, inv.receivedDate, parseDate), servicePeriod: keep(input.servicePeriod, inv.servicePeriod, blank),
  };
  if (data.receivedDate && inv.issueDate && day(data.receivedDate)! < day(inv.issueDate)!) throw businessRule("La date de réception ne peut pas précéder la date d'émission de la facture.");
  const qtyOf = (v: number | "" | null | undefined) => (v === "" || v === null || v === undefined ? null : d(v));
  const sameNum = (a: Decimal | null, b: Decimal | null) => (a === null || b === null ? a === b : a.eq(b));

  type LineOp = { kind: "update"; id: string; description: string; unit: string; orderedQty: Decimal | null } | { kind: "replace"; rows: { description: string; unit: string; orderedQty: Decimal | null; quantity: Decimal; unitPrice: Decimal; net: Decimal; tax: Decimal }[] };
  let op: LineOp[] = [];
  if (input.lines) {
    const byId = new Map(inv.lines.map((l) => [l.id, l]));
    const unchangedAmounts = input.lines.length === inv.lines.length && input.lines.every((l) => {
      const cur = l.id ? byId.get(l.id) : undefined;
      return cur && d(cur.quantity).eq(l.quantity) && d(cur.unitPrice).eq(l.unitPrice);
    });
    if (unchangedAmounts) {
      op = input.lines.map((l) => {
        const cur = byId.get(l.id!)!;
        return { kind: "update" as const, id: cur.id, description: l.description, unit: l.unit || cur.unit, orderedQty: cur.orderLineId ? (cur.orderedQty === null ? null : d(cur.orderedQty)) : qtyOf(l.orderedQty) };
      }).filter((u) => { const cur = byId.get(u.id)!; return u.description !== cur.description || u.unit !== cur.unit || !sameNum(u.orderedQty, cur.orderedQty === null ? null : d(cur.orderedQty)); });
    } else {
      if (lockedReason) throw businessRule(lockedReason);
      const rate = d(inv.lines[0]?.taxRate ?? 0);
      const rows = input.lines.map((l) => {
        const a = computeLine({ quantity: l.quantity, unitPrice: l.unitPrice, discountPct: 0, taxRate: rate }, inv.currency);
        return { description: l.description, unit: l.unit || "unité", orderedQty: qtyOf(l.orderedQty), quantity: d(l.quantity), unitPrice: d(l.unitPrice), net: a.net, tax: a.tax };
      });
      const certifiedNet = d(inv.subtotal).minus(inv.discountTotal);
      const net = rows.reduce((acc, r) => acc.plus(r.net), d(0));
      if (!net.eq(certifiedNet)) {
        throw businessRule(`Le total HT des lignes (${formatMoney(net.toNumber(), inv.currency)}) doit rester égal au total HT de la facture certifiée (${formatMoney(certifiedNet.toNumber(), inv.currency)}).`);
      }
      // la TVA certifiée ne bouge pas : l'écart d'arrondi éventuel est porté par la ligne la plus importante
      const gap = d(inv.taxTotal).minus(rows.reduce((acc, r) => acc.plus(r.tax), d(0)));
      if (!gap.isZero()) { const big = rows.reduce((m, r, i) => (r.net.gt(rows[m]!.net) ? i : m), 0); rows[big]!.tax = rows[big]!.tax.plus(gap); }
      op = [{ kind: "replace", rows }];
    }
  }

  const before = { customerOrderRef: inv.customerOrderRef, customerGlobalRef: inv.customerGlobalRef, receivedDate: day(inv.receivedDate), servicePeriod: inv.servicePeriod };
  const after = { customerOrderRef: data.customerOrderRef, customerGlobalRef: data.customerGlobalRef, receivedDate: day(data.receivedDate), servicePeriod: data.servicePeriod };
  const headerChanged = JSON.stringify(before) !== JSON.stringify(after);
  if (!headerChanged && op.length === 0) return;

  await ctx.tx(async (tx) => {
    if (headerChanged) await tx.invoice.update({ where: { id: inv.id }, data });
    for (const o of op) {
      if (o.kind === "update") {
        await tx.invoiceLine.update({ where: { id: o.id }, data: { description: o.description, unit: o.unit, orderedQty: o.orderedQty?.toString() ?? null } });
      } else {
        const rate = d(inv.lines[0]?.taxRate ?? 0).toString();
        await tx.invoiceLine.deleteMany({ where: { invoiceId: inv.id } });
        await tx.invoiceLine.createMany({
          data: o.rows.map((r, i) => ({
            companyId: ctx.company.id, invoiceId: inv.id, position: i, description: r.description, unit: r.unit, quantity: r.quantity.toString(), orderedQty: r.orderedQty?.toString() ?? null,
            unitPrice: r.unitPrice.toString(), discountPct: "0", taxRate: rate, netAmount: r.net.toString(), taxAmount: r.tax.toString(), total: r.net.plus(r.tax).toString(),
          })),
        });
      }
    }
  });
  const replaced = op.find((o) => o.kind === "replace");
  await audit(ctx, {
    action: "invoice.tracking.update", resource: "Invoice", resourceId: inv.id,
    summary: `${ctx.user.name} a modifié le suivi de la facture ${inv.number ?? "brouillon"}${replaced ? ` (détail en ${replaced.rows.length} ligne${replaced.rows.length > 1 ? "s" : ""})` : ""}.`,
    before: { ...before, lines: input.lines ? inv.lines.map((l) => ({ description: l.description, quantity: d(l.quantity).toNumber(), unitPrice: d(l.unitPrice).toNumber() })) : undefined },
    after: { ...after, lines: replaced ? replaced.rows.map((r) => ({ description: r.description, quantity: r.quantity.toNumber(), unitPrice: r.unitPrice.toNumber() })) : op.length ? op.map((o) => o.kind === "update" ? { description: o.description } : null) : undefined },
  });
}

export async function cancelInvoice(ctx: Ctx, id: string) {
  const inv = await getInvoice(ctx, id);
  if (inv.status === "CANCELLED") throw businessRule("Cette facture est déjà annulée.");
  if (inv.status === "DRAFT") throw businessRule("Supprimez le brouillon plutôt que de l'annuler.");
  if (inv.fneStatus === "CERTIFIED" || inv.fneStatus === "PENDING" || inv.fneStatus === "UNKNOWN") {
    throw businessRule(inv.fneStatus === "CERTIFIED" ? "Facture certifiée FNE : elle ne peut plus être annulée. Émettez un avoir." : "Certification FNE en cours ou incertaine : vérifiez-la avant d'annuler (un avoir s'impose si la facture est certifiée).");
  }
  if (d(inv.amountPaid).gt(0) || d(inv.creditedAmount).gt(0) || inv.payments.some((p) => p.status !== "CANCELLED")) {
    throw businessRule("Des paiements ou avoirs existent : annulez les paiements, ou émettez un avoir.");
  }
  await ctx.tx(async (tx) => {
    const orderIds = new Set<string>();
    for (const l of inv.lines) {
      if (!l.orderLineId) continue;
      const ol = await tx.orderLine.findFirst({ where: { id: l.orderLineId } });
      if (!ol) continue;
      await tx.orderLine.update({ where: { id: ol.id }, data: { invoicedQty: d(ol.invoicedQty).minus(l.quantity).toString() } });
      orderIds.add(ol.orderId);
    }
    await tx.invoice.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    await releaseDeposits(tx, id);
    for (const oid of orderIds) await refreshOrderStatus(tx, oid);
    await emit(tx, ctx, "invoice.cancelled", { invoiceId: id });
  });
  await audit(ctx, { action: "invoice.cancel", resource: "Invoice", resourceId: id, summary: `${ctx.user.name} a annulé la facture ${inv.number}.`, before: { status: inv.status } });
}

// ── Avoirs ────────────────────────────────────────────────────

export async function listCreditNotes(ctx: Ctx, p: { invoiceId?: string; period?: DateRange; skip: number; take: number }) {
  const where = { ...(p.invoiceId ? { invoiceId: p.invoiceId } : {}), ...(p.period ? { issueDate: p.period } : {}) };
  const [total, rows] = await Promise.all([
    ctx.db.creditNote.count({ where }),
    ctx.db.creditNote.findMany({ where, orderBy: { createdAt: "desc" }, skip: p.skip, take: p.take, include: { invoice: { select: { id: true, number: true, customer: { select: { name: true } } } } } }),
  ]);
  return { total, rows };
}

export async function getCreditNote(ctx: Ctx, id: string) {
  const cn = await ctx.db.creditNote.findFirst({ where: { id }, include: { lines: { orderBy: { position: "asc" } }, invoice: { include: { customer: true } } } });
  if (!cn) throw notFound("Avoir");
  return cn;
}

export async function createCreditNote(ctx: Ctx, input: z.output<typeof creditNoteSchema>) {
  const inv = await getInvoice(ctx, input.invoiceId);
  if (inv.status === "DRAFT" || inv.status === "CANCELLED") throw businessRule("Un avoir se rattache à une facture émise.");
  const wanted = input.lines.filter((l) => l.quantity > 0);
  if (wanted.length === 0) throw businessRule("Indiquez au moins une quantité à créditer.");

  const prior = await ctx.db.creditNoteLine.findMany({ where: { creditNote: { invoiceId: inv.id, status: { not: "CANCELLED" } } }, select: { invoiceLineId: true, quantity: true } });
  const credited = new Map<string, Decimal>();
  for (const p of prior) if (p.invoiceLineId) credited.set(p.invoiceLineId, (credited.get(p.invoiceLineId) ?? d(0)).plus(p.quantity));

  const byId = new Map(inv.lines.map((l) => [l.id, l]));
  let gross = d(0), tax = d(0), total = d(0);
  const rows = wanted.map((w, i) => {
    const l = byId.get(w.invoiceLineId);
    if (!l) throw notFound("Ligne de facture");
    const left = d(l.quantity).minus(credited.get(l.id) ?? 0);
    if (d(w.quantity).gt(left)) throw businessRule(`« ${l.description} » : ${left.toString()} restant(s) à créditer.`);
    const a = computeLine({ quantity: w.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, taxRate: l.taxRate }, inv.currency);
    gross = gross.plus(a.net); tax = tax.plus(a.tax); total = total.plus(a.total);
    return { companyId: ctx.company.id, position: i, invoiceLineId: l.id, productId: l.productId, description: l.description, unit: l.unit, quantity: d(w.quantity).toString(), unitPrice: l.unitPrice.toString(), discountPct: l.discountPct.toString(), taxRate: l.taxRate.toString(), netAmount: a.net.toString(), taxAmount: a.tax.toString(), total: a.total.toString() };
  });
  if (total.gt(d(inv.total).minus(inv.creditedAmount))) throw businessRule("Le montant de l'avoir dépasse ce qui reste à créditer sur la facture.");

  const cn = await ctx.db.creditNote.create({
    data: { companyId: ctx.company.id, invoiceId: inv.id, customerId: inv.customerId, status: "DRAFT", reason: input.reason.trim(), restock: input.restock, currency: inv.currency, subtotal: gross.toString(), taxTotal: tax.toString(), total: total.toString(), createdById: ctx.user.id, lines: { create: rows } },
  });
  await audit(ctx, { action: "credit_note.create", resource: "CreditNote", resourceId: cn.id, summary: `${ctx.user.name} a créé un avoir brouillon sur la facture ${inv.number}.`, after: { total: total.toString() } });
  return cn;
}

export async function issueCreditNote(ctx: Ctx, id: string) {
  const cn = await getCreditNote(ctx, id);
  if (cn.status !== "DRAFT") throw businessRule("Cet avoir est déjà émis.");
  const issued = await ctx.tx(async (tx) => {
    const inv = await tx.invoice.findFirstOrThrow({ where: { id: cn.invoiceId } });
    if (inv.status === "CANCELLED" || inv.status === "DRAFT") throw businessRule("La facture n'est plus créditable.");
    if (d(cn.total).gt(d(inv.total).minus(inv.creditedAmount))) throw businessRule("Le montant de l'avoir dépasse ce qui reste à créditer.");
    const number = await nextNumber(tx, ctx.company.id, "credit_note");
    const res = await tx.creditNote.update({ where: { id }, data: { number, status: "ISSUED", issueDate: new Date() } });
    await tx.invoice.update({ where: { id: inv.id }, data: { creditedAmount: d(inv.creditedAmount).plus(cn.total).toString() } });
    // l'avoir réduit les échéances restantes, de la dernière à la première
    let left = d(cn.total);
    const insts = await tx.invoiceInstallment.findMany({ where: { invoiceId: inv.id }, orderBy: { position: "desc" } });
    for (const it of insts) {
      if (left.lte(0)) break;
      const reducible = d(it.amount).minus(it.paidAmount);
      const cut = Decimal_min(reducible, left);
      if (cut.gt(0)) { await tx.invoiceInstallment.update({ where: { id: it.id }, data: { amount: d(it.amount).minus(cut).toString() } }); left = left.minus(cut); }
    }
    await applyInvoiceSettlement(tx, inv.id);
    await emit(tx, ctx, "credit_note.issued", { creditNoteId: id });
    return res;
  });
  await audit(ctx, { action: "credit_note.issue", resource: "CreditNote", resourceId: id, summary: `${ctx.user.name} a émis l'avoir ${issued.number} (facture ${cn.invoice.number}).`, after: { total: cn.total } });
  const fne = await autoCertify(ctx, "credit-note", id);
  return Object.assign(issued, { fne });
}

const Decimal_min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);

export async function deleteCreditNote(ctx: Ctx, id: string) {
  const cn = await getCreditNote(ctx, id);
  if (cn.status !== "DRAFT") throw businessRule("Seul un avoir en brouillon peut être supprimé.");
  await ctx.db.creditNote.delete({ where: { id } });
  await audit(ctx, { action: "credit_note.delete", resource: "CreditNote", resourceId: id, summary: `${ctx.user.name} a supprimé un avoir brouillon.` });
}

// ── Relances ──────────────────────────────────────────────────

export async function overdueInvoices(ctx: Ctx, take = 100) {
  const rows = await ctx.db.invoice.findMany({
    where: { status: { in: ["ISSUED", "PARTIALLY_PAID"] }, dueDate: { lt: startOfToday() } }, orderBy: { dueDate: "asc" }, take,
    include: { customer: { select: { id: true, name: true, email: true } }, reminders: { orderBy: { sentAt: "desc" }, take: 1 }, _count: { select: { reminders: true } } },
  });
  return rows.filter((i) => invoiceBalance(i).gt(0));
}

export async function remindInvoice(ctx: Ctx, input: z.output<typeof reminderSchema>) {
  const inv = await getInvoice(ctx, input.invoiceId);
  if (!isOverdue(inv)) throw businessRule("Cette facture n'est pas échue.");
  const level = inv.reminders.length + 1;
  if (input.channel === "EMAIL") {
    if (!inv.customer.email) throw businessRule("Ce client n'a pas d'adresse e-mail.");
    const balance = formatMoney(invoiceBalance(inv).toNumber(), inv.currency);
    const company = ctx.company.tradeName ?? ctx.company.legalName;
    await sendMail({
      to: inv.customer.email,
      subject: `${level > 1 ? "Relance " + level + " — " : "Rappel — "}Facture ${inv.number} échue`,
      text: `Bonjour,\n\nSauf erreur de notre part, la facture ${inv.number} d'un montant restant de ${balance}, échue le ${inv.dueDate!.toLocaleDateString("fr-FR")}, n'a pas été réglée.\n\nMerci de procéder à son règlement dans les meilleurs délais. Si ce paiement a été effectué, veuillez ne pas tenir compte de ce message.\n\nCordialement,\n${company}`,
    });
  }
  const r = await ctx.db.reminder.create({ data: { companyId: ctx.company.id, invoiceId: inv.id, level, channel: input.channel, note: blank(input.note), createdById: ctx.user.id } });
  await audit(ctx, { action: "invoice.remind", resource: "Invoice", resourceId: inv.id, summary: `${ctx.user.name} a relancé ${inv.customer.name} (facture ${inv.number}, relance n°${level}, ${input.channel}).` });
  return r;
}

