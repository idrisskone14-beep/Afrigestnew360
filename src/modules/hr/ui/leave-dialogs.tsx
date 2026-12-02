"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CalendarPlus, Pencil, Plus, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Field, FormAlert } from "@/components/app/form-kit";
import { todayInput } from "@/lib/format";
import { createLeaveTypeAction, requestLeaveAction, setLeaveCountingAction, updateLeaveTypeAction } from "../actions";

const errText = (e: { message: string; fieldErrors?: Record<string, string[]> }) => (e.fieldErrors ? Object.values(e.fieldErrors).flat()[0] ?? e.message : e.message);

/** Aperçu de la durée (le serveur recalcule) : jours calendaires, ou jours ouvrés lun-ven selon le décompte de l'entreprise. */
function previewDays(start: string, end: string, calendarDays: boolean) {
  if (!start || !end || end < start) return 0;
  let n = 0;
  for (let t = Date.parse(start); t <= Date.parse(end); t += 86_400_000) { const w = new Date(t).getUTCDay(); if (calendarDays || (w !== 0 && w !== 6)) n++; }
  return n;
}

export function LeaveRequestDialog({ employees, types, defaultEmployeeId, calendarDays = false }: { employees: { id: string; name: string }[]; types: { id: string; name: string }[]; defaultEmployeeId?: string; calendarDays?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const init = { employeeId: defaultEmployeeId ?? employees[0]?.id ?? "", typeId: types[0]?.id ?? "", startDate: todayInput(), endDate: todayInput(), reason: "" };
  const [f, setF] = useState(init);
  const days = previewDays(f.startDate, f.endDate, calendarDays);
  const unit = calendarDays ? "calendaire" : "ouvré";
  const submit = () => start(async () => {
    setError(null);
    const res = await requestLeaveAction(f);
    if (!res.ok) return setError(errText(res.error));
    toast.success(res.data.autoApproved ? "Congé enregistré (accepté d'office : aucun autre approbateur)" : "Demande envoyée pour validation");
    setOpen(false); router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setError(null); setF(init); } }}>
      <DialogTrigger asChild><Button><CalendarPlus className="size-4" /> Demander un congé</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Demande de congé</DialogTitle><DialogDescription>{calendarDays ? "Les jours calendaires (tous les jours de la période, week-ends compris)" : "Les jours ouvrés (lundi-vendredi)"} sont comptés automatiquement ; la demande est validée par un approbateur.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><FormAlert message={error} /></div>
          {employees.length > 1 && (
            <Field label="Salarié" className="sm:col-span-2"><Select value={f.employeeId} onValueChange={(v) => setF({ ...f, employeeId: v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent></Select></Field>
          )}
          <Field label="Type de congé" className="sm:col-span-2"><Select value={f.typeId} onValueChange={(v) => setF({ ...f, typeId: v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Du" htmlFor="lv-start"><Input id="lv-start" type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value, endDate: e.target.value > f.endDate ? e.target.value : f.endDate })} /></Field>
          <Field label="Au (inclus)" htmlFor="lv-end"><Input id="lv-end" type="date" value={f.endDate} min={f.startDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
          <p className="text-sm text-muted-foreground sm:col-span-2" aria-live="polite">{days > 0 ? `${days} jour${days > 1 ? "s" : ""} ${unit}${days > 1 ? "s" : ""}` : `Aucun jour ${unit} sur cette période`}</p>
          <Field label="Motif" htmlFor="lv-reason" className="sm:col-span-2"><Textarea id="lv-reason" rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <Button className="sm:col-span-2" disabled={pending || days === 0 || !f.employeeId || !f.typeId} onClick={submit}>Envoyer la demande</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface LeaveTypeRow { id: string; name: string; annualDays: number; paid: boolean; isActive: boolean; accrual: "UPFRONT" | "MONTHLY"; carryOverMax: number; carryOverExpiryMonth: number | null }

interface TypeForm { annualDays: string; paid: boolean; isActive: boolean; accrual: "UPFRONT" | "MONTHLY"; carryOverMax: string; carryOverExpiryMonth: string }
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const toForm = (t: LeaveTypeRow): TypeForm => ({ annualDays: String(t.annualDays), paid: t.paid, isActive: t.isActive, accrual: t.accrual, carryOverMax: String(t.carryOverMax), carryOverExpiryMonth: t.carryOverExpiryMonth ? String(t.carryOverExpiryMonth) : "" });
const payload = (v: TypeForm) => ({ annualDays: Number(v.annualDays || 0), paid: v.paid, accrual: v.accrual, carryOverMax: Number(v.carryOverMax || 0), carryOverExpiryMonth: v.carryOverExpiryMonth ? Number(v.carryOverExpiryMonth) : null });

/** Réglages d'un type de congé : droit annuel, acquisition (à l'avance / progressive), report et échéance du report. */
function TypeFields({ v, onChange, id }: { v: TypeForm; onChange: (v: TypeForm) => void; id: string }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[6rem_1fr_6rem_9rem]">
      <label className="grid gap-1 text-xs text-muted-foreground">Jours / an<Input type="number" min={0} className="h-8" value={v.annualDays} onChange={(e) => onChange({ ...v, annualDays: e.target.value })} aria-label={`Jours par an ${id}`} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Acquisition
        <Select value={v.accrual} onValueChange={(x) => onChange({ ...v, accrual: x as TypeForm["accrual"] })}>
          <SelectTrigger className="h-8 w-full" aria-label={`Acquisition ${id}`}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="UPFRONT">À l'avance (dès le 1er janvier)</SelectItem><SelectItem value="MONTHLY">Progressive (jour après jour)</SelectItem></SelectContent>
        </Select>
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">Report max (j)<Input type="number" min={0} className="h-8" value={v.carryOverMax} onChange={(e) => onChange({ ...v, carryOverMax: e.target.value })} aria-label={`Report maximum ${id}`} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Report valable jusqu'à
        <Select value={v.carryOverExpiryMonth || "none"} disabled={Number(v.carryOverMax || 0) <= 0} onValueChange={(x) => onChange({ ...v, carryOverExpiryMonth: x === "none" ? "" : x })}>
          <SelectTrigger className="h-8 w-full" aria-label={`Échéance du report ${id}`}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="none">Sans limite</SelectItem>{MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>fin {m}</SelectItem>)}</SelectContent>
        </Select>
      </label>
    </div>
  );
}

export function LeaveTypesDialog({ types, calendarDays = false }: { types: LeaveTypeRow[]; calendarDays?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const blank: TypeForm = { annualDays: "0", paid: true, isActive: true, accrual: "UPFRONT", carryOverMax: "0", carryOverExpiryMonth: "" };
  const [name, setName] = useState("");
  const [n, setN] = useState<TypeForm>(blank);
  const [edit, setEdit] = useState<Record<string, TypeForm>>(() => Object.fromEntries(types.map((t) => [t.id, toForm(t)])));
  const save = (t: LeaveTypeRow) => start(async () => {
    setError(null);
    const v = edit[t.id]!;
    const res = await updateLeaveTypeAction({ id: t.id, name: t.name, isActive: v.isActive, ...payload(v) });
    if (!res.ok) return setError(errText(res.error));
    toast.success("Type de congé mis à jour"); router.refresh();
  });
  const [mode, setMode] = useState(calendarDays ? "calendar" : "working");
  const saveMode = () => start(async () => {
    setError(null);
    const res = await setLeaveCountingAction({ calendarDays: mode === "calendar" });
    if (!res.ok) return setError(errText(res.error));
    toast.success(mode === "calendar" ? "Congés comptés en jours calendaires" : "Congés comptés en jours travaillés"); router.refresh();
  });
  const add = () => start(async () => {
    setError(null);
    const res = await createLeaveTypeAction({ name, ...payload(n) });
    if (!res.ok) return setError(errText(res.error));
    toast.success("Type ajouté"); setName(""); setN(blank); router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setError(null); }}>
      <DialogTrigger asChild><Button variant="outline"><Settings2 className="size-4" /> Types de congé</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Types de congé</DialogTitle>
          <DialogDescription>Droit annuel en jours {calendarDays ? "calendaires" : "travaillés (hors jours fériés de l'entreprise)"} (0 = non plafonné). L'acquisition progressive ne permet de poser que les jours déjà constitués ; le report ajoute à l'année suivante les jours non pris, dans la limite indiquée. Valeurs de départ indicatives : adaptez-les au droit du travail et à votre convention.</DialogDescription>
        </DialogHeader>
        <FormAlert message={error} />
        <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 p-3">
          <label className="grid min-w-64 flex-1 gap-1 text-sm font-medium">Décompte des congés
            <Select value={mode} onValueChange={setMode}>
              <SelectTrigger className="w-full" aria-label="Décompte des congés"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="calendar">Jours calendaires (tous les jours, week-ends et fériés compris)</SelectItem>
                <SelectItem value="working">Jours travaillés (week-ends et jours fériés exclus)</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs font-normal text-muted-foreground">S&apos;applique à toute l&apos;entreprise : nouvelles demandes, import des congés passés et rapport mensuel. Les congés déjà enregistrés gardent leur nombre de jours.</span>
          </label>
          <Button variant="outline" disabled={pending || mode === (calendarDays ? "calendar" : "working")} onClick={saveMode}>Enregistrer</Button>
        </div>
        <ul className="divide-y rounded-lg border">
          {types.map((t) => {
            const v = edit[t.id]!;
            return (
              <li key={t.id} className="space-y-2 px-3 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1 text-sm font-medium">{t.name}</span>
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Switch checked={v.paid} onCheckedChange={(c) => setEdit({ ...edit, [t.id]: { ...v, paid: c } })} aria-label={`${t.name} payé`} />Payé</label>
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Switch checked={v.isActive} onCheckedChange={(c) => setEdit({ ...edit, [t.id]: { ...v, isActive: c } })} aria-label={`${t.name} actif`} />Actif</label>
                  <Button size="icon" variant="ghost" disabled={pending} aria-label={`Enregistrer ${t.name}`} onClick={() => save(t)}><Pencil className="size-4" /></Button>
                </div>
                <TypeFields v={v} id={t.name} onChange={(x) => setEdit({ ...edit, [t.id]: x })} />
              </li>
            );
          })}
        </ul>
        <div className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nouveau type" htmlFor="lt-name" className="min-w-40 flex-1"><Input id="lt-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <label className="flex items-center gap-1.5 pb-2 text-sm"><Switch checked={n.paid} onCheckedChange={(c) => setN({ ...n, paid: c })} aria-label="Payé" />Payé</label>
            <Button disabled={pending || name.trim().length < 2} onClick={add}><Plus className="size-4" /> Ajouter</Button>
          </div>
          <TypeFields v={n} id="nouveau" onChange={setN} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
