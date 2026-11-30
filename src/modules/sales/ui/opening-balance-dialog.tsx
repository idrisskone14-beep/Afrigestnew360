"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { History } from "lucide-react";
import { toast } from "sonner";
import { Field, FormAlert } from "@/components/app/form-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { createOpeningBalanceAction } from "../actions";

const errText = (e: { message: string; fieldErrors?: Record<string, string[]> }) => (e.fieldErrors ? Object.values(e.fieldErrors).flat()[0] ?? e.message : e.message);
const lastYearEnd = () => `${new Date().getFullYear() - 1}-12-31`;

/** Saisie d'un solde antérieur (dette ancienne dont seul le montant restant dû est connu), rattaché au compte du client. */
export function OpeningBalanceDialog({ customerId, customerName }: { customerId: string; customerName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const empty = { amount: "", date: lastYearEnd(), dueDate: "", reference: "", notes: "" };
  const [f, setF] = useState(empty);

  const submit = () => start(async () => {
    setError(null);
    const res = await createOpeningBalanceAction({ customerId, amount: Number(f.amount), date: f.date, dueDate: f.dueDate, reference: f.reference, notes: f.notes });
    if (!res.ok) return setError(errText(res.error));
    toast.success(`Solde antérieur ${res.data.number} ajouté au compte de ${customerName}`);
    setOpen(false);
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setError(null); setF(empty); } }}>
      <DialogTrigger asChild><Button variant="outline"><History className="size-4" /> Ajouter un solde antérieur</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Solde antérieur — {customerName}</DialogTitle>
          <DialogDescription>Une dette ancienne dont vous ne connaissez que le montant restant dû. Elle s&apos;ajoute au compte du client et reçoit ses paiements comme une facture ; elle n&apos;est ni certifiée à la FNE, ni comptabilisée comme une vente nouvelle.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <FormAlert message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Montant restant dû *" htmlFor="ob-amount"><Input id="ob-amount" type="number" min={0} step="any" inputMode="decimal" autoFocus value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label="Date de la dette *" htmlFor="ob-date" hint="Date approximative si inconnue"><Input id="ob-date" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Échéance" htmlFor="ob-due" hint="Vide = déjà échue (date de la dette)"><Input id="ob-due" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
            <Field label="Référence" htmlFor="ob-ref" hint="Vide = ANC-année-code client"><Input id="ob-ref" maxLength={40} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          </div>
          <Field label="Libellé" htmlFor="ob-notes" hint="Ex. « Factures 2023 non soldées », « Reliquat travaux PK23 »"><Input id="ob-notes" maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <Button disabled={pending || !(Number(f.amount) > 0) || !f.date} onClick={submit}>{pending ? "Enregistrement…" : "Ajouter au compte du client"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
