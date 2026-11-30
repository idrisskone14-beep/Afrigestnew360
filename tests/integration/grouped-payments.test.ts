import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import * as crm from "@/modules/crm/service";
import { customerSchema } from "@/modules/crm/schemas";
import * as tr from "@/modules/finance/treasury";
import * as invoices from "@/modules/sales/invoices";
import * as payments from "@/modules/sales/payments";
import { groupedPaymentSchema, invoiceSchema } from "@/modules/sales/schemas";
import { ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("REGLEMENTS", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  const tax = await ctx.db.tax.findFirstOrThrow({ where: { isDefault: true } });
  const customer = await crm.createCustomer(ctx, customerSchema.parse({ type: "COMPANY", name: "SIBM", paymentTermsDays: 30 }));
  /** Facture émise de `ht` HT + TVA 18 %, à la date et l'échéance voulues. */
  const invoice = async (ht: number, date: string, due: string, customerId = customer.id) => {
    const draft = await invoices.createInvoice(ctx, invoiceSchema.parse({ customerId, issueDate: date, dueDate: due, lines: [{ description: "Transport", unit: "forfait", quantity: 1, unitPrice: ht, discountPct: 0, taxId: tax.id }] }));
    return invoices.issueInvoice(ctx, { id: draft.id, installments: 1, allowOverLimit: true });
  };
  return { ...co, ctx, customer, invoice };
}
type S = Awaited<ReturnType<typeof setup>>;
const pay = (s: S, received: number, allocations: { invoiceId: string; amount: number }[], over: Partial<{ customerId: string; reference: string; accountId: string; method: string }> = {}) =>
  payments.recordGroupedPayment(s.ctx, groupedPaymentSchema.parse({ customerId: s.customer.id, received, method: "CHEQUE", date: "2026-12-05", reference: "CHQ-4471", ...over, allocations }));
const status = async (s: S, id: string) => { const i = await s.ctx.db.invoice.findFirstOrThrow({ where: { id } }); return [i.status, Number(i.amountPaid)]; };

describe("règlement groupé : un versement du client réparti sur plusieurs factures", () => {
  it("solde ou paie en partie chaque facture ; un reçu par facture, reliés au même règlement ; annulation d'une part seule", async () => {
    const s = await setup();
    const bank = (await tr.listAccounts(s.ctx)).find((a) => a.type === "BANK")!;
    const a = await s.invoice(10000, "2026-10-01", "2026-10-31"); // 11 800 TTC, la plus ancienne échéance
    const b = await s.invoice(20000, "2026-10-15", "2026-11-14"); // 23 600
    const c = await s.invoice(50000, "2026-11-01", "2026-12-01"); // 59 000

    const open = await payments.openInvoicesOf(s.ctx, s.customer.id);
    expect(open.map((i) => [i.number, i.balance])).toEqual([[a.number, 11800], [b.number, 23600], [c.number, 59000]]); // de la plus ancienne échéance à la plus récente

    const r = await pay(s, 45400, [{ invoiceId: a.id, amount: 11800 }, { invoiceId: b.id, amount: 23600 }, { invoiceId: c.id, amount: 10000 }], { accountId: bank.id });
    expect(r).toMatchObject({ count: 3, total: 45400, status: "VALIDATED" });
    expect(await status(s, a.id)).toEqual(["PAID", 11800]);
    expect(await status(s, b.id)).toEqual(["PAID", 23600]);
    expect(await status(s, c.id)).toEqual(["PARTIALLY_PAID", 10000]);

    const parts = await s.ctx.db.payment.findMany({ where: { batchId: r.batchId }, orderBy: { amount: "asc" } });
    expect(parts).toHaveLength(3);
    expect(new Set(parts.map((p) => p.number)).size).toBe(3); // un reçu numéroté par facture
    expect(parts.every((p) => p.reference === "CHQ-4471" && p.method === "CHEQUE" && p.accountId === bank.id && p.customerId === s.customer.id && p.status === "VALIDATED")).toBe(true);
    expect(parts.map((p) => p.date.toISOString().slice(0, 10))).toEqual(["2026-12-05", "2026-12-05", "2026-12-05"]);

    // une part se reprend seule, comme un paiement simple
    await payments.cancelPayment(s.ctx, parts.find((p) => p.invoiceId === b.id)!.id);
    expect(await status(s, b.id)).toEqual(["ISSUED", 0]);
    expect(await status(s, a.id)).toEqual(["PAID", 11800]);
    expect((await payments.openInvoicesOf(s.ctx, s.customer.id)).map((i) => i.number)).toEqual([b.number, c.number]);
  });

  it("tout ou rien : montant non réparti, dépassement, facture d'un autre client, facture en double ou soldée → rien n'est enregistré", async () => {
    const s = await setup();
    const a = await s.invoice(10000, "2026-10-01", "2026-10-31"); // 11 800
    const b = await s.invoice(20000, "2026-10-15", "2026-11-14"); // 23 600
    const other = await crm.createCustomer(s.ctx, customerSchema.parse({ type: "COMPANY", name: "PFO CONSTRUCTION", paymentTermsDays: 30 }));
    const x = await s.invoice(5000, "2026-10-15", "2026-11-14", other.id);
    const rule = (message: RegExp | string) => ({ code: "BUSINESS_RULE", message: expect.stringMatching(message) });

    await expect(pay(s, 40000, [{ invoiceId: a.id, amount: 11800 }, { invoiceId: b.id, amount: 23600 }])).rejects.toMatchObject(rule(/il reste .* à affecter/));
    await expect(pay(s, 30000, [{ invoiceId: a.id, amount: 11800 }, { invoiceId: b.id, amount: 23600 }])).rejects.toMatchObject(rule(/dépasse le montant reçu/));
    await expect(pay(s, 40000, [{ invoiceId: a.id, amount: 16400 }, { invoiceId: b.id, amount: 23600 }])).rejects.toMatchObject(rule(`dépasse le reste à payer de la facture ${a.number}`));
    await expect(pay(s, 16800, [{ invoiceId: a.id, amount: 11800 }, { invoiceId: x.id, amount: 5000 }])).rejects.toMatchObject(rule("n'appartient pas à SIBM"));
    await expect(pay(s, 23600, [{ invoiceId: a.id, amount: 11800 }, { invoiceId: a.id, amount: 11800 }])).rejects.toMatchObject(rule("figure deux fois"));
    expect(groupedPaymentSchema.safeParse({ customerId: s.customer.id, received: 100, method: "CASH", date: "2026-12-05", allocations: [] }).success).toBe(false);
    expect(await s.ctx.db.payment.count()).toBe(0);
    expect(await status(s, a.id)).toEqual(["ISSUED", 0]);

    await pay(s, 11800, [{ invoiceId: a.id, amount: 11800 }]);
    await expect(pay(s, 35400, [{ invoiceId: a.id, amount: 11800 }, { invoiceId: b.id, amount: 23600 }])).rejects.toMatchObject(rule(`facture ${a.number} n'accepte pas de paiement`));
    expect(await status(s, b.id)).toEqual(["ISSUED", 0]); // b n'a pas été payée à moitié
  });

  it("FCFA : une facture à centimes (reprise de la FNE) se solde au franc près ; isolation entre entreprises", async () => {
    const s = await setup();
    const a = await s.invoice(10000, "2026-10-01", "2026-10-31");
    await s.ctx.db.invoice.update({ where: { id: a.id }, data: { total: "249168.80", subtotal: "211160", taxTotal: "38008.80" } }); // totaux de l'export FNE
    const b = await s.invoice(20000, "2026-10-15", "2026-11-14");
    const r = await pay(s, 272769, [{ invoiceId: a.id, amount: 249169 }, { invoiceId: b.id, amount: 23600 }]);
    expect(r.count).toBe(2);
    expect(await status(s, a.id)).toEqual(["PAID", 249168.8]);

    const B = await setup();
    const c = await s.invoice(30000, "2026-10-15", "2026-11-14");
    await expect(payments.recordGroupedPayment(B.ctx, groupedPaymentSchema.parse({ customerId: B.customer.id, received: 35400, method: "CASH", date: "2026-12-05", allocations: [{ invoiceId: c.id, amount: 35400 }] }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(payments.recordGroupedPayment(B.ctx, groupedPaymentSchema.parse({ customerId: s.customer.id, received: 35400, method: "CASH", date: "2026-12-05", allocations: [{ invoiceId: c.id, amount: 35400 }] }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await status(s, c.id)).toEqual(["ISSUED", 0]);
  });
});
