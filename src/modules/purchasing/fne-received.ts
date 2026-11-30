import "server-only";
import { randomUUID } from "node:crypto";
import { audit } from "@/core/audit";
import { businessRule } from "@/core/errors";
import { d, roundMoney, type Decimal } from "@/core/money";
import { nextNumber } from "@/core/numbering";
import type { TenantContext } from "@/core/tenant/context";
import { parseFneReceivedExport, type FneReceivedRow } from "@/modules/sales/fne/registry";

/**
 * Factures FNE reçues : crée dans Achats les fournisseurs et les factures fournisseur de l'export « factures reçues » de l'espace FNE
 * (documents certifiés par les fournisseurs, dont l'entreprise est le client).
 *
 * Principes (alignés sur l'intégration des ventes, voir sales/fne/integrate.ts) :
 *  - L'export ne contient QUE les totaux : chaque facture reçoit une ligne « Facture FNE n° … » (HT, remise, TVA), plus une ligne
 *    « Timbre de quittance et autres taxes » quand le net à payer dépasse le TTC.
 *  - Le numéro de la facture est son numéro FNE (n° interne ET n° fournisseur) : la numérotation de l'entreprise n'est pas consommée.
 *  - Aucune écriture comptable, aucun mouvement de trésorerie ni de stock : `importSource`, le rattrapage comptable les ignore.
 *  - Mode de paiement « espèces » : la facture a été réglée au comptant → marquée payée (sans paiement enregistré). Sinon : à payer,
 *    échéance lue dans les mentions du fournisseur (« ÉCHÉANCE jj/mm/aaaa ») ou selon son délai de paiement.
 *  - Un avoir qui annule entièrement sa facture d'origine la fait passer « annulée ». Un avoir partiel, ou dont la facture d'origine
 *    est introuvable ou déjà réglée par un vrai paiement, n'est jamais appliqué automatiquement : il est signalé pour traitement manuel.
 *  - Une facture déjà présente (même numéro FNE en n° interne ou n° fournisseur) n'est jamais doublée. Ré-exécutable sans risque.
 *  - Les proformas sont ignorées (ce ne sont pas des achats).
 */

export const FNE_RECEIVED_SOURCE = "fne_export";
const CHUNK = 100;
const DAY = 86_400_000;

type Ctx = Pick<TenantContext, "db" | "tx" | "company" | "user">;

export interface FneReceivedImportResult {
  /** lignes lues dans le fichier */
  total: number;
  suppliersCreated: number;
  suppliersMatched: number;
  billsCreated: number;
  /** parmi les factures créées : réglées au comptant (espèces), marquées payées */
  paidCash: number;
  /** factures annulées par un avoir qui les rembourse entièrement */
  cancelledByRefund: number;
  /** documents déjà présents dans les achats (ou avoir déjà appliqué) : ignorés */
  alreadyKnown: number;
  proformas: number;
  /** avoirs non appliqués automatiquement (partiels, facture d'origine introuvable ou déjà payée) : à traiter à la main */
  refundsToReview: { reference: string; reason: string }[];
  /** documents dont HT − remise + TVA ne retombe pas sur le TTC (à vérifier dans l'espace FNE) */
  amountsToCheck: number;
  duplicatesInFile: number;
  skipped: number;
  invalidCount: number;
  invalid: { line: number; reason: string }[];
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
const nccKey = (s: string) => norm(s).replace(/[^A-Z0-9]/g, "");
const supplierKey = (e: { supplierNcc: string | null; supplierName: string }) => (e.supplierNcc ? `ncc:${nccKey(e.supplierNcc)}` : `name:${norm(e.supplierName)}`);
const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Taux de TVA en pourcentage, ramené à 18 / 9 / 0 quand l'écart n'est qu'un arrondi. */
function rateOf(net: Decimal, vat: Decimal): string {
  if (net.isZero()) return "0";
  const pct = vat.div(net).mul(100);
  for (const known of [18, 9, 0]) if (pct.minus(known).abs().lt(0.1)) return String(known);
  return pct.toDecimalPlaces(2).toString();
}

/** Échéance écrite par le fournisseur dans ses mentions (« ECHEANCE 30/12/2026 »), si elle est lisible. */
export function dueDateFromMentions(mentions: string | null): Date | null {
  const m = mentions?.match(/[ÉE]CH[ÉE]ANCE\s*:?\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/i);
  if (!m) return null;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(year, month - 1, day, 12));
  return dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day ? dt : null;
}

