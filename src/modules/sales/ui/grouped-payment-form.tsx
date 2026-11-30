"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Eraser, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Field, FormAlert } from "@/components/app/form-kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { currencyDecimals } from "@/core/money";
import { fmtDate, todayInput } from "@/lib/format";
import { formatMoney } from "@/lib/reference-data";
import { cn } from "@/lib/utils";
import { recordGroupedPaymentAction } from "../actions";
import { PAYMENT_METHODS } from "../schemas";

export interface OpenInvoiceOpt { id: string; number: string; issueDate: string; dueDate: string | null; total: number; balance: number }

const errText = (e: { message: string; fieldErrors?: Record<string, string[]> }) => (e.fieldErrors ? Object.values(e.fieldErrors).flat()[0] ?? e.message : e.message);

/**
 * Règlement d'un client réparti sur plusieurs factures : montant reçu, puis montant affecté à chaque facture (à la main ou
 * automatiquement, de la plus ancienne échéance à la plus récente). L'enregistrement exige que tout le montant reçu soit réparti.
 */
export function GroupedPaymentForm({ customers, customerId, invoices, accounts, currency, willValidate }: {
  customers: { id: string; name: string }[]; customerId: string; invoices: OpenInvoiceOpt[]; accounts: { id: string; name: string }[]; currency: string; willValidate: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ received: "", method: "BANK_TRANSFER", date: todayInput(), reference: "", accountId: "", notes: "" });
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");

  const dec = currencyDecimals(currency);
  const round = (n: number) => Math.round(n * 10 ** dec) / 10 ** dec;
  const amountOf = (id: string) => Number(alloc[id] || 0) || 0;
  const received = round(Number(f.received) || 0);
  const allocated = round(invoices.reduce((t, i) => t + round(amountOf(i.id)), 0));
  const gap = round(received - allocated);
  const today = todayInput();
  const shown = useMemo(() => invoices.filter((i) => !filter.trim() || i.number.toLowerCase().includes(filter.trim().toLowerCase())), [invoices, filter]);
  const over = (i: OpenInvoiceOpt) => amountOf(i.id) > i.balance + (dec === 0 ? 0.999 : 0.005);
  const lines = invoices.filter((i) => amountOf(i.id) > 0);
  const valid = received > 0 && lines.length > 0 && gap === 0 && !invoices.some(over);

  /** Répartit le montant reçu sur les factures, de la plus ancienne échéance à la plus récente. */
  const spread = () => {
    let left = received;
    const next: Record<string, string> = {};
    for (const i of invoices) {
      if (left <= 0) break;
      const take = round(Math.min(i.balance, left));
      if (take > 0) { next[i.id] = String(take); left = round(left - take); }
    }
    setAlloc(next);
  };

  const submit = () => start(async () => {
    setError(null);
    const res = await recordGroupedPaymentAction({
      customerId, received, method: f.method as "CASH", date: f.date, reference: f.reference, accountId: f.accountId, notes: f.notes,
      allocations: lines.map((i) => ({ invoiceId: i.id, amount: amountOf(i.id) })),
    });
    if (!res.ok) return setError(errText(res.error));
    toast.success(`Règlement enregistré sur ${res.data.count} facture${res.data.count > 1 ? "s" : ""}${res.data.status === "PENDING" ? ", en attente de validation" : ""}`);
    router.push("/app/sales/paiements");
    router.refresh();
  });

  return (
    <div className="space-y-6">
      <FormAlert message={error} />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Règlement reçu</CardTitle>
          <CardDescription>Un même versement (chèque, virement…) peut régler plusieurs factures du client. {willValidate ? "Les paiements sont validés immédiatement." : "Les paiements devront être validés par un responsable avant de réduire les soldes."}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Client *" className="sm:col-span-2 lg:col-span-1">
            <Select value={customerId || undefined} onValueChange={(v) => { setAlloc({}); router.replace(`/app/sales/paiements/nouveau?client=${v}`); }}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Choisir le client…" /></SelectTrigger>
              <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Montant reçu *" htmlFor="gp-amount"><Input id="gp-amount" type="number" min={0} step="any" inputMode="decimal" value={f.received} onChange={(e) => setF({ ...f, received: e.target.value })} /></Field>
          <Field label="Date *" htmlFor="gp-date"><Input id="gp-date" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Mode de paiement">
            <Select value={f.method} onValueChange={(v) => setF({ ...f, method: v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent></Select>
          </Field>
          <Field label="Référence" htmlFor="gp-ref" hint="N° de chèque, de virement, de transaction…"><Input id="gp-ref" value={f.reference} maxLength={100} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          {accounts.length > 0 && (
            <Field label="Compte crédité" hint="Vide = compte par défaut du mode de paiement">
              <Select value={f.accountId || "none"} onValueChange={(v) => setF({ ...f, accountId: v === "none" ? "" : v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Compte par défaut</SelectItem>{accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent></Select>
            </Field>
          )}
          <Field label="Notes" htmlFor="gp-notes" className="sm:col-span-2 lg:col-span-3"><Input id="gp-notes" value={f.notes} maxLength={500} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </CardContent>
      </Card>

      {customerId && (
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-3">
            <div>
              <h3 className="text-base font-semibold">Factures à régler</h3>
              <p className="text-sm text-muted-foreground">{invoices.length === 0 ? "Ce client n'a aucune facture en attente de paiement." : `${invoices.length} facture${invoices.length > 1 ? "s" : ""} en attente, de la plus ancienne échéance à la plus récente.`}</p>
            </div>
            {invoices.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {invoices.length > 8 && <Input placeholder="Filtrer par n° de facture…" aria-label="Filtrer les factures par numéro" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 w-56" />}
                <Button variant="outline" size="sm" disabled={!(received > 0)} onClick={spread}><Wand2 className="size-4" /> Répartir automatiquement</Button>
                <Button variant="ghost" size="sm" disabled={lines.length === 0} onClick={() => setAlloc({})}><Eraser className="size-4" /> Effacer</Button>
              </div>
            )}
          </div>
          {invoices.length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>N° facture</TableHead><TableHead className="hidden sm:table-cell">Date</TableHead><TableHead className="hidden md:table-cell">Échéance</TableHead><TableHead className="hidden text-right md:table-cell">Total</TableHead><TableHead className="text-right">Reste à payer</TableHead><TableHead className="w-48 text-right">Montant affecté</TableHead></TableRow></TableHeader>
                <TableBody>
                  {shown.map((i) => (
                    <TableRow key={i.id} className={cn(amountOf(i.id) > 0 && "bg-brand/5")}>
                      <TableCell className="whitespace-nowrap text-sm font-medium">{i.number}</TableCell>
                      <TableCell className="hidden whitespace-nowrap text-sm text-muted-foreground sm:table-cell">{fmtDate(i.issueDate)}</TableCell>
                      <TableCell className={cn("hidden whitespace-nowrap text-sm md:table-cell", i.dueDate && i.dueDate.slice(0, 10) < today ? "font-medium text-destructive" : "text-muted-foreground")}>{fmtDate(i.dueDate)}</TableCell>
                      <TableCell className="hidden whitespace-nowrap text-right text-sm tabular md:table-cell">{formatMoney(i.total, currency)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right text-sm tabular">{formatMoney(i.balance, currency)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Input type="number" min={0} step="any" inputMode="decimal" aria-label={`Montant affecté à la facture ${i.number}`} value={alloc[i.id] ?? ""} placeholder="0"
                            className={cn("h-9 w-32 text-right tabular", over(i) && "border-destructive")} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })} />
                          <Button variant="ghost" size="sm" className="px-2 text-xs" title="Affecter tout le reste à payer" onClick={() => setAlloc({ ...alloc, [i.id]: String(round(i.balance)) })}>Tout</Button>
                        </div>
                        {over(i) && <p className="mt-1 text-xs text-destructive">Dépasse le reste à payer</p>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t bg-muted/30 px-6 py-4">
            <dl className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
              <div><dt className="text-muted-foreground">Reçu</dt><dd className="font-semibold tabular">{formatMoney(received, currency)}</dd></div>
              <div><dt className="text-muted-foreground">Réparti ({lines.length} facture{lines.length > 1 ? "s" : ""})</dt><dd className="font-semibold tabular">{formatMoney(allocated, currency)}</dd></div>
              <div><dt className="text-muted-foreground">{gap < 0 ? "Réparti en trop" : "Reste à répartir"}</dt><dd className={cn("font-semibold tabular", gap === 0 && received > 0 ? "text-success" : "text-destructive")}>{formatMoney(Math.abs(gap), currency)}</dd></div>
            </dl>
            <Button disabled={pending || !valid} onClick={submit}>{pending ? "Enregistrement…" : "Enregistrer le règlement"}</Button>
          </div>
        </Card>
      )}
    </div>
  );
}
