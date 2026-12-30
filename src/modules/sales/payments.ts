import "server-only";
import { randomUUID } from "node:crypto";
import type { DateRange } from "@/core/tenant/period";
import { audit } from "@/core/audit";
import type { Db } from "@/core/db/client";
import { emit } from "@/core/events";
import { businessRule, forbidden, notFound } from "@/core/errors";
import { currencyDecimals, d, roundMoney, type Decimal } from "@/core/money";
import { nextNumber } from "@/core/numbering";
import type { TenantContext } from "@/core/tenant/context";
import "@/modules/registry";
import { formatMoney } from "@/lib/reference-data";
import type { z } from "zod";
import { applyInvoiceSettlement, invoiceBalance } from "./invoices";
import { parseDate } from "@/core/documents/lines";
import type { groupedPaymentSchema, markPaidSchema, paymentSchema } from "./schemas";

type Ctx = TenantContext;
type PaymentStatusT = "PENDING" | "VALIDATED" | "CANCELLED";
const blank = (v?: string | null) => (v && v.trim() ? v.trim() : null);

/** Verrou de ligne : deux encaissements simultanés sur la même facture sont sérialisés. */
async function lockInvoice(tx: Db, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id}::uuid FOR UPDATE`;
}

export async function listPayments(ctx: Ctx, p: { q?: string; status?: PaymentStatusT; customerId?: string; invoiceId?: string; period?: DateRange; skip: number; take: number }) {
  const where = {
    direction: "IN" as const,
    ...(p.period ? { date: p.period } : {}),
    ...(p.status ? { status: p.status } : {}),
    ...(p.customerId ? { customerId: p.customerId } : {}),
    ...(p.invoiceId ? { invoiceId: p.invoiceId } : {}),
    ...(p.q ? { OR: [{ number: { contains: p.q, mode: "insensitive" as const } }, { reference: { contains: p.q, mode: "insensitive" as const } }, { customer: { name: { contains: p.q, mode: "insensitive" as const } } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    ctx.db.payment.count({ where }),
    ctx.db.payment.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], skip: p.skip, take: p.take, include: { customer: { select: { id: true, name: true } }, invoice: { select: { id: true, number: true } } } }),
  ]);
  return { total, rows };
}

export async function getPayment(ctx: Ctx, id: string) {
  const pay = await ctx.db.payment.findFirst({ where: { id, direction: "IN" }, include: { customer: true, invoice: true } });
  if (!pay) throw notFound("Paiement");
  return pay;
}

async function settle(tx: Db, ctx: Ctx, paymentId: string) {
  const pay = await tx.payment.findFirstOrThrow({ where: { id: paymentId } });
  await lockInvoice(tx, pay.invoiceId!);
  const inv = await tx.invoice.findFirstOrThrow({ where: { id: pay.invoiceId! } });
  if (inv.status !== "ISSUED" && inv.status !== "PARTIALLY_PAID") throw businessRule("La facture n'accepte plus de paiement.");
  if (d(pay.amount).gt(invoiceBalance(inv))) throw businessRule(`Le montant dépasse le reste à payer (${formatMoney(invoiceBalance(inv).toNumber(), inv.currency)}).`);

  await tx.invoice.update({ where: { id: inv.id }, data: { amountPaid: d(inv.amountPaid).plus(pay.amount).toString() } });
  // imputation sur l'échéancier, dans l'ordre
  let left = d(pay.amount);
  const insts = await tx.invoiceInstallment.findMany({ where: { invoiceId: inv.id }, orderBy: { position: "asc" } });
  for (const it of insts) {
    if (left.lte(0)) break;
    const room = d(it.amount).minus(it.paidAmount);
    if (room.lte(0)) continue;
    const take = left.lt(room) ? left : room;
    await tx.invoiceInstallment.update({ where: { id: it.id }, data: { paidAmount: d(it.paidAmount).plus(take).toString() } });
    left = left.minus(take);
  }
  await tx.payment.update({ where: { id: paymentId }, data: { status: "VALIDATED", validatedAt: new Date(), validatedById: ctx.user.id } });
  await applyInvoiceSettlement(tx, inv.id);
  await emit(tx, ctx, "payment.validated", { paymentId });
}

async function reverse(tx: Db, ctx: Ctx, paymentId: string) {
  const pay = await tx.payment.findFirstOrThrow({ where: { id: paymentId } });
  await lockInvoice(tx, pay.invoiceId!);
  const inv = await tx.invoice.findFirstOrThrow({ where: { id: pay.invoiceId! } });
  await tx.invoice.update({ where: { id: inv.id }, data: { amountPaid: d(inv.amountPaid).minus(pay.amount).toString() } });
  let left = d(pay.amount);
  const insts = await tx.invoiceInstallment.findMany({ where: { invoiceId: inv.id }, orderBy: { position: "desc" } });
  for (const it of insts) {
    if (left.lte(0)) break;
    const back = d(it.paidAmount).lt(left) ? d(it.paidAmount) : left;
    if (back.gt(0)) { await tx.invoiceInstallment.update({ where: { id: it.id }, data: { paidAmount: d(it.paidAmount).minus(back).toString() } }); left = left.minus(back); }
  }
  await emit(tx, ctx, "payment.cancelled", { paymentId });
  await tx.payment.update({ where: { id: paymentId }, data: { status: "CANCELLED" } });
  await applyInvoiceSettlement(tx, inv.id);
}

/**
 * Enregistre un encaissement. Validé immédiatement si l'utilisateur détient `finance.payment.validate`,
 * sinon en attente de validation (il ne compte alors pas dans le solde de la facture).
 */
type OpenInvoice = { id: string; number: string | null; status: string; currency: string; customerId: string; total: Decimal | number | string; amountPaid: Decimal | number | string; creditedAmount: Decimal | number | string };
type PaymentFields = { method: z.output<typeof paymentSchema>["method"]; date: string; reference?: string; accountId?: string; notes?: string };

/**
 * Montant retenu pour une facture : arrondi à la devise. Devise sans centimes (FCFA) et solde à centimes (factures reprises de la FNE :
 * 249 168,80) : un règlement à moins d'un franc près du solde le solde exactement, sinon la facture resterait « payée en partie » pour
 * quelques centimes ou serait refusée.
 */
function amountFor(inv: OpenInvoice, raw: number, label = ""): Decimal {
  if (inv.status !== "ISSUED" && inv.status !== "PARTIALLY_PAID") throw businessRule(label ? `La facture ${inv.number} n'accepte pas de paiement (brouillon, annulée ou déjà soldée).` : "Seule une facture émise et non soldée accepte un paiement.");
  let amount = roundMoney(raw, inv.currency);
  if (amount.lte(0)) throw businessRule("Le montant doit être positif.");
  const balance = invoiceBalance(inv as never);
  if (currencyDecimals(inv.currency) === 0 && !balance.isInteger() && amount.minus(balance).abs().lt(1)) amount = balance;
  if (amount.gt(balance)) throw businessRule(`Le montant dépasse le reste à payer${label} (${formatMoney(balance.toNumber(), inv.currency)}).`);
  return amount;
}