/** Montants d'une facture reçue, arrondis à la devise (FCFA : à l'unité, l'export porte des décimales parasites). */
export function billAmounts(e: Pick<FneReceivedRow, "totalHt" | "discount" | "totalVat" | "totalTtc" | "netToPay" | "currency">) {
  const r = (v: string) => roundMoney(d(v).abs(), e.currency);
  const gross = r(e.totalHt), discount = r(e.discount), tax = r(e.totalVat);
  const net = gross.minus(discount);
  const ttc = net.plus(tax);
  // net à payer au-delà du TTC : timbre de quittance et autres taxes, sans TVA
  const over = r(e.netToPay).minus(r(e.totalTtc));
  const extra = over.gt(0) ? over : d(0);
  return { gross, discount, net, tax, ttc, extra, total: ttc.plus(extra), mismatch: ttc.minus(r(e.totalTtc)).abs().gt(1) };
}

export async function importFneReceived(ctx: Ctx, file: { name: string }, data: Buffer): Promise<FneReceivedImportResult> {
  const parsed = await parseFneReceivedExport(data);
  const companyId = ctx.company.id;
  const result: FneReceivedImportResult = {
    total: parsed.total, suppliersCreated: 0, suppliersMatched: 0, billsCreated: 0, paidCash: 0, cancelledByRefund: 0, alreadyKnown: 0,
    proformas: 0, refundsToReview: [], amountsToCheck: 0, duplicatesInFile: parsed.duplicatesInFile, skipped: parsed.skipped,
    invalidCount: parsed.invalidCount, invalid: parsed.invalid,
  };

  // Garde-fou : l'export doit être celui des factures reçues PAR CETTE entreprise (NCC du client = NCC de l'entreprise).
  const company = await ctx.db.company.findFirst({ where: { id: companyId }, select: { taxId: true } });
  if (company?.taxId) {
    const own = nccKey(company.taxId);
    const others = [...new Set(parsed.rows.map((e) => e.customerNcc).filter((n): n is string => Boolean(n) && nccKey(n!) !== own))];
    if (others.length) throw businessRule(`Ce fichier contient des factures adressées à un autre client (NCC ${others.slice(0, 3).join(", ")}) que votre entreprise (NCC ${company.taxId}). Importez l'export des factures reçues de votre propre espace FNE.`);
  }

  const docs = parsed.rows.filter((e) => e.kind !== "PROFORMA");
  result.proformas = parsed.rows.length - docs.length;
  const invoices = docs.filter((e) => e.kind === "INVOICE");
  const refunds = docs.filter((e) => e.kind === "REFUND");

  // ── Factures déjà présentes dans les achats (n° interne ou n° fournisseur = numéro FNE) ────────────────────────────────
  // ttc : montant de la facture hors timbre (ligne « Facture FNE » d'une facture importée) — c'est lui que rembourse un avoir
  type Known = { id: string; status: string; ttc: Decimal; importSource: string | null };
  const known = new Map<string, Known>();
  const refs = [...new Set([...invoices.map((e) => e.reference), ...refunds.map((e) => e.initialReference).filter((r): r is string => Boolean(r))])];
  for (const part of chunks(refs, 500)) {
    const found = await ctx.db.supplierBill.findMany({
      where: { OR: [{ number: { in: part } }, { supplierRef: { in: part } }] },
      select: { id: true, number: true, supplierRef: true, status: true, total: true, importSource: true, lines: { where: { position: 0 }, select: { total: true } } },
    });
    for (const b of found) {
      const k: Known = { id: b.id, status: b.status, importSource: b.importSource, ttc: d(b.importSource === FNE_RECEIVED_SOURCE ? b.lines[0]?.total ?? b.total : b.total) };
      if (b.number) known.set(b.number, k);
      if (b.supplierRef) known.set(b.supplierRef, k);
    }
  }
  const fresh = invoices.filter((e) => !known.has(e.reference));
  result.alreadyKnown = invoices.length - fresh.length;

  // ── Fournisseurs : rapprochés par NCC puis par nom ; seuls les manquants sont créés ────────────────────────────────────
  const existing = await ctx.db.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true, taxId: true, paymentTermsDays: true } });
  const byTax = new Map(existing.filter((s) => s.taxId).map((s) => [nccKey(s.taxId!), s]));
  const byName = new Map(existing.map((s) => [norm(s.name), s]));
  const suppliers = new Map<string, { id: string; paymentTermsDays: number }>();
  const toCreate = new Map<string, { name: string; ncc: string | null }>();
  for (const e of fresh) {
    const key = supplierKey(e);
    if (suppliers.has(key) || toCreate.has(key)) continue;
    const found = (e.supplierNcc && byTax.get(nccKey(e.supplierNcc))) || byName.get(norm(e.supplierName));
    if (found) suppliers.set(key, found);
    else toCreate.set(key, { name: e.supplierName, ncc: e.supplierNcc });
  }
  result.suppliersMatched = suppliers.size;
  for (const part of chunks([...toCreate.entries()], CHUNK)) {
    await ctx.tx(async (tx) => {
      for (const [key, s] of part) {
        const code = await nextNumber(tx, companyId, "supplier");
        const created = await tx.supplier.create({
          data: { companyId, code, name: s.name, taxId: s.ncc, country: ctx.company.country, notes: "Créé à l'import des factures FNE reçues.", createdById: ctx.user.id },
          select: { id: true, paymentTermsDays: true },
        });
        suppliers.set(key, created);
        result.suppliersCreated++;
      }
    });
  }

  // ── Avoirs : un avoir (ou plusieurs) qui rembourse entièrement sa facture d'origine l'annule ; le reste est signalé ────────
  const refundsByOrigin = new Map<string, FneReceivedRow[]>();
  for (const e of refunds) {
    if (!e.initialReference) { result.refundsToReview.push({ reference: e.reference, reason: "facture d'origine non indiquée" }); continue; }
    refundsByOrigin.set(e.initialReference, [...(refundsByOrigin.get(e.initialReference) ?? []), e]);
  }
  const refunded = (origin: string) => (refundsByOrigin.get(origin) ?? []).reduce((a, e) => a.plus(billAmounts(e).ttc), d(0));
  const freshRefs = new Set(fresh.map((e) => e.reference));
  const cancelledInFile = new Set<string>();
  for (const [origin, list] of refundsByOrigin) {
    const refsOf = list.map((e) => e.reference).join(", ");
    const inFile = freshRefs.has(origin) ? fresh.find((e) => e.reference === origin)! : null;
    const before = known.get(origin);
    const originTtc = inFile ? billAmounts(inFile).ttc : before?.ttc;
    if (!originTtc) { result.refundsToReview.push({ reference: refsOf, reason: `facture d'origine ${origin} absente des achats` }); continue; }
    if (before?.status === "CANCELLED") { result.alreadyKnown += list.length; continue; } // déjà appliqué lors d'un import précédent
    if (refunded(origin).lt(originTtc.minus(1))) { result.refundsToReview.push({ reference: refsOf, reason: `avoir partiel sur la facture ${origin}` }); continue; }
    if (inFile) { cancelledInFile.add(origin); continue; }
    // facture déjà présente : annulée seulement si elle vient d'un import FNE et n'a aucun vrai paiement
    const paid = await ctx.db.payment.count({ where: { billId: before!.id, status: { not: "CANCELLED" } } });
    if (before!.importSource !== FNE_RECEIVED_SOURCE || paid > 0) { result.refundsToReview.push({ reference: refsOf, reason: `facture ${origin} saisie ou réglée dans Global Gest : à annuler à la main` }); continue; }
    await ctx.db.supplierBill.update({ where: { id: before!.id }, data: { status: "CANCELLED", amountPaid: "0", notes: `Annulée par l'avoir FNE n° ${refsOf}.` } });
    result.cancelledByRefund++;
  }

  // ── Factures ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  for (const part of chunks(fresh, CHUNK)) {
    await ctx.tx(async (tx) => {
      for (const e of part) {
        const supplier = suppliers.get(supplierKey(e))!;
        const a = billAmounts(e);
        if (a.mismatch) result.amountsToCheck++;
        const cancelled = cancelledInFile.has(e.reference);
        const cash = e.paymentMethod?.toLowerCase() === "cash";
        const status = cancelled ? "CANCELLED" : cash ? "PAID" : "POSTED";
        const due = dueDateFromMentions(e.mentions) ?? (cash ? e.issuedAt : new Date(e.issuedAt.getTime() + supplier.paymentTermsDays * DAY));
        const where = [e.establishment, e.pointOfSale].filter((x, i, all) => x && all.indexOf(x) === i).join(" — ");
        const notes = [
          `Reprise de l'export FNE des factures reçues${where ? ` (${where})` : ""}.`,
          cancelled ? `Annulée par l'avoir FNE n° ${(refundsByOrigin.get(e.reference) ?? []).map((x) => x.reference).join(", ")}.` : cash ? "Réglée au comptant (espèces) selon la FNE : aucun paiement n'est enregistré dans Global Gest." : "",
          e.mentions ? `Mentions du fournisseur : ${e.mentions}` : "",
        ].filter(Boolean).join("\n").slice(0, 3000);
        const pct = a.gross.isZero() ? d(0) : a.discount.div(a.gross).mul(100);
        const discountPct = pct.gt(100) ? d(100) : pct.toDecimalPlaces(2);
        const lines = [{
          companyId, position: 0, description: `Facture FNE n° ${e.reference}`, unit: "forfait", quantity: "1", unitPrice: a.gross.toString(), discountPct: discountPct.toString(),
          taxRate: rateOf(a.net, a.tax), netAmount: a.net.toString(), taxAmount: a.tax.toString(), total: a.ttc.toString(),
        }];
        if (a.extra.gt(0)) lines.push({ companyId, position: 1, description: "Timbre de quittance et autres taxes", unit: "forfait", quantity: "1", unitPrice: a.extra.toString(), discountPct: "0", taxRate: "0", netAmount: a.extra.toString(), taxAmount: "0", total: a.extra.toString() });
        await tx.supplierBill.create({
          data: {
            id: randomUUID(), companyId, number: e.reference, supplierRef: e.reference, supplierId: supplier.id, status, billDate: e.issuedAt, dueDate: due, currency: e.currency,
            subtotal: a.gross.plus(a.extra).toString(), discountTotal: a.discount.toString(), taxTotal: a.tax.toString(), total: a.total.toString(),
            amountPaid: status === "PAID" ? a.total.toString() : "0", notes, postedAt: e.issuedAt, importSource: FNE_RECEIVED_SOURCE, createdById: ctx.user.id,
            lines: { create: lines },
          },
        });
        result.billsCreated++;
        if (cancelled) result.cancelledByRefund++;
        else if (cash) result.paidCash++;
      }
    });
  }

  await audit(ctx as TenantContext, {
    action: "fne.received.import", resource: "SupplierBill", resourceId: companyId,
    summary: `${ctx.user.name} a importé les factures FNE reçues « ${file.name.replace(/^.*[\\/]/, "").slice(0, 120)} » : ${result.billsCreated} facture${result.billsCreated > 1 ? "s" : ""} fournisseur, ${result.suppliersCreated} fournisseur${result.suppliersCreated > 1 ? "s" : ""} créé${result.suppliersCreated > 1 ? "s" : ""}.`,
    after: { ...result, invalid: undefined },
  });
  return result;
}
