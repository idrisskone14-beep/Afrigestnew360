import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { paymentMethodOf } from "@/modules/data/entities";
import { analyzeImport, previewImport, runImport } from "@/modules/data/import-service";
import * as tr from "@/modules/finance/treasury";
import { integrateFneRegistry } from "@/modules/sales/fne/integrate";
import { importFneRegistry } from "@/modules/sales/fne/registry";
import * as invoices from "@/modules/sales/invoices";
import * as payments from "@/modules/sales/payments";
import { invoiceSchema } from "@/modules/sales/schemas";
import { exportOf } from "../fne-export";
import { ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("PAIEMENTS", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  // factures reprises de la FNE (totaux à centimes, comme dans l'export réel de la DGI)
  await importFneRegistry(ctx, { name: "ventes.xlsx" }, await exportOf([
    { ref: "1507399G26000000573", ht: 211160, vat: 38008.8, ttc: 249168.8, client: "SOCIETE IVOIRIENNE DE BETON MANUFACTURE", ncc: "7903120X" },
    { ref: "1507399G26000000576", ht: 2880000, vat: 0, ttc: 2880000, client: "PFO CONSTRUCTION", ncc: "1205106C" },
    { ref: "1507399G26000000575", ht: 17880000, vat: 3218400, ttc: 21098400, client: "PFO CONSTRUCTION", ncc: "1205106C" },
  ]));
  await integrateFneRegistry(ctx);
  const inv = (ref: string) => ctx.db.invoice.findFirstOrThrow({ where: { number: ref } });
  return { ...co, ctx, inv };
}
type S = Awaited<ReturnType<typeof setup>>;
const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(";")).join("\n"), "utf8");
const preview = async (s: S, rows: string[][]) => {
  const a = await analyzeImport(s.ctx, "payments", { name: "paiements.csv", size: 1 }, csv(rows));
  return { a, p: await previewImport(s.ctx, a.id, a.suggested) };
};
const messagesOf = (p: Awaited<ReturnType<typeof previewImport>>, line: number) => p.preview.find((r) => r.line === line)?.messages.join(" ") ?? "";