/** Crée le paiement (en attente) et le valide aussitôt si l'utilisateur en a le droit. À appeler dans une transaction. */
async function insertPayment(tx: Db, ctx: Ctx, inv: OpenInvoice, amount: Decimal, f: PaymentFields, batchId: string | null, validateNow: boolean) {
  const date = parseDate(f.date) ?? new Date();
  const number = await nextNumber(tx, ctx.company.id, "receipt", date);
  const p = await tx.payment.create({
    data: { companyId: ctx.company.id, number, direction: "IN", customerId: inv.customerId, invoiceId: inv.id, amount: amount.toString(), currency: inv.currency, method: f.method, date, reference: blank(f.reference), accountId: f.accountId || null, notes: blank(f.notes), status: "PENDING", batchId, createdById: ctx.user.id },
  });
  if (validateNow) await settle(tx, ctx, p.id);
  return p;
}

async function assertAccount(ctx: Ctx, accountId?: string) {
  if (accountId && !(await ctx.db.financeAccount.findFirst({ where: { id: accountId, deletedAt: null, isActive: true }, select: { id: true } }))) throw notFound("Compte");
}

export async function recordPayment(ctx: Ctx, input: z.output<typeof paymentSchema>) {
  const inv = await ctx.db.invoice.findFirst({ where: { id: input.invoiceId } });
  if (!inv) throw notFound("Facture");
  const amount = amountFor(inv, input.amount);
  const validateNow = ctx.can("finance.payment.validate");
  await assertAccount(ctx, input.accountId);

  const payment = await ctx.tx((tx) => insertPayment(tx, ctx, inv, amount, input, null, validateNow));
  await audit(ctx, { action: "payment.create", resource: "Payment", resourceId: payment.id, summary: `${ctx.user.name} a enregistré un paiement de ${formatMoney(amount.toNumber(), inv.currency)} sur la facture ${inv.number} (${validateNow ? "validé" : "en attente de validation"}).`, after: { number: payment.number, amount: amount.toString() } });
  return { ...payment, status: validateNow ? ("VALIDATED" as const) : ("PENDING" as const) };
}

