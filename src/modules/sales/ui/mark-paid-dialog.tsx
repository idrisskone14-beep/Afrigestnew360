"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSelection } from "@/components/app/data-list";
import { Field, FormAlert } from "@/components/app/form-kit";
import { todayInput } from "@/lib/format";
import { formatMoney } from "@/lib/reference-data";
import { markInvoicesPaidAction } from "../actions";
import { PAYMENT_METHODS } from "../schemas";

/**
 * Action groupée « Marquer comme payées » (barre de sélection d'une liste de factures) : chaque facture cochée reçoit un paiement
 * de son reste à payer, à la date, au mode et à la référence indiqués. Les factures déjà soldées, annulées ou en brouillon sont ignorées.
 */
export function MarkPaidButton({ currency, willValidate, accounts }: { currency: string; willValidate: boolean; accounts: { id: string; name: string }[] }) {
  const router = useRouter();
  const { ids, clear } = useSelection();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<{ number: string; reason: string }[]>([]);
  const [f, setF] = useState({ method: "BANK_TRANSFER", date: todayInput(), reference: "", accountId: "" });
  const n = ids.length;

  const submit = () => start(async () => {
    setError(null); setSkipped([]);
    const res = await markInvoicesPaidAction({ ids, ...f, method: f.method as "CASH" });
    if (!res.ok) return setError(res.error.fieldErrors ? Object.values(res.error.fieldErrors).flat()[0] ?? res.error.message : res.error.message);
    const r = res.data;
    if (r.paid > 0) {
      toast.success(`${r.paid} facture${r.paid > 1 ? "s" : ""} ${r.pending ? `en attente de validation (${formatMoney(r.amount, currency)})` : `marquée${r.paid > 1 ? "s" : ""} payée${r.paid > 1 ? "s" : ""} (${formatMoney(r.amount, currency)})`}`);
      clear();
      router.refresh();
    }
    if (r.skipped.length) setSkipped(r.skipped);
    else setOpen(false);
  });

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setError(null); setSkipped([]); } }}>
      <DialogTrigger asChild><Button type="button" size="sm"><CheckCheck className="size-4" /> Marquer comme payées</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Marquer {n} facture{n > 1 ? "s" : ""} comme payée{n > 1 ? "s" : ""}</DialogTitle>
          <DialogDescription>
            Chaque facture reçoit un paiement de tout son reste à payer, avec la date et le mode ci-dessous (un reçu par facture).
            {willValidate ? " Les paiements sont validés immédiatement." : " Les paiements devront être validés par un responsable."} Les factures déjà payées sont ignorées.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <FormAlert message={error} />
          {skipped.length > 0 && (
            <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              <p className="font-medium">{skipped.length} facture{skipped.length > 1 ? "s" : ""} non traitée{skipped.length > 1 ? "s" : ""} :</p>
              <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">{skipped.map((s, i) => <li key={i}>{s.number} — {s.reason}</li>)}</ul>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date du paiement" htmlFor="mp-date"><Input id="mp-date" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field>
            <Field label="Mode de paiement">
              <Select value={f.method} onValueChange={(v) => setF({ ...f, method: v })}><SelectTrigger className="w-full" aria-label="Mode de paiement"><SelectValue /></SelectTrigger><SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent></Select>
            </Field>
          </div>
          <Field label="Référence" htmlFor="mp-ref" hint="Facultatif : n° de relevé, de chèque…"><Input id="mp-ref" value={f.reference} maxLength={100} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          {accounts.length > 0 && (
            <Field label="Compte crédité" hint="Vide = compte par défaut du mode de paiement">
              <Select value={f.accountId || "none"} onValueChange={(v) => setF({ ...f, accountId: v === "none" ? "" : v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Compte par défaut</SelectItem>{accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent></Select>
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>{skipped.length ? "Fermer" : "Annuler"}</Button>
            {!(skipped.length && n === 0) && <Button type="submit" disabled={pending || n === 0}>Marquer payée{n > 1 ? "s" : ""}</Button>}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