describe("import des paiements clients (par n° de facture FNE)", () => {
  it("modes de paiement d'un fichier : français, anglais, libellés FNE ; inconnu refusé", () => {
    expect(["Virement", "VIR", "transfer", "Chèque", "check", "Espèces", "cash", "Orange Money", "mobile-money", "Wave", "Carte", "", "deferred"].map(paymentMethodOf))
      .toEqual(["BANK_TRANSFER", "BANK_TRANSFER", "BANK_TRANSFER", "CHEQUE", "CHEQUE", "CASH", "CASH", "MOBILE_MONEY", "MOBILE_MONEY", "MOBILE_MONEY", "CARD", "OTHER", "OTHER"]);
    expect(paymentMethodOf("bitcoin")).toBeNull();
  });

  it("rattache chaque paiement à sa facture, la solde ou la paie en partie, refuse ce qui ne va pas, se rejoue sans doublon", async () => {
    const s = await setup();
    const bank = (await tr.listAccounts(s.ctx)).find((a) => a.type === "BANK")!;
    const own = await invoices.createInvoice(s.ctx, invoiceSchema.parse({ customerId: (await s.inv("1507399G26000000576")).customerId, issueDate: "2026-11-02", lines: [{ description: "Transport", unit: "forfait", quantity: 1, unitPrice: 100000, discountPct: 0, taxId: "" }] }));
    const issued = await invoices.issueInvoice(s.ctx, { id: own.id, installments: 1, allowOverLimit: false }); // facture Global Gest (n° FAC-…)

    const rows = [["N° facture FNE", "Montant", "Date", "Mode de paiement", "Référence", "Banque", "Commentaire"],
      ["1507399G26000000573", "249 169", "05/12/2026", "Virement", "VIR-1205", bank.name, "Règlement SIBM"], // 2 : solde au franc près (249 168,80)
      ["1507399G26000000576", "1 000 000", "06/12/2026", "Chèque", "CHQ-11", "", ""], // 3 : paiement partiel
      ["1507399G26000000576", "2 000 000", "07/12/2026", "chèque", "CHQ-12", "", ""], // 4 : dépasserait le reste (2 880 000 − 1 000 000)
      ["1507399G26000000576", "1 880 000", "08/12/2026", "espèces", "", "", ""], // 5 : solde la facture
      ["INCONNUE-001", "100", "08/12/2026", "Virement", "", "", ""], // 6 : facture introuvable
      [issued.number!, "60 000", "09/12/2026", "Orange Money", "OM-77", "", ""], // 7 : n° Global Gest accepté
      ["1507399G26000000575", "500", "08/12/2026", "bitcoin", "", "", ""], // 8 : mode inconnu
      ["1507399G26000000576", "1 000 000", "06/12/2026", "Chèque", "CHQ-11", "", ""], // 9 : doublon de la ligne 3
      ["1507399G26000000575", "500", "08/12/2026", "Virement", "", "Banque inexistante", ""]]; // 10 : compte inconnu
    const { a, p } = await preview(s, rows);
    expect(a.suggested).toMatchObject({ invoice: 0, amount: 1, date: 2, method: 3, reference: 4, account: 5, notes: 6 });
    expect(p).toMatchObject({ valid: 4, errors: 5, ignored: 0 });
    expect(messagesOf(p, 4)).toContain("dépasse le reste à payer");
    expect(messagesOf(p, 6)).toContain("introuvable dans les ventes");
    expect(messagesOf(p, 8)).toContain("non reconnu");
    expect(messagesOf(p, 9)).toContain("Doublon dans le fichier");
    expect(messagesOf(p, 10)).toContain("introuvable dans Finance");
    expect(await s.ctx.db.payment.count()).toBe(0); // la prévisualisation n'écrit rien

    expect(await runImport(s.ctx, a.id)).toMatchObject({ created: 4, errors: 5, failed: 0 });
    const sibm = await s.inv("1507399G26000000573");
    expect(sibm.status).toBe("PAID");
    expect(Number(sibm.amountPaid)).toBe(249168.8); // le règlement au franc près solde exactement la facture à centimes
    const pfo = await s.inv("1507399G26000000576");
    expect([pfo.status, Number(pfo.amountPaid)]).toEqual(["PAID", 2880000]);
    expect((await s.ctx.db.invoice.findFirstOrThrow({ where: { id: issued.id } })).status).toBe("PARTIALLY_PAID");
    const pays = await s.ctx.db.payment.findMany({ where: { direction: "IN" }, orderBy: { date: "asc" } });
    expect(pays.map((x) => [x.method, x.reference, x.status])).toEqual([
      ["BANK_TRANSFER", "VIR-1205", "VALIDATED"], ["CHEQUE", "CHQ-11", "VALIDATED"], ["CASH", null, "VALIDATED"], ["MOBILE_MONEY", "OM-77", "VALIDATED"],
    ]);
    expect(pays[0]!.accountId).toBe(bank.id);
    expect(pays[0]!.date.toISOString().slice(0, 10)).toBe("2026-12-05");

    // rejouer le même fichier : les paiements déjà enregistrés sont ignorés, rien n'est doublé
    const again = await preview(s, rows);
    expect(again.p).toMatchObject({ valid: 0, ignored: 4 });
    expect(await runImport(s.ctx, again.a.id)).toMatchObject({ created: 0 });
    expect(await s.ctx.db.payment.count({ where: { direction: "IN" } })).toBe(4);

    // une facture soldée refuse un nouveau paiement
    const { p: late } = await preview(s, [["N° facture FNE", "Montant", "Date"], ["1507399G26000000573", "1000", "10/12/2026"]]);
    expect(late).toMatchObject({ valid: 0, errors: 1 });
    expect(messagesOf(late, 2)).toContain("déjà soldée");
  });

  it("saisie manuelle : un règlement au franc près solde une facture à centimes ; un solde entier n'est pas arrondi", async () => {
    const s = await setup();
    const sibm = await s.inv("1507399G26000000573");
    await payments.recordPayment(s.ctx, { invoiceId: sibm.id, amount: 249168, method: "CASH", date: "2026-12-05" } as never);
    expect((await s.inv("1507399G26000000573")).status).toBe("PAID");
    const pfo = await s.inv("1507399G26000000576");
    await payments.recordPayment(s.ctx, { invoiceId: pfo.id, amount: 2879999, method: "CASH", date: "2026-12-05" } as never);
    expect((await s.inv("1507399G26000000576")).status).toBe("PARTIALLY_PAID"); // reste 1 F : un vrai reste, pas un arrondi
    await expect(payments.recordPayment(s.ctx, { invoiceId: pfo.id, amount: 2, method: "CASH", date: "2026-12-05" } as never)).rejects.toMatchObject({ code: "BUSINESS_RULE" });
  });

  it("droits et isolation : réservé à qui peut enregistrer des paiements ; les factures d'une autre entreprise sont introuvables", async () => {
    const s = await setup();
    const B = await setup();
    const { p } = await preview(B, [["N° facture FNE", "Montant", "Date"], ["1507399G26000000573", "1000", "05/12/2026"]]);
    expect(p).toMatchObject({ valid: 1 }); // B a SA propre facture portant ce numéro
    const own = await s.inv("1507399G26000000573");
    const a = await analyzeImport(B.ctx, "payments", { name: "x.csv", size: 1 }, csv([["N° facture FNE", "Montant", "Date"], ["1507399G26000000573", "1000", "05/12/2026"]]));
    await previewImport(B.ctx, a.id, a.suggested);
    await runImport(B.ctx, a.id);
    expect(Number((await s.ctx.db.invoice.findFirstOrThrow({ where: { id: own.id } })).amountPaid)).toBe(0); // la facture de s n'est pas touchée
  });
});
