import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Status } from "@/components/app/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { num } from "@/core/money";
import { requirePagePermission } from "@/core/tenant/guards";
import { fmtDate } from "@/lib/format";
import { formatMoney } from "@/lib/reference-data";
import { FNE_RECEIVED_SOURCE } from "@/modules/purchasing/fne-received";
import { FneReceivedImportCard } from "@/modules/purchasing/ui/fne-received-card";
import { fneFeatureEnabled } from "@/modules/sales/fne/feature";

export const metadata: Metadata = { title: "Factures FNE reçues" };

export default async function FneReceivedPage() {
  if (!fneFeatureEnabled()) notFound();
  const ctx = await requirePagePermission("purchases.bill.read");
  const canImport = ctx.can("purchases.bill.create") && ctx.can("purchases.supplier.create");
  const where = { importSource: FNE_RECEIVED_SOURCE };
  const [count, open, recent] = await Promise.all([
    ctx.db.supplierBill.count({ where }),
    ctx.db.supplierBill.aggregate({ where: { ...where, status: { in: ["POSTED", "PARTIALLY_PAID"] } }, _sum: { total: true, amountPaid: true }, _count: true }),
    ctx.db.supplierBill.findMany({ where, orderBy: [{ billDate: "desc" }, { createdAt: "desc" }], take: 15, include: { supplier: { select: { id: true, name: true } } } }),
  ]);
  const cur = ctx.company.currency;
  const due = num(open._sum.total ?? 0) - num(open._sum.amountPaid ?? 0);

  return (
    <div className="space-y-6">
      <div>
        <p className="max-w-3xl text-sm text-muted-foreground">Les factures certifiées par vos fournisseurs dans l&apos;espace FNE de la DGI, reprises dans vos achats : vous suivez ce que vous devez et enregistrez vos règlements comme pour toute facture fournisseur.</p>
      </div>
      {canImport && <FneReceivedImportCard />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card><CardContent className="space-y-1 p-5"><p className="text-sm text-muted-foreground">Factures reprises de la FNE</p><p className="text-2xl font-semibold tabular">{count.toLocaleString("fr-FR")}</p></CardContent></Card>
        <Card><CardContent className="space-y-1 p-5"><p className="text-sm text-muted-foreground">Reste à payer ({open._count} facture{open._count > 1 ? "s" : ""})</p><p className="text-2xl font-semibold tabular">{formatMoney(due, cur)}</p></CardContent></Card>
      </div>
      {recent.length > 0 && (
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 px-6 pt-5 pb-3"><h3 className="text-base font-semibold">Dernières factures reprises</h3><Link href="/app/purchases/factures" className="text-sm text-brand hover:underline">Toutes les factures fournisseur</Link></div>
          <Table>
            <TableHeader><TableRow><TableHead>N° FNE</TableHead><TableHead>Fournisseur</TableHead><TableHead className="hidden sm:table-cell">Date</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Statut</TableHead></TableRow></TableHeader>
            <TableBody>
              {recent.map((b) => (
                <TableRow key={b.id}>
                  <TableCell><Link href={`/app/purchases/factures/${b.id}`} className="text-sm font-medium hover:text-brand">{b.number}</Link></TableCell>
                  <TableCell className="text-sm"><Link href={`/app/purchases/fournisseurs/${b.supplier.id}`} className="hover:text-brand">{b.supplier.name}</Link></TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground sm:table-cell">{fmtDate(b.billDate)}</TableCell>
                  <TableCell className="text-right text-sm tabular">{formatMoney(num(b.total), b.currency)}</TableCell>
                  <TableCell><Status value={b.status} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
