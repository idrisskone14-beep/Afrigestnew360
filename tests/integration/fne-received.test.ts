import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { generateMissingEntries } from "@/modules/accounting/service";
import { billAmounts, dueDateFromMentions, importFneReceived } from "@/modules/purchasing/fne-received";
import * as sup from "@/modules/purchasing/suppliers";
import { supplierSchema } from "@/modules/purchasing/schemas";
import { importFneRegistry, parseFneExport, parseFneReceivedExport } from "@/modules/sales/fne/registry";
import { exportOf, receivedExportOf, type ReceivedDoc } from "../fne-export";
import { ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("FNE-ACHATS", "enterprise");
  await platformDb.company.update({ where: { id: co.company.id }, data: { taxId: "1507399 G" } });
  const ctx = await ctxFor(co.owner.id, co.company.id);
  return { ...co, ctx };
}
const run = (ctx: Awaited<ReturnType<typeof setup>>["ctx"], docs: ReceivedDoc[]) => receivedExportOf(docs).then((f) => importFneReceived(ctx, { name: "factures-recues.xlsx" }, f));

const CACOMIAF = { supplier: "CACOMIAF", supplierNcc: "0100343W" };
const PETRO = { supplier: "PETRO IVOIRE", supplierNcc: "9402809K" };
const CCTA = { supplier: "COMPAGNIE DE CONTROLE TECHNIQUE AUTOMOBILE (CCTA-CI)", supplierNcc: "2242164L" };
const GAP = { supplier: "GENERAL AUTO PARTS (GAP)", supplierNcc: "1317518X" };

describe("factures FNE reçues : lecture", () => {
  it("les deux exports ne peuvent pas être confondus (achats pris pour du chiffre d'affaires, ou l'inverse)", async () => {
    const received = await receivedExportOf([{ ref: "R1", ...PETRO }]);
    await expect(parseFneExport(received)).rejects.toMatchObject({ message: expect.stringContaining("factures REÇUES") });
    await expect(parseFneReceivedExport(await exportOf([{ ref: "F1" }]))).rejects.toMatchObject({ message: expect.stringContaining("factures ÉMISES") });
    const p = await parseFneReceivedExport(received);
    expect(p.rows[0]).toMatchObject({ reference: "R1", supplierName: "PETRO IVOIRE", supplierNcc: "9402809K", customerNcc: "1507399G" });
    // le registre des ventes refuse aussi à l'import
    const s = await setup();
    await expect(importFneRegistry(s.ctx, { name: "x.xlsx" }, received)).rejects.toMatchObject({ code: "BUSINESS_RULE" });
  });

  it("montants : remise déduite, décimales parasites arrondies au franc, timbre au-delà du TTC ; échéance lue dans les mentions", () => {
    const a = billAmounts({ totalHt: "489374", discount: "165200", totalVat: "58351.32", totalTtc: "382525.32", netToPay: "382525.32", currency: "XOF" });
    expect(a).toMatchObject({ mismatch: false });
    expect([a.gross, a.discount, a.net, a.tax, a.ttc, a.extra, a.total].map(Number)).toEqual([489374, 165200, 324174, 58351, 382525, 0, 382525]);
    const b = billAmounts({ totalHt: "207755", discount: "0", totalVat: "3195.9", totalTtc: "210950.9", netToPay: "211450.9", currency: "XOF" });
    expect([b.ttc, b.extra, b.total].map(Number)).toEqual([210951, 500, 211451]);
    expect(Number(billAmounts({ totalHt: "88135.6", discount: "0", totalVat: "15864.408", totalTtc: "104000.008", netToPay: "104000.008", currency: "XOF" }).total)).toBe(104000);
    expect(dueDateFromMentions("Compte client 12637. REGLEMENT 30 jr(s) fin de mois. ECHEANCE 30/12/2026. FACT. ARRETEE A …")?.toISOString().slice(0, 10)).toBe("2026-12-30");
    expect(dueDateFromMentions("Échéance : 5/1/2027")?.toISOString().slice(0, 10)).toBe("2027-01-05");
    expect(dueDateFromMentions("ECHEANCE 31/02/2026")).toBeNull();
    expect(dueDateFromMentions(null)).toBeNull();
  });
});

