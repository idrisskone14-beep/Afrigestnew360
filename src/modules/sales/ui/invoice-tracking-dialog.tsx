"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ExternalLink, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, FormAlert } from "@/components/app/form-kit";
import { roundMoney } from "@/core/money";
import { fmtDate } from "@/lib/format";
import { formatMoney } from "@/lib/reference-data";
import { cn } from "@/lib/utils";
import { getInvoiceTrackingAction, updateInvoiceTrackingAction } from "../actions";
import { PAYMENT_METHODS } from "../schemas";
import { PaymentDialog } from "./invoice-dialogs";

type Tracking = Extract<Awaited<ReturnType<typeof getInvoiceTrackingAction>>, { ok: true }>["data"];
interface LineDraft { key: number; id: string; netAmount: number; description: string; unit: string; orderedQty: string; quantity: string; unitPrice: string; fromOrder: boolean }

const numStr = (n: number | null) => (n === null ? "" : String(n));
const num = (s: string) => { const n = Number(s.replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
let seq = 0;

/**
 * Actions d'une facture dans le rapport « Suivi des factures » : ouvrir la facture et, avec le droit de modification,
 * corriger sans quitter le rapport les références (BC global et client), la réception, la période et le détail des lignes.
 * Sur une facture reprise du registre FNE (une seule ligne « Facture FNE n° … »), le détail réel se saisit ligne par ligne,
 * à total HT inchangé.
 */
export function InvoiceTrackingActions({ invoiceId, number, canEdit, payment }: {
  invoiceId: string; number: string; canEdit: boolean;
  /** Bouton « Encaisser » (facture non soldée, droit d'enregistrer un paiement). */
  payment?: { balance: number; currency: string; willValidate: boolean; accounts: { id: string; name: string }[] };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, startLoad] = useTransition();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Tracking | null>(null);
  const [f, setF] = useState({ customerGlobalRef: "", customerOrderRef: "", receivedDate: "", servicePeriod: "" });
  const [lines, setLines] = useState<LineDraft[]>([]);

  const load = () => startLoad(async () => {
    setError(null); setData(null);
    const res = await getInvoiceTrackingAction({ id: invoiceId });
    if (!res.ok) return setError(res.error.message);
    const t = res.data;
    setData(t);
    setF({ customerGlobalRef: t.customerGlobalRef, customerOrderRef: t.customerOrderRef, receivedDate: t.receivedDate, servicePeriod: t.servicePeriod });
    setLines(t.lines.map((l) => ({ key: ++seq, id: l.id, netAmount: l.netAmount, description: l.description, unit: l.unit, orderedQty: numStr(l.orderedQty), quantity: numStr(l.quantity), unitPrice: numStr(l.unitPrice), fromOrder: l.fromOrder })));
  });

  const money = (v: number) => formatMoney(v, data?.currency ?? "XOF");
  const editAmounts = Boolean(data?.amountsEditable);
  // montants figés : ceux enregistrés (remises comprises) ; facture reprise : recalculés à la saisie
  const lineNet = (l: LineDraft) => (editAmounts ? roundMoney(num(l.quantity) * num(l.unitPrice), data?.currency ?? "XOF").toNumber() : l.netAmount);
  const linesNet = lines.reduce((s, l) => s + lineNet(l), 0);
  const gap = data && editAmounts ? Math.round((linesNet - data.net) * 100) / 100 : 0;
  const set = (key: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // nouvelle ligne vide (l'unité « forfait » de la ligne FNE reprise n'est pas recopiée)
  const addLine = () => setLines((ls) => [...ls, { key: ++seq, id: "", netAmount: 0, description: "", unit: ls[ls.length - 1]?.unit === "forfait" ? "" : ls[ls.length - 1]?.unit ?? "", orderedQty: "", quantity: "", unitPrice: "", fromOrder: false }]);

  const submit = () => start(async () => {
    setError(null);
    const res = await updateInvoiceTrackingAction({
      id: invoiceId, ...f,
      lines: lines.map((l) => ({ id: l.id, description: l.description, unit: l.unit, orderedQty: l.orderedQty.trim() === "" ? "" : num(l.orderedQty), quantity: num(l.quantity), unitPrice: num(l.unitPrice) })),
    });
    if (!res.ok) return setError(res.error.fieldErrors ? Object.values(res.error.fieldErrors).flat()[0] ?? res.error.message : res.error.message);
    toast.success(`Facture ${number} mise à jour`);
    setOpen(false);
    router.refresh();
  });

  const cell = "h-9 px-2 text-sm";
  return (
    <div className="flex items-center justify-end gap-1 print:hidden">
      {payment && <PaymentDialog compact label={number} invoiceId={invoiceId} balance={payment.balance} currency={payment.currency} willValidate={payment.willValidate} accounts={payment.accounts} />}
      {canEdit && (
        <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) load(); }}>
          <DialogTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Modifier la facture ${number}`} title="Modifier"><Pencil className="size-4" /></Button>
          </DialogTrigger>
          <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle>Modifier la facture {number}</DialogTitle>
              <DialogDescription>
                {data ? <>{data.customer} · émise le {fmtDate(data.issueDate)} · {money(data.total)} TTC</> : "Chargement…"}
              </DialogDescription>
            </DialogHeader>
            {loading && !data && <p className="py-8 text-center text-sm text-muted-foreground">Chargement…</p>}
            {!data && error && <FormAlert message={error} />}
            {data && (
              <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                <FormAlert message={error} />
                <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="N° BC global" htmlFor="trk-global"><Input id="trk-global" value={f.customerGlobalRef} maxLength={60} onChange={(e) => setF({ ...f, customerGlobalRef: e.target.value })} placeholder="Marché, contrat cadre…" /></Field>
                  <Field label="N° BC client" htmlFor="trk-ref"><Input id="trk-ref" value={f.customerOrderRef} maxLength={60} onChange={(e) => setF({ ...f, customerOrderRef: e.target.value })} placeholder="Ex. BC-2026-0142" /></Field>
                  <Field label="Date de réception" htmlFor="trk-received" hint="Dépôt chez le client"><Input id="trk-received" type="date" value={f.receivedDate} min={data.issueDate} onChange={(e) => setF({ ...f, receivedDate: e.target.value })} /></Field>
                  <Field label="Période facturée" htmlFor="trk-period" hint="Mois des livraisons"><Input id="trk-period" type="month" value={f.servicePeriod} onChange={(e) => setF({ ...f, servicePeriod: e.target.value })} /></Field>
                </section>

                <section className="grid gap-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold">Lignes</h3>
                    {editAmounts && <span className="text-xs text-muted-foreground">Détaillez la facture (désignations, quantités, prix) : le total HT doit rester {money(data.net)}.</span>}
                  </div>
                  <div className="hidden grid-cols-[minmax(0,1fr)_5rem_6rem_6rem_7.5rem_7rem_2rem] gap-2 px-1 text-xs text-muted-foreground sm:grid">
                    <span>Désignation</span><span>Unité</span><span className="text-right">Qté cmdée</span><span className="text-right">Qté livrée</span><span className="text-right">PU HT</span><span className="text-right">Montant HT</span><span />
                  </div>
                  {lines.map((l, i) => (
                    <div key={l.key} className="grid grid-cols-2 gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_5rem_6rem_6rem_7.5rem_7rem_2rem] sm:items-center sm:rounded-none sm:border-0 sm:p-0">
                      <Input aria-label={`Désignation ligne ${i + 1}`} className={cn(cell, "col-span-2 sm:col-span-1")} value={l.description} maxLength={500} onChange={(e) => set(l.key, { description: e.target.value })} placeholder="Désignation" required />
                      <Input aria-label={`Unité ligne ${i + 1}`} className={cell} value={l.unit} maxLength={20} onChange={(e) => set(l.key, { unit: e.target.value })} placeholder="Unité" />
                      <Input aria-label={`Quantité commandée ligne ${i + 1}`} className={cn(cell, "text-right")} inputMode="decimal" value={l.orderedQty} disabled={l.fromOrder} title={l.fromOrder ? "Quantité de la commande reliée" : undefined} onChange={(e) => set(l.key, { orderedQty: e.target.value })} placeholder="Qté cmdée" />
                      <Input aria-label={`Quantité livrée ligne ${i + 1}`} className={cn(cell, "text-right")} inputMode="decimal" value={l.quantity} disabled={!editAmounts} onChange={(e) => set(l.key, { quantity: e.target.value })} placeholder="Qté livrée" />
                      <Input aria-label={`Prix unitaire ligne ${i + 1}`} className={cn(cell, "text-right")} inputMode="decimal" value={l.unitPrice} disabled={!editAmounts} onChange={(e) => set(l.key, { unitPrice: e.target.value })} placeholder="PU HT" />
                      <span className="self-center text-right text-sm tabular sm:pr-1">{money(lineNet(l))}</span>
                      {editAmounts && lines.length > 1
                        ? <Button type="button" variant="ghost" size="icon-sm" aria-label={`Retirer la ligne ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="size-4" /></Button>
                        : <span className="hidden sm:block" />}
                    </div>
                  ))}
                  {editAmounts && <div><Button type="button" variant="outline" size="sm" onClick={addLine}><Plus className="size-4" /> Ajouter une ligne</Button></div>}
                </section>

                <section className="grid gap-1 rounded-lg bg-muted/50 p-3 text-sm sm:grid-cols-3">
                  <p>Total HT des lignes : <strong className={cn("tabular", gap !== 0 && "text-destructive")}>{money(linesNet)}</strong></p>
                  <p>TVA (inchangée) : <span className="tabular">{money(data.taxTotal)}</span></p>
                  <p>TTC (inchangé) : <span className="tabular">{money(data.total)}</span></p>
                  {gap !== 0 && <p role="status" className="text-destructive sm:col-span-3">Écart de {money(Math.abs(gap))} {gap > 0 ? "en trop" : "manquant"} par rapport au total HT de la facture ({money(data.net)}).</p>}
                </section>

                <section className="grid gap-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold">Paiements</h3>
                    <span className="text-xs text-muted-foreground">
                      {data.dueDate ? <>Échéance {fmtDate(data.dueDate)} · </> : null}Encaissé {money(data.paid)}{data.credited > 0 ? <> · Avoirs {money(data.credited)}</> : null} · <strong className={cn(data.balance > 0 && "text-foreground")}>Reste {money(data.balance)}</strong>
                    </span>
                  </div>
                  {data.payments.length === 0
                    ? <p className="text-sm text-muted-foreground">Aucun paiement reçu pour cette facture.</p>
                    : (
                      <ul className="divide-y rounded-lg border text-sm">
                        {data.payments.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                            <span className="w-28 tabular">{fmtDate(p.date)}</span>
                            <span className="min-w-24">{PAYMENT_METHODS.find((m) => m.value === p.method)?.label ?? p.method}</span>
                            <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.reference || "—"}{p.number ? ` · ${p.number}` : ""}</span>
                            {p.status === "PENDING" && <span className="rounded bg-warning/15 px-1.5 py-0.5 text-xs text-warning">À valider</span>}
                            <span className="ml-auto font-medium tabular">{money(p.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  <p className="text-xs text-muted-foreground">Les paiements s&apos;enregistrent avec le bouton « Encaisser » de la ligne ou depuis la fiche de la facture.</p>
                </section>

                <p className="flex gap-2 text-xs text-muted-foreground">
                  <Lock className="mt-0.5 size-3.5 shrink-0" />
                  <span>Le client, le numéro, la date d&apos;émission et les montants TVA et TTC sont ceux de la facture certifiée : ils ne se modifient pas.{data.lockedReason ? ` ${data.lockedReason}` : ""}</span>
                </p>

                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
                  <Button type="submit" disabled={pending || gap !== 0}>Enregistrer</Button>
                </div>
              </form>
            )}
          </DialogContent>
        </Dialog>
      )}
      <Button asChild variant="ghost" size="icon-sm" title="Ouvrir la facture">
        <Link href={`/app/sales/factures/${invoiceId}`} aria-label={`Ouvrir la facture ${number}`}><ExternalLink className="size-4" /></Link>
      </Button>
    </div>
  );
}
