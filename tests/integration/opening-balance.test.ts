import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { generateMissingEntries } from "@/modules/accounting/service";
import * as crm from "@/modules/crm/service";
import { customerSchema } from "@/modules/crm/schemas";
import { createCustomerOpeningBalance, createOpeningBill, createOpeningInvoice } from "@/modules/data/opening";
import * as sup from "@/modules/purchasing/suppliers";
import { supplierSchema } from "@/modules/purchasing/schemas";
import { certifyInvoice } from "@/modules/sales/fne/service";
import * as invoices from "@/modules/sales/invoices";
import * as payments from "@/modules/sales/payments";
import { groupedPaymentSchema, invoiceSchema, openingBalanceSchema } from "@/modules/sales/schemas";
import { ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("SOLDES", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  const customer = await crm.createCustomer(ctx, customerSchema.parse({ type: "COMPANY", name: "SIBM", paymentTermsDays: 30 }));
  return { ...co, ctx, customer };
}
type S = Awaited<ReturnType<typeof setup>>;
const add = (s: S, over: Record<string, unknown> = {}) => createCustomerOpeningBalance(s.ctx, openingBalanceSchema.parse({ customerId: s.customer.id, amount: 1200000, date: "2024-12-31", ...over }));

describe("solde antérieur d'un client (dette ancienne connue par son seul montant)", () => {
  it("rattaché au compte du client, numéroté ANC-année-code, payé comme une facture, sans écriture comptable ni FNE", async () => {
    const s = await setup();
    const a = await add(s, { notes: "Factures 2024 non soldées" });
    expect(a.number).toBe(`ANC-2024-${s.customer.code}`);
    const b = await add(s, { amount: 850000, date: "2024-06-30" });
    expect(b.number).toBe(`ANC-2024-${s.customer.code}-2`); // même année : suffixe
    const c = await add(s, { amount: 300000, date: "2025-12-31", dueDate: "2026-01-31", reference: "RELIQUAT-PK23" });
    expect(c.number).toBe("RELIQUAT-PK23");

    const full = await invoices.getInvoice(s.ctx, a.id);
    expect(full).toMatchObject({ customerId: s.customer.id, status: "ISSUED", importSource: "opening", notes: "Factures 2024 non soldées" });
    expect([Number(full.total), Number(full.taxTotal), Number(full.amountPaid)]).toEqual([1200000, 0, 0]);
    expect(full.dueDate?.toISOString().slice(0, 10)).toBe("2024-12-31"); // sans échéance : déjà échue
    expect(full.lines.map((l) => l.description)).toEqual(["Solde antérieur — Factures 2024 non soldées"]);
    expect((await invoices.getInvoice(s.ctx, c.id)).dueDate?.toISOString().slice(0, 10)).toBe("2026-01-31");
    expect((await invoices.customerBalance(s.ctx, s.customer.id)).outstanding.toNumber()).toBe(2350000); // dans l'encours du client

    // un règlement couvre un solde antérieur et une facture récente
    const tax = await s.ctx.db.tax.findFirstOrThrow({ where: { isDefault: true } });
    const draft = await invoices.createInvoice(s.ctx, invoiceSchema.parse({ customerId: s.customer.id, issueDate: "2026-11-02", lines: [{ description: "Transport", unit: "forfait", quantity: 1, unitPrice: 100000, discountPct: 0, taxId: tax.id }] }));
    const recent = await invoices.issueInvoice(s.ctx, { id: draft.id, installments: 1, allowOverLimit: true });
    await payments.recordGroupedPayment(s.ctx, groupedPaymentSchema.parse({ customerId: s.customer.id, received: 1318000, method: "BANK_TRANSFER", date: "2026-12-05", allocations: [{ invoiceId: a.id, amount: 1200000 }, { invoiceId: recent.id, amount: 118000 }] }));
    expect((await invoices.getInvoice(s.ctx, a.id)).status).toBe("PAID");

    // jamais comptabilisé comme une vente, ni à la création ni par le rattrapage ; jamais certifié FNE
    await generateMissingEntries(s.ctx);
    expect(await s.ctx.db.journalEntry.count({ where: { sourceType: "invoice", sourceId: { in: [a.id, b.id, c.id] } } })).toBe(0);
    expect(await s.ctx.db.journalEntry.count({ where: { sourceType: "invoice", sourceId: recent.id } })).toBe(1); // la vraie facture, elle, l'est
    await expect(certifyInvoice(s.ctx, b.id)).rejects.toMatchObject({ code: "BUSINESS_RULE", message: expect.stringContaining("ne se certifie pas") });

    // saisi par erreur : s'annule tant qu'il n'a reçu aucun paiement
    await invoices.cancelInvoice(s.ctx, b.id);
    expect((await invoices.getInvoice(s.ctx, b.id)).status).toBe("CANCELLED");
  });

  it("refus : référence de la numérotation automatique ou déjà prise, montant nul, client d'une autre entreprise", async () => {
    const s = await setup();
    await expect(add(s, { reference: "FAC-2024-00001" })).rejects.toMatchObject({ message: expect.stringContaining("numérotation automatique") });
    await add(s, { reference: "ANC-SIBM" });
    await expect(add(s, { reference: "ANC-SIBM" })).rejects.toMatchObject({ message: expect.stringContaining("déjà le numéro") });
    expect(openingBalanceSchema.safeParse({ customerId: s.customer.id, amount: 0, date: "2024-12-31" }).success).toBe(false);
    const B = await setup();
    await expect(createCustomerOpeningBalance(B.ctx, openingBalanceSchema.parse({ customerId: s.customer.id, amount: 1000, date: "2024-12-31" }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await B.ctx.db.invoice.count()).toBe(0);
  });

  it("import des soldes d'ouverture : factures clients et fournisseurs marquées « reprises » ; la migration marque celles déjà importées", async () => {
    const s = await setup();
    const supplier = await sup.createSupplier(s.ctx, supplierSchema.parse({ name: "Cimenterie", paymentTermsDays: 30 }));
    const doc = { partyName: "x", date: "2025-09-15", dueDate: "2025-10-15", subtotal: 1000000, taxTotal: 180000, total: 1180000, amountPaid: 0, notes: "" };
    const inv = await createOpeningInvoice(s.ctx, { ...doc, number: "FA-2025-001", partyId: s.customer.id });
    const bill = await createOpeningBill(s.ctx, { ...doc, number: "FF-884", partyId: supplier.id });
    expect(inv.importSource).toBe("opening");
    expect(bill.importSource).toBe("opening");
    await generateMissingEntries(s.ctx);
    expect(await s.ctx.db.journalEntry.count({ where: { sourceId: { in: [inv.id, bill.id] } } })).toBe(0);

    // documents repris avant ce correctif (sans marque) : la migration les retrouve par leur trace d'audit
    await platformDb.invoice.update({ where: { id: inv.id }, data: { importSource: null } });
    await platformDb.supplierBill.update({ where: { id: bill.id }, data: { importSource: null } });
    const sql = readFileSync(path.resolve("prisma/migrations/20261130300000_opening_import_source/migration.sql"), "utf8");
    // exécutée comme une migration : connexion propriétaire (DIRECT_URL), pas le rôle applicatif soumis à la sécurité par ligne
    const owner = new pg.Client({ connectionString: process.env.DIRECT_URL });
    await owner.connect();
    try { await owner.query(sql); } finally { await owner.end(); }
    expect((await platformDb.invoice.findUniqueOrThrow({ where: { id: inv.id } })).importSource).toBe("opening");
    expect((await platformDb.supplierBill.findUniqueOrThrow({ where: { id: bill.id } })).importSource).toBe("opening");
  });
});
