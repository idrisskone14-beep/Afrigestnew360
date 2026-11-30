import type { Metadata } from "next";
import { z } from "zod";
import { requirePagePermission } from "@/core/tenant/guards";
import { param, type SearchParams } from "@/lib/list-params";
import { openInvoicesOf } from "@/modules/sales/payments";
import { GroupedPaymentForm } from "@/modules/sales/ui/grouped-payment-form";

export const metadata: Metadata = { title: "Nouveau règlement" };

/** Saisie d'un règlement client réparti sur une ou plusieurs factures (?client=… présélectionne le client). */
export default async function NewGroupedPaymentPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requirePagePermission("finance.payment.create");
  const sp = await searchParams;
  const wanted = param(sp, "client") ?? "";
  const [customers, accounts] = await Promise.all([
    ctx.db.customer.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 2000 }),
    ctx.hasModule("finance") && ctx.can("finance.account.read") ? ctx.db.financeAccount.findMany({ where: { deletedAt: null, isActive: true }, select: { id: true, name: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }) : Promise.resolve([]),
  ]);
  const customerId = z.string().uuid().safeParse(wanted).success && customers.some((c) => c.id === wanted) ? wanted : "";
  const invoices = customerId ? await openInvoicesOf(ctx, customerId) : [];
  return (
    <GroupedPaymentForm
      key={customerId}
      customers={customers}
      customerId={customerId}
      invoices={invoices.map((i) => ({ id: i.id, number: i.number, issueDate: i.issueDate.toISOString(), dueDate: i.dueDate?.toISOString() ?? null, total: i.total, balance: i.balance }))}
      accounts={accounts}
      currency={invoices[0]?.currency ?? ctx.company.currency}
      willValidate={ctx.can("finance.payment.validate")}
    />
  );
}