describe("factures FNE reçues : import dans les achats", () => {
  it("fournisseurs rapprochés ou créés, factures à payer ou payées comptant, avoirs, sans écriture comptable ni doublon", async () => {
    const s = await setup();
    const petro = await sup.createSupplier(s.ctx, supplierSchema.parse({ name: "Petro Ivoire SA", taxId: "9402809 K", paymentTermsDays: 0 }));
    const docs: ReceivedDoc[] = [
      { ref: "0100343W26000030610", ...CACOMIAF, ht: 489374, discount: 165200, vat: 58351.32, ttc: 382525.32, footer: "Compte client 12637. REGLEMENT 30 jr(s) fin de mois. ECHEANCE 30/12/2026." }, // échéance écrite en pied de page (cas réel)
      { ref: "9402809K26000051896", ...PETRO, pay: "cash", ht: 88135.6, vat: 15864.408, ttc: 104000.008 },
      { ref: "2242164L26000005724", ...CCTA, pay: "cash", ht: 207755, vat: 3195.9, ttc: 210950.9, net: 211450.9, stamp: 500 },
      { ref: "A2242164L2600001019", ...CCTA, sub: "refund", initial: "2242164L26000005724", pay: "cash", ht: -207755, vat: -3195.9, ttc: -210950.9 },
      { ref: "2242164L26000005760", ...CCTA, pay: "cash", ht: 15678, vat: 2822.04, ttc: 18500.04, net: 18600.04 },
      { ref: "A2242164L2600009999", ...CCTA, sub: "refund", initial: "2242164L26000005760", ht: -5000, vat: -900, ttc: -5900 }, // avoir partiel
      { ref: "A2242164L2600008888", ...CCTA, sub: "refund", initial: "INCONNUE", ht: -100, vat: -18, ttc: -118 },
      { ref: "1317518X26000007220", ...GAP, pay: "deferred", date: "2026-11-21T09:00:00.000Z", ht: 120000, vat: 21600, ttc: 141600 },
      { ref: "P1317518X2600000001", ...GAP, sub: "proforma", ht: 50000, vat: 9000, ttc: 59000 },
    ];
    const r = await run(s.ctx, docs);
    expect(r).toMatchObject({ total: 9, suppliersCreated: 3, suppliersMatched: 1, billsCreated: 5, paidCash: 2, cancelledByRefund: 1, alreadyKnown: 0, proformas: 1, amountsToCheck: 0 });
    expect(r.refundsToReview.map((x) => x.reason)).toEqual([expect.stringContaining("avoir partiel"), expect.stringContaining("absente des achats")]);

    const bill = (ref: string) => s.ctx.db.supplierBill.findFirstOrThrow({ where: { number: ref }, include: { lines: { orderBy: { position: "asc" } }, supplier: true } });
    const caco = await bill("0100343W26000030610");
    expect(caco).toMatchObject({ supplierRef: "0100343W26000030610", status: "POSTED", importSource: "fne_export" });
    expect([caco.subtotal, caco.discountTotal, caco.taxTotal, caco.total, caco.amountPaid].map(Number)).toEqual([489374, 165200, 58351, 382525, 0]);
    expect(caco.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-30");
    expect(caco.supplier).toMatchObject({ name: "CACOMIAF", taxId: "0100343W" });
    expect(caco.lines.map((l) => [l.description, Number(l.netAmount), Number(l.taxRate)])).toEqual([["Facture FNE n° 0100343W26000030610", 324174, 18]]);

    const fuel = await bill("9402809K26000051896");
    expect(fuel.supplierId).toBe(petro.id); // rapproché par NCC malgré l'espace et le nom différent
    expect(fuel).toMatchObject({ status: "PAID" });
    expect(Number(fuel.amountPaid)).toBe(104000);

    const cancelled = await bill("2242164L26000005724"); // annulée par l'avoir A…1019 (timbre non remboursé : l'avoir couvre le TTC)
    expect(cancelled.status).toBe("CANCELLED");
    expect(Number(cancelled.amountPaid)).toBe(0);
    expect(cancelled.lines.map((l) => [l.description, Number(l.total)])).toEqual([["Facture FNE n° 2242164L26000005724", 210951], ["Timbre de quittance et autres taxes", 500]]);
    expect((await bill("2242164L26000005760")).status).toBe("PAID"); // avoir partiel : non appliqué

    const gap = await bill("1317518X26000007220");
    expect(gap.status).toBe("POSTED");
    expect(gap.dueDate!.getTime() - gap.billDate.getTime()).toBe(30 * 86_400_000); // délai du fournisseur créé (30 jours)
    expect(await s.ctx.db.supplierBill.count({ where: { number: { startsWith: "P" } } })).toBe(0);

    // aucune écriture comptable, ni à l'import ni au rattrapage
    await generateMissingEntries(s.ctx);
    expect(await s.ctx.db.journalEntry.count({ where: { sourceType: "supplier_bill" } })).toBe(0);
    expect(await s.ctx.db.payment.count()).toBe(0);

    // ré-import : rien n'est doublé
    const again = await run(s.ctx, docs);
    expect(again).toMatchObject({ billsCreated: 0, suppliersCreated: 0, alreadyKnown: 6, cancelledByRefund: 0 });
    expect(await s.ctx.db.supplierBill.count()).toBe(5);

    // un avoir arrivé dans un export ultérieur annule une facture importée auparavant (non réglée)
    const later = await run(s.ctx, [{ ref: "A1317518X2600000500", ...GAP, sub: "refund", initial: "1317518X26000007220", ht: -120000, vat: -21600, ttc: -141600 }]);
    expect(later.cancelledByRefund).toBe(1);
    expect((await bill("1317518X26000007220")).status).toBe("CANCELLED");
  });

  it("refuse l'export des factures reçues par une autre entreprise ; isolation entre entreprises", async () => {
    const s = await setup();
    const foreign = await receivedExportOf([{ ref: "X1", ...PETRO }], { name: "AUTRE SOCIETE", ncc: "1111111A" });
    await expect(importFneReceived(s.ctx, { name: "x.xlsx" }, foreign)).rejects.toMatchObject({ message: expect.stringContaining("autre client (NCC 1111111A)") });
    await run(s.ctx, [{ ref: "9402809K26000000001", ...PETRO }]);
    const B = await setup();
    const rb = await run(B.ctx, [{ ref: "9402809K26000000001", ...PETRO }]); // même numéro dans une autre entreprise : créé chez elle
    expect(rb.billsCreated).toBe(1);
    expect(await B.ctx.db.supplierBill.count()).toBe(1);
  });
});
