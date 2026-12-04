"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runAction } from "@/components/app/form-kit";
import { updateNumberingAction } from "@/modules/settings/config-actions";

interface Row { key: string; label: string; prefix: string; padding: number; withYear: boolean; resetYearly: boolean; separator: string; last: number; next: string }
type Draft = Partial<Row> & { nextNumber?: string };

// le composant Select ne gère pas la valeur vide : « aucun séparateur » a sa propre clé
const NO_SEP = "none";
const SEPARATORS = [{ value: "-", label: "Tiret  -" }, { value: "/", label: "Barre  /" }, { value: ".", label: "Point  ." }, { value: NO_SEP, label: "Aucun" }];

function preview(r: Pick<Row, "prefix" | "padding" | "withYear" | "separator">, seq: number) {
  return [r.prefix, ...(r.withYear ? [new Date().getFullYear()] : []), String(seq).padStart(r.padding, "0")].join(r.separator);
}

export function NumberingPanel({ rows, canManage }: { rows: Row[]; canManage: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const get = (r: Row) => ({ ...r, ...drafts[r.key] });
  const patch = (k: string, p: Draft) => setDrafts((d) => ({ ...d, [k]: { ...d[k], ...p } }));

  return (
    <Card id="numerotation" className="max-w-5xl p-0">
      <CardHeader>
        <CardTitle className="text-base">Numérotation des documents</CardTitle>
        <CardDescription>
          Préfixe, nombre de chiffres, année, séparateur et prochain numéro de chaque type de document (factures, matricules des salariés, devis…).
          Pour reprendre la suite d&apos;une numérotation existante, indiquez le prochain numéro : il ne peut pas être inférieur au dernier émis.
          Modifier le format n&apos;altère pas les numéros déjà attribués.
        </CardDescription>
      </CardHeader>
      <div className="divide-y border-t">
        {rows.map((r0) => {
          const r = get(r0);
          const nextSeq = r.nextNumber && Number(r.nextNumber) > 0 ? Number(r.nextNumber) : r.last + 1;
          return (
            <div key={r.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="w-48"><p className="text-sm font-medium">{r.label}</p><p className="text-xs text-muted-foreground">Dernier n° émis : {r.last}</p></div>
              <Input className="h-9 w-24" value={r.prefix} disabled={!canManage} aria-label={`Préfixe ${r.label}`} title="Préfixe" onChange={(e) => patch(r.key, { prefix: e.target.value.toUpperCase() })} />
              <Select value={r.separator === "" ? NO_SEP : r.separator} disabled={!canManage} onValueChange={(v) => patch(r.key, { separator: v === NO_SEP ? "" : v })}>
                <SelectTrigger className="h-9 w-28" aria-label={`Séparateur ${r.label}`}><SelectValue /></SelectTrigger>
                <SelectContent>{SEPARATORS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
              </Select>
              <Input type="number" min={1} max={10} className="h-9 w-20" value={r.padding} disabled={!canManage} aria-label={`Chiffres ${r.label}`} title="Nombre de chiffres" onChange={(e) => patch(r.key, { padding: Number(e.target.value) })} />
              <label className="flex items-center gap-1.5 text-sm"><Checkbox checked={r.withYear} disabled={!canManage} onCheckedChange={(v) => patch(r.key, { withYear: v === true })} /> Année</label>
              <label className="flex items-center gap-1.5 text-sm"><Checkbox checked={r.resetYearly} disabled={!canManage} onCheckedChange={(v) => patch(r.key, { resetYearly: v === true })} /> Remise à zéro annuelle</label>
              <Input type="number" min={r0.last + 1} className="h-9 w-36" placeholder={`Prochain n° ${r0.last + 1}`} value={r.nextNumber ?? ""} disabled={!canManage} aria-label={`Prochain numéro ${r.label}`} title="Prochain numéro" onChange={(e) => patch(r.key, { nextNumber: e.target.value })} />
              <code className="ml-auto rounded bg-muted px-2 py-1 text-xs">{drafts[r.key] ? preview(r, nextSeq) : r.next}</code>
              {canManage && drafts[r.key] && (
                <Button size="sm" disabled={pending} onClick={() => start(async () => {
                  const x = await runAction(updateNumberingAction({ key: r.key, prefix: r.prefix, padding: r.padding, withYear: r.withYear, resetYearly: r.resetYearly, separator: r.separator as "-", nextNumber: r.nextNumber ? Number(r.nextNumber) : "" }), { success: "Numérotation mise à jour" });
                  if (x.ok) { setDrafts((d) => { const n = { ...d }; delete n[r.key]; return n; }); router.refresh(); }
                })}>Enregistrer</Button>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