export interface MarkPaidResult { paid: number; amount: number; pending: boolean; skipped: { number: string; reason: string }[] }

/**
 * « Marquer comme payées » : chaque facture sélectionnée reçoit un paiement de son reste à payer (même date, mode et référence),
 * enregistré exactement comme un paiement saisi à la main (reçu, trésorerie, comptabilité, validation selon les droits).
 * Les paiements déjà en attente de validation sont déduits pour ne jamais payer deux fois. Les factures non soldables
 * (brouillon, annulée, déjà soldée) sont ignorées et listées. Chaque facture est traitée à part : une erreur n'arrête pas les autres.
 */
export async function markInvoicesPaid(ctx: Ctx, input: z.output<typeof markPaidSchema>): Promise<MarkPaidResult> {
  const ids = [...new Set(input.ids)];
  await assertAccount(ctx, input.accountId);
  const invoices = await ctx.db.invoice.findMany({
    where: { id: { in: ids } },
    select: { id: true, number: true, status: true, currency: true, total: true, amountPaid: true, creditedAmount: true, payments: { where: { status: "PENDING" }, select: { amount: true } } },
  });
  const result: MarkPaidResult = { paid: 0, amount: 0, pending: !ctx.can("finance.payment.validate"), skipped: [] };
  if (invoices.length !== ids.length) result.skipped.push({ number: `${ids.length - invoices.length} facture(s)`, reason: "introuvable(s)" });
  for (const inv of invoices) {
    const number = inv.number ?? "brouillon";
    if (inv.status !== "ISSUED" && inv.status !== "PARTIALLY_PAID") { result.skipped.push({ number, reason: inv.status === "PAID" ? "déjà payée" : inv.status === "CANCELLED" ? "annulée" : "brouillon" }); continue; }
    const pending = inv.payments.reduce((acc, p) => acc.plus(p.amount), d(0));
    const due = roundMoney(d(inv.total).minus(inv.amountPaid).minus(inv.creditedAmount).minus(pending), inv.currency);
    if (due.lte(0)) { result.skipped.push({ number, reason: pending.gt(0) ? "paiement déjà en attente de validation" : "rien à payer" }); continue; }
    try {
      await recordPayment(ctx, { invoiceId: inv.id, amount: due.toNumber(), method: input.method, date: input.date, reference: input.reference, accountId: input.accountId, notes: "Marquée payée (traitement groupé)." });
      result.paid++;
      result.amount += due.toNumber();
    } catch (e) {
      result.skipped.push({ number, reason: e instanceof Error ? e.message : "erreur" });
    }
  }
  if (result.paid > 0) {
    await audit(ctx, { action: "invoice.mark_paid", resource: "Invoice", resourceId: ids[0]!, summary: `${ctx.user.name} a marqué ${result.paid} facture${result.paid > 1 ? "s" : ""} comme payée${result.paid > 1 ? "s" : ""} (${input.date}).`, after: { paid: result.paid, skipped: result.skipped.length } });
  }
  return result;
}

/**
 * Règlement groupé : un même versement d'un client (chèque, virement…) réparti sur plusieurs de ses factures. Chaque part devient un
 * paiement de sa facture (reçu, trésorerie, comptabilité, annulation : comme un paiement simple), reliés par `batchId`.
 * Le montant reçu doit être entièrement réparti. Tout ou rien : une facture refusée n'en laisse aucune à moitié enregistrée.
 */
