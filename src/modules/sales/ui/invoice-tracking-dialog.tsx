"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ExternalLink, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, FormAlert } from "@/components/app/form-kit";
import { updateInvoiceTrackingAction } from "../actions";

export interface InvoiceTrackingInit {
  id: string;
  number: string;
  issueDate: string;
  customerOrderRef: string;
  receivedDate: string;
  servicePeriod: string;
}

/**
 * Actions d'une facture dans le rapport « Suivi des factures » : ouvrir la facture, et (avec le droit de modification)
 * corriger son suivi — n° de BC du client, date de réception, période facturée — sans quitter le rapport.
 */
export function InvoiceTrackingActions({ invoice, canEdit }: { invoice: InvoiceTrackingInit; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [ref, setRef] = useState(invoice.customerOrderRef);
  const [received, setReceived] = useState(invoice.receivedDate);
  const [period, setPeriod] = useState(invoice.servicePeriod);

  const reset = () => { setRef(invoice.customerOrderRef); setReceived(invoice.receivedDate); setPeriod(invoice.servicePeriod); setError(null); };
  const submit = () => start(async () => {
    setError(null);
    const res = await updateInvoiceTrackingAction({ id: invoice.id, customerOrderRef: ref, receivedDate: received, servicePeriod: period });
    if (!res.ok) return setError(res.error.fieldErrors ? Object.values(res.error.fieldErrors).flat()[0] ?? res.error.message : res.error.message);
    toast.success(`Suivi de la facture ${invoice.number} enregistré`);
    setOpen(false);
    router.refresh();
  });

  return (
    <div className="flex items-center justify-end gap-1 print:hidden">
      {canEdit && (
        <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) reset(); }}>
          <DialogTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Modifier le suivi de la facture ${invoice.number}`} title="Modifier le suivi"><Pencil className="size-4" /></Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Suivi de la facture {invoice.number}</DialogTitle>
              <DialogDescription>Ces informations ne changent ni les montants ni la facture certifiée : elles servent au suivi avec le client.</DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <FormAlert message={error} />
              <Field label="N° BC du client" htmlFor="trk-ref"><Input id="trk-ref" value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} placeholder="Ex. BC-2026-0142" /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Date de réception" htmlFor="trk-received" hint="Dépôt chez le client"><Input id="trk-received" type="date" value={received} min={invoice.issueDate} onChange={(e) => setReceived(e.target.value)} /></Field>
                <Field label="Période facturée" htmlFor="trk-period" hint="Mois des livraisons"><Input id="trk-period" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
                <Button type="submit" disabled={pending}>Enregistrer</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      <Button asChild variant="ghost" size="icon-sm" title="Ouvrir la facture">
        <Link href={`/app/sales/factures/${invoice.id}`} aria-label={`Ouvrir la facture ${invoice.number}`}><ExternalLink className="size-4" /></Link>
      </Button>
    </div>
  );
}
