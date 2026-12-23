import type { Metadata } from "next";
import { EntityDocuments } from "@/modules/documents/ui/entity-documents";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Ban, MailCheck, MailX, Pencil, Trash2 } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { Status } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AppError } from "@/core/errors";
import { d, num } from "@/core/money";
import { requirePagePermission } from "@/core/tenant/guards";
import { fmtDate, fmtMonth } from "@/lib/format";
import { formatMoney } from "@/lib/reference-data";
import { cancelInvoiceAction, deleteInvoiceAction } from "@/modules/sales/actions";
import { customerBalance, getInvoice, invoiceBalance, isOverdue } from "@/modules/sales/invoices";
import { DocHeader, PdfLinks } from "@/modules/sales/ui/doc-kit";
import { DispatchHistory } from "@/modules/sales/ui/dispatch-history";
import { MakeRecurringDialog } from "@/modules/sales/ui/recurring-dialogs";
import { DocumentPreview } from "@/modules/sales/ui/document-preview";
import { CopyShareLinkButton, SendDocumentDialog } from "@/modules/sales/ui/send-dialog";
import { listDispatches, sendDefaults } from "@/modules/sales/dispatch";
import { invoicePreview } from "@/modules/sales/ui/sales-editor-data";
import { CreditNoteDialog, IssueInvoiceDialog, PaymentDialog, ReminderDialog } from "@/modules/sales/ui/invoice-dialogs";
import { PaymentRowActions } from "@/modules/sales/ui/payment-row-actions";
import { defaultFneTemplate, fneFeatureEnabled } from "@/modules/sales/fne/client";
import type { FnePaymentMethod, FneTemplate } from "@/modules/sales/fne/schemas";
import { getFneSettings } from "@/modules/sales/fne/service";
import { FneStatusCard } from "@/modules/sales/fne/status-card";

