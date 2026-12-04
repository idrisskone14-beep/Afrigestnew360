"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormAlert, runAction } from "@/components/app/form-kit";
import { ACCENT_PRESETS, DEFAULT_ACCENT, DEFAULT_INK, HEX_COLOR, documentTheme, themeProblems } from "@/core/pdf/theme";
import { updateDocumentThemeAction } from "@/modules/settings/config-actions";

/** Choix d'une couleur : nuancier du navigateur + saisie #RRGGBB. */
function ColorField({ id, label, hint, value, onChange, disabled }: { id: string; label: string; hint: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={`${label} (nuancier)`} value={HEX_COLOR.test(value) ? value : "#000000"} disabled={disabled} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer rounded-md border bg-background p-1 disabled:cursor-not-allowed" />
        <Input id={id} className="h-9 w-32 font-mono uppercase" maxLength={7} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value.trim().toUpperCase())} />
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

/** Aperçu fidèle à la mise en page des PDF : titre, intitulés, bandeau du tableau, récapitulatif. */
function Preview({ accent, ink, companyName }: { accent: string; ink: string; companyName: string }) {
  const t = documentTheme({ documentAccentColor: accent, documentTextColor: ink });
  const muted = "#4B6073";
  return (
    <div aria-label="Aperçu d'une facture" className="overflow-hidden rounded-lg border bg-white p-5 text-[11px] shadow-sm" style={{ color: t.ink }}>
      <div className="flex items-start justify-between gap-4">
        <div className="h-8 w-20 rounded bg-slate-100" aria-hidden="true" />
        <div className="text-right"><p className="text-2xl font-bold leading-none">Facture</p><p className="mt-1" style={{ color: muted }}>N° FAC-2026-00042</p></div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4">
        <div><p style={{ color: t.accent }}>Émetteur</p><p className="font-bold uppercase">{companyName}</p><p style={{ color: muted }}>Abidjan, Côte d&apos;Ivoire</p></div>
        <div><p style={{ color: t.accent }}>Client</p><p className="font-bold">SIBM</p><p style={{ color: muted }}>Yopougon, Abidjan</p></div>
      </div>
      <div className="mt-4 grid grid-cols-[1fr_auto_auto] rounded-sm px-2 py-1.5 font-bold" style={{ background: t.accent, color: t.onAccent }}><span>Désignation</span><span className="w-12 text-right">Qté</span><span className="w-20 text-right">Montant HT</span></div>
      {[["Transport porte-char Abidjan → San-Pédro", "1", "850 000"], ["Manutention", "2", "60 000"]].map(([a, b, c]) => (
        <div key={a} className="grid grid-cols-[1fr_auto_auto] border-b border-[#DCE6EC] px-2 py-1.5"><span>{a}</span><span className="w-12 text-right">{b}</span><span className="w-20 text-right">{c}</span></div>
      ))}
      <div className="ml-auto mt-3 w-48">
        <div className="rounded-sm px-2 py-1.5 font-bold" style={{ background: t.accent, color: t.onAccent }}>Récapitulatif</div>
        <div className="flex justify-between px-2 py-1"><span>Total HT</span><span>970 000</span></div>
        <div className="flex justify-between px-2 py-1"><span>TVA 18 %</span><span>174 600</span></div>
        <div className="flex justify-between px-2 py-1 font-bold"><span>Total TTC</span><span>1 144 600 F CFA</span></div>
      </div>
    </div>
  );
}

export function DocumentColorsCard({ accent: savedAccent, ink: savedInk, canEdit, companyName }: { accent: string | null; ink: string | null; canEdit: boolean; companyName: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [accent, setAccent] = useState(savedAccent ?? DEFAULT_ACCENT);
  const [ink, setInk] = useState(savedInk ?? DEFAULT_INK);
  const problems = themeProblems(accent, ink);
  const dirty = accent !== (savedAccent ?? DEFAULT_ACCENT) || ink !== (savedInk ?? DEFAULT_INK);
  const isDefault = accent === DEFAULT_ACCENT && ink === DEFAULT_INK;

  const save = () => start(async () => {
    const res = await runAction(updateDocumentThemeAction({ accentColor: accent === DEFAULT_ACCENT ? "" : accent, textColor: ink === DEFAULT_INK ? "" : ink }), { success: "Couleurs des documents enregistrées" });
    if (res.ok) router.refresh();
  });

  return (
    <Card id="couleurs" className="max-w-4xl">
      <CardHeader>
        <CardTitle className="text-base">Couleurs des documents</CardTitle>
        <CardDescription>Appliquées à vos factures, devis, proformas, bons de commande et de livraison, avoirs, reçus, documents d&apos;achat, bulletins de paie et fiches RH.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-5">
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">Teintes proposées</span>
            <div className="flex flex-wrap gap-2">
              {ACCENT_PRESETS.map((p) => (
                <button key={p.value} type="button" title={p.label} aria-label={p.label} aria-pressed={accent === p.value} disabled={!canEdit} onClick={() => setAccent(p.value)}
                  className="grid size-8 place-items-center rounded-full border-2 border-transparent ring-offset-2 ring-offset-background transition aria-pressed:ring-2 aria-pressed:ring-foreground disabled:cursor-not-allowed" style={{ background: p.value }}>
                  {accent === p.value && <Check className="size-4 text-white" aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
          <ColorField id="doc-accent" label="Couleur principale" hint="Bandeaux des tableaux, encadré récapitulatif, intitulés." value={accent} onChange={setAccent} disabled={!canEdit} />
          <ColorField id="doc-ink" label="Couleur du texte" hint="Titre du document et texte principal." value={ink} onChange={setInk} disabled={!canEdit} />
          {problems.length > 0 && <FormAlert message={problems.join(" ")} />}
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending || !dirty || problems.length > 0} onClick={save}>Enregistrer les couleurs</Button>
              {!isDefault && <Button variant="ghost" disabled={pending} onClick={() => { setAccent(DEFAULT_ACCENT); setInk(DEFAULT_INK); }}><RotateCcw className="size-4" /> Couleurs par défaut</Button>}
            </div>
          )}
        </div>
        <Preview accent={HEX_COLOR.test(accent) ? accent : DEFAULT_ACCENT} ink={HEX_COLOR.test(ink) ? ink : DEFAULT_INK} companyName={companyName} />
      </CardContent>
    </Card>
  );
}