export async function recordGroupedPayment(ctx: Ctx, input: z.output<typeof groupedPaymentSchema>) {
  const ids = input.allocations.map((a) => a.invoiceId);
  if (new Set(ids).size !== ids.length) throw businessRule("Une même facture figure deux fois dans la répartition.");
  const customer = await ctx.db.customer.findFirst({ where: { id: input.customerId, deletedAt: null }, select: { id: true, name: true } });
  if (!customer) throw notFound("Client");
  const invoices = await ctx.db.invoice.findMany({ where: { id: { in: ids } } });
  if (invoices.length !== ids.length) throw notFound("Facture");
  const byId = new Map(invoices.map((i) => [i.id, i]));
  for (const i of invoices) if (i.customerId !== customer.id) throw businessRule(`La facture ${i.number} n'appartient pas à ${customer.name}.`);
  const currency = invoices[0]!.currency;
  if (invoices.some((i) => i.currency !== currency)) throw businessRule("Les factures d'un même règlement doivent être dans la même devise.");
  await assertAccount(ctx, input.accountId);

  // contrôle préalable (message clair avant toute écriture), puis contrôle définitif sous verrou dans la transaction
  for (const a of input.allocations) { const inv = byId.get(a.invoiceId)!; amountFor(inv, a.amount, ` de la facture ${inv.number}`); }
  const received = roundMoney(input.received, currency);
  const allocated = input.allocations.reduce((t, a) => t.plus(roundMoney(a.amount, currency)), d(0));
  const gap = received.minus(allocated);
  if (!gap.isZero()) throw businessRule(gap.gt(0)
    ? `Le montant reçu (${formatMoney(received.toNumber(), currency)}) doit être entièrement réparti : il reste ${formatMoney(gap.toNumber(), currency)} à affecter.`
    : `La répartition (${formatMoney(allocated.toNumber(), currency)}) dépasse le montant reçu (${formatMoney(received.toNumber(), currency)}).`);

  const validateNow = ctx.can("finance.payment.validate");
  const batchId = randomUUID();
  // verrouillage dans un ordre stable : deux règlements simultanés sur les mêmes factures ne peuvent pas s'interbloquer
  const ordered = [...input.allocations].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  const payments = await ctx.tx(async (tx) => {
    const out = [];
    for (const a of ordered) {
      await lockInvoice(tx, a.invoiceId);
      const inv = await tx.invoice.findFirstOrThrow({ where: { id: a.invoiceId } });
      out.push(await insertPayment(tx, ctx, inv, amountFor(inv, a.amount, ` de la facture ${inv.number}`), input, batchId, validateNow));
    }
    return out;
  });
  const total = payments.reduce((t, p) => t.plus(p.amount), d(0));
  await audit(ctx, {
    action: "payment.create_grouped", resource: "Payment", resourceId: batchId,
    summary: `${ctx.user.name} a enregistré un règlement de ${formatMoney(received.toNumber(), currency)} de ${customer.name} réparti sur ${payments.length} facture${payments.length > 1 ? "s" : ""} (${validateNow ? "validé" : "en attente de validation"}).`,
    after: { batchId, payments: payments.map((p) => ({ number: p.number, invoiceId: p.invoiceId, amount: p.amount.toString() })) },
  });
  return { batchId, count: payments.length, total: total.toNumber(), status: validateNow ? ("VALIDATED" as const) : ("PENDING" as const) };
}

/** Factures d'un client qui attendent un paiement (de la plus ancienne échéance à la plus récente), pour la saisie d'un règlement. */
export async function openInvoicesOf(ctx: Ctx, customerId: string) {
  const rows = await ctx.db.invoice.findMany({
    where: { customerId, status: { in: ["ISSUED", "PARTIALLY_PAID"] } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { issueDate: "asc" }, { number: "asc" }],
    select: { id: true, number: true, issueDate: true, dueDate: true, total: true, amountPaid: true, creditedAmount: true, currency: true },
  });
  return rows.map((i) => ({ id: i.id, number: i.number ?? "", issueDate: i.issueDate, dueDate: i.dueDate, total: d(i.total).toNumber(), balance: invoiceBalance(i).toNumber(), currency: i.currency }))
    .filter((i) => i.balance > 0);
}

export async function validatePayment(ctx: Ctx, id: string) {
  if (!ctx.can("finance.payment.validate")) throw forbidden();
  const pay = await getPayment(ctx, id);
  if (pay.status !== "PENDING") throw businessRule("Ce paiement n'est pas en attente.");
  await ctx.tx((tx) => settle(tx, ctx, id));
  await audit(ctx, { action: "payment.validate", resource: "Payment", resourceId: id, summary: `${ctx.user.name} a validé le paiement ${pay.number} (${formatMoney(d(pay.amount).toNumber(), pay.currency)}).` });
}

export async function cancelPayment(ctx: Ctx, id: string) {
  const pay = await getPayment(ctx, id);
  if (pay.status === "CANCELLED") throw businessRule("Ce paiement est déjà annulé.");
  if (pay.status === "VALIDATED" && !ctx.can("finance.payment.validate")) throw forbidden("Seul un valideur peut annuler un paiement validé.");
  await ctx.tx(async (tx) => {
    if (pay.status === "VALIDATED") await reverse(tx, ctx, id);
    else await tx.payment.update({ where: { id }, data: { status: "CANCELLED" } });
  });
  await audit(ctx, { action: "payment.cancel", resource: "Payment", resourceId: id, summary: `${ctx.user.name} a annulé le paiement ${pay.number}.`, before: { status: pay.status } });
}