export const metadata: Metadata = { title: "Facture" };
const METHOD: Record<string, string> = { CASH: "Espèces", BANK_TRANSFER: "Virement", CHEQUE: "Chèque", MOBILE_MONEY: "Mobile money", CARD: "Carte", OTHER: "Autre" };

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePermission("finance.invoice.read");
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const i = await getInvoice(ctx, id).catch((e) => { if (e instanceof AppError && e.code === "NOT_FOUND") notFound(); throw e; });
  const cur = i.currency;
  const recurringSource = i.recurringId ? await ctx.db.recurringInvoice.findFirst({ where: { id: i.recurringId }, select: { id: true, title: true } }) : null;
  const deductedIn = i.deductedInId ? await ctx.db.invoice.findFirst({ where: { id: i.deductedInId }, select: { id: true, number: true } }) : null;
  const balance = invoiceBalance(i).toNumber();
  const overdue = isOverdue(i);
  const live = i.status === "ISSUED" || i.status === "PARTIALLY_PAID" || i.status === "PAID";
  const open = i.status === "ISSUED" || i.status === "PARTIALLY_PAID";
  const canUpdate = ctx.can("finance.invoice.update");
  const canValidate = ctx.can("finance.payment.validate");
  const sendable = ctx.can("finance.invoice.send") && i.status !== "DRAFT" && i.status !== "CANCELLED";
  const [dispatches, defaults] = await Promise.all([listDispatches(ctx, "invoice", id), sendable ? sendDefaults(ctx, "invoice", id) : Promise.resolve(null)]);
  const accounts = ctx.hasModule("finance") && ctx.can("finance.account.read") ? await ctx.db.financeAccount.findMany({ where: { deletedAt: null, isActive: true }, select: { id: true, name: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }) : [];

  // lignes créditables = quantité facturée − déjà créditée (avoirs non annulés)
  const credited = await ctx.db.creditNoteLine.findMany({ where: { creditNote: { invoiceId: id, status: { not: "CANCELLED" } } }, select: { invoiceLineId: true, quantity: true } });
  const creditedBy = new Map<string, number>();
  for (const c of credited) if (c.invoiceLineId) creditedBy.set(c.invoiceLineId, (creditedBy.get(c.invoiceLineId) ?? 0) + num(c.quantity));
  const creditable = i.lines.map((l) => ({ id: l.id, description: l.description, unit: l.unit, unitPrice: num(l.unitPrice), creditable: d(l.quantity).minus(creditedBy.get(l.id) ?? 0).toNumber() }));

  // certification FNE : type de client proposé d'après la fiche client (B2G se choisit à la main)
  const fneSettings = await getFneSettings(ctx);
  const fneEnabled = fneFeatureEnabled() && Boolean(fneSettings?.enabled);
  const fneDefaults = { template: (i.fneTemplate as FneTemplate | null) ?? defaultFneTemplate(i.customer, ctx.company.country), payment: (i.fnePaymentMethod as FnePaymentMethod | null) ?? "deferred" as FnePaymentMethod };

  // contexte crédit pour l'émission d'un brouillon
  let creditWarning: string | undefined;
  if (i.status === "DRAFT" && i.customer.creditLimit) {
    const bal = await customerBalance(ctx, i.customerId);
    if (bal.outstanding.plus(i.total).gt(i.customer.creditLimit)) creditWarning = `Plafond de crédit (${formatMoney(num(i.customer.creditLimit), cur)}) dépassé avec cette facture : encours actuel ${formatMoney(bal.outstanding.toNumber(), cur)}.`;
  }

  return (
    <div className="space-y-6">
      <DocHeader
        crumbs={[{ label: "Factures", href: "/app/sales/factures" }, { label: i.number ?? "Brouillon" }]}
        title={i.kind === "DEPOSIT" ? (i.number ? `Facture d'acompte ${i.number}` : "Facture d'acompte (brouillon)") : i.number ? `Facture ${i.number}` : "Facture (brouillon)"}
        badges={<Status value={overdue ? "OVERDUE" : i.status} />}
        subtitle={<>Pour <Link href={`/app/crm/clients/${i.customerId}`} className="text-foreground hover:text-brand">{i.customer.name}</Link> {i.customerOrderRef ? ` · BC client ${i.customerOrderRef}` : ""} · émise le {fmtDate(i.issueDate)}{i.receivedDate ? ` · reçue le ${fmtDate(i.receivedDate)}` : ""}{i.servicePeriod ? ` · période ${fmtMonth(i.servicePeriod)}` : ""} · échéance {fmtDate(i.dueDate)}{i.orderId ? <> · <Link href={`/app/sales/commandes/${i.orderId}`} className="text-brand hover:underline">commande</Link></> : null}</>}
        actions={<><PdfLinks kind="invoice" id={i.id} />{canUpdate && i.status === "DRAFT" && <Button variant="outline" asChild><Link href={`/app/sales/factures/${i.id}/modifier`}><Pencil className="size-4" /> Modifier</Link></Button>}</>}
      />

      <Card className="py-0">
        <CardContent className="space-y-3 p-4">
          {sendable && (
            <p role="status" className={`flex items-center gap-2 text-sm ${i.sentAt ? "text-muted-foreground" : "font-medium"}`}>
              {i.sentAt ? <MailCheck className="size-4 text-brand-blue" aria-hidden="true" /> : <MailX className="size-4 text-warning" aria-hidden="true" />}
              {i.sentAt ? `Envoyée au client le ${fmtDate(i.sentAt)}.` : "Pas encore envoyée au client."}
            </p>
          )}
          {i.status === "CANCELLED" && <p className="text-sm text-muted-foreground">Facture annulée le {fmtDate(i.cancelledAt)}.</p>}
          {/* une seule action principale (verte) selon l'état ; les autres en second plan ; annuler / supprimer à part, à droite */}
          <div className="flex flex-wrap items-center gap-2">
            {i.status === "DRAFT" && canUpdate && <IssueInvoiceDialog invoiceId={i.id} total={num(i.total)} currency={cur} canOverride={ctx.can("sales.discount.approve")} creditWarning={creditWarning} fne={fneEnabled && fneSettings?.autoCertify ? fneDefaults : undefined} />}
            {sendable && defaults && !i.sentAt && <SendDocumentDialog kind="invoice" id={i.id} defaults={defaults} />}
            {open && ctx.can("finance.payment.create") && balance > 0 && <PaymentDialog invoiceId={i.id} balance={balance} currency={cur} willValidate={canValidate} accounts={accounts} primary={!sendable || Boolean(i.sentAt)} />}
            {overdue && canUpdate && <ReminderDialog invoiceId={i.id} hasEmail={Boolean(i.customer.email)} nextLevel={i.reminders.length + 1} />}
            {sendable && defaults && i.sentAt && <SendDocumentDialog kind="invoice" id={i.id} defaults={defaults} resend />}
            {sendable && <CopyShareLinkButton kind="invoice" id={i.id} />}
            {live && ctx.can("finance.credit_note.create") && creditable.some((l) => l.creditable > 0) && <CreditNoteDialog invoiceId={i.id} lines={creditable} />}
            {i.status !== "CANCELLED" && i.kind === "STANDARD" && ctx.can("finance.invoice.create") && <MakeRecurringDialog invoiceId={i.id} customerName={i.customer.name} />}
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              {open && ctx.can("finance.invoice.delete") && i.payments.every((p) => p.status === "CANCELLED") && num(i.creditedAmount) === 0 && !(i.fneStatus && i.fneStatus !== "FAILED") && <ActionButton action={cancelInvoiceAction} input={{ id: i.id }} variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" label="Annuler la facture" icon={<Ban className="size-4" />} success="Facture annulée" confirm={{ title: "Annuler cette facture ?", description: "Le numéro est conservé (statut « annulée ») et les quantités facturées sont libérées sur la commande.", confirmLabel: "Annuler la facture" }} />}
              {i.status === "DRAFT" && ctx.can("finance.invoice.delete") && <ActionButton action={deleteInvoiceAction} input={{ id: i.id }} variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" label="Supprimer le brouillon" icon={<Trash2 className="size-4" />} redirectTo="/app/sales/factures" success="Brouillon supprimé" confirm={{ title: "Supprimer ce brouillon ?" }} />}
            </div>
          </div>
        </CardContent>
      </Card>

      {i.status !== "DRAFT" && (i.status !== "CANCELLED" || i.fneStatus) && (
        <FneStatusCard kind="invoice" doc={i} enabled={fneEnabled && i.status !== "CANCELLED"} canCertify={canUpdate} invoiceDefaults={fneDefaults} blockedReason={i.importSource === "opening" ? "Solde antérieur repris : pas de certification FNE (ce n'est pas une vente nouvelle)." : undefined} />
      )}

      <section aria-label="Document" className="rounded-xl bg-muted/70 p-3 sm:p-6">
        <DocumentPreview data={await invoicePreview(ctx, i, balance)} />
      </section>

      {recurringSource && <p role="status" className="rounded-lg border bg-card px-4 py-3 text-sm">Facture générée par le modèle récurrent <Link href="/app/sales/recurrentes" className="text-brand hover:underline">{recurringSource.title}</Link>.</p>}
      {i.kind === "DEPOSIT" && <p role="status" className="rounded-lg border bg-card px-4 py-3 text-sm">Facture d&apos;acompte : {deductedIn ? <>déduite de la facture finale <Link href={`/app/sales/factures/${deductedIn.id}`} className="text-brand hover:underline">{deductedIn.number ?? "brouillon"}</Link>.</> : "elle sera déduite automatiquement de la facture finale (créée depuis le devis ou la commande)."}</p>}
      <DispatchHistory rows={dispatches} />

      {i.installments.length > 1 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Échéancier</CardTitle></CardHeader>
          <CardContent className="divide-y p-0">
            {i.installments.map((x) => {
              const paid = num(x.paidAmount) >= num(x.amount);
              return <div key={x.id} className="flex items-center gap-3 px-6 py-3 text-sm"><span className="flex-1">Échéance {x.position + 1} · {fmtDate(x.dueDate)}</span><span className="tabular">{formatMoney(num(x.amount), cur)}</span><Status value={paid ? "PAID" : num(x.paidAmount) > 0 ? "PARTIALLY_PAID" : x.dueDate < new Date() ? "OVERDUE" : "ISSUED"} /></div>;
            })}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="overflow-hidden lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Paiements</CardTitle></CardHeader>
          <CardContent className="p-0">
            {i.payments.length === 0 ? <p className="px-6 pb-6 text-sm text-muted-foreground">Aucun paiement enregistré.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Reçu</TableHead><TableHead>Date</TableHead><TableHead className="hidden sm:table-cell">Mode</TableHead><TableHead className="text-right">Montant</TableHead><TableHead>Statut</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
                <TableBody>
                  {i.payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="text-sm font-medium">{p.number}<span className="block text-xs font-normal text-muted-foreground">{p.reference ?? ""}</span></TableCell>
                      <TableCell className="text-sm text-muted-foreground">{fmtDate(p.date)}</TableCell>
                      <TableCell className="hidden text-sm sm:table-cell">{METHOD[p.method]}</TableCell>
                      <TableCell className="text-right text-sm tabular">{formatMoney(num(p.amount), cur)}</TableCell>
                      <TableCell><Status value={p.status === "VALIDATED" ? "PAID" : p.status === "CANCELLED" ? "CANCELLED" : "PENDING_APPROVAL"} /></TableCell>
                      <TableCell><PaymentRowActions id={p.id} status={p.status} canValidate={canValidate} canCancel={ctx.can("finance.payment.create") && (p.status === "PENDING" || canValidate)} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {i.creditNotes.length > 0 && (
          <Card>
            <CardHeader><CardTitle className="text-base">Avoirs</CardTitle></CardHeader>
            <CardContent className="divide-y p-0">
              {i.creditNotes.map((c) => <Link key={c.id} href={`/app/sales/avoirs/${c.id}`} className="flex items-center gap-3 px-6 py-3 hover:bg-muted/50"><span className="flex-1 text-sm font-medium">{c.number ?? "Brouillon"}</span><span className="tabular text-sm">{formatMoney(num(c.total), cur)}</span><Status value={c.status} /></Link>)}
            </CardContent>
          </Card>
        )}
        {i.reminders.length > 0 && (
          <Card>
            <CardHeader><CardTitle className="text-base">Relances</CardTitle></CardHeader>
            <CardContent className="divide-y p-0">
              {i.reminders.map((r) => <div key={r.id} className="px-6 py-3 text-sm"><p className="font-medium">Relance n°{r.level} · {r.channel === "EMAIL" ? "e-mail" : r.channel === "PHONE" ? "appel" : "autre"}</p><p className="text-xs text-muted-foreground">{fmtDate(r.sentAt)}{r.note ? ` · ${r.note}` : ""}</p></div>)}
            </CardContent>
          </Card>
        )}
      </div>
      <EntityDocuments ctx={ctx} type="invoice" id={id} />
    </div>
  );
}
