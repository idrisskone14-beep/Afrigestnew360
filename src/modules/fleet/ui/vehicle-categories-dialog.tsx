"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, ListPlus, Plus, Shapes } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FormAlert } from "@/components/app/form-kit";
import type { ActionResult } from "@/core/errors";
import { addDefaultVehicleCategoriesAction, createVehicleCategoryAction, updateVehicleCategoryAction } from "../actions";

export interface VehicleCategoryRow { id: string; name: string; isActive: boolean; vehicles: number }

const errText = (e: { message: string; fieldErrors?: Record<string, string[]> }) => (e.fieldErrors ? Object.values(e.fieldErrors).flat()[0] ?? e.message : e.message);

/** Typologies de véhicules propres à l'entreprise (« Camion benne », « Camion 6×4 »…) : ajout, renommage, désactivation. */
export function VehicleCategoriesDialog({ categories }: { categories: VehicleCategoryRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});

  const run = (call: () => Promise<ActionResult<unknown>>, success: string | ((data: unknown) => string), after?: () => void) => start(async () => {
    setError(null);
    const res = await call();
    if (!res.ok) return setError(errText(res.error));
    toast.success(typeof success === "function" ? success(res.data) : success);
    after?.();
    router.refresh();
  });

  return (
    <Dialog onOpenChange={(o) => { if (o) { setError(null); setName(""); setNames({}); } }}>
      <DialogTrigger asChild><Button size="sm" variant="outline"><Shapes className="size-4" /> Typologies</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Typologies de véhicules</DialogTitle>
          <DialogDescription>Précisez le genre de chaque véhicule (camion benne, 6×4, citerne…) en plus de son type général. Une typologie désactivée n&apos;est plus proposée mais reste affichée sur les véhicules qui l&apos;ont.</DialogDescription>
        </DialogHeader>
        <FormAlert message={error} />
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!pending) run(() => createVehicleCategoryAction({ name }), "Typologie ajoutée", () => setName("")); }}>
          <Input aria-label="Nouvelle typologie" placeholder="Ex. : Camion benne 6×4" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" size="sm" disabled={pending}><Plus className="size-4" /> Ajouter</Button>
        </form>
        {categories.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune typologie pour l&apos;instant.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {categories.map((c) => {
              const value = names[c.id] ?? c.name;
              const renamed = value.trim() !== c.name;
              return (
                <li key={c.id} className="flex items-center gap-2 p-2">
                  <Input aria-label={`Nom de la typologie ${c.name}`} className="h-8" maxLength={60} value={value} onChange={(e) => setNames({ ...names, [c.id]: e.target.value })} />
                  {renamed && <Button size="icon" variant="ghost" aria-label="Enregistrer le nom" disabled={pending} onClick={() => run(() => updateVehicleCategoryAction({ id: c.id, name: value, isActive: c.isActive }), "Typologie renommée")}><Check className="size-4" /></Button>}
                  <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular">{c.vehicles} véhicule{c.vehicles > 1 ? "s" : ""}</span>
                  <Switch aria-label={c.isActive ? `Désactiver ${c.name}` : `Réactiver ${c.name}`} checked={c.isActive} disabled={pending} onCheckedChange={(on) => run(() => updateVehicleCategoryAction({ id: c.id, name: c.name, isActive: on }), on ? "Typologie réactivée" : "Typologie désactivée")} />
                </li>
              );
            })}
          </ul>
        )}
        <Button variant="ghost" size="sm" className="justify-self-start" disabled={pending} onClick={() => run(() => addDefaultVehicleCategoriesAction({}), (data) => { const n = (data as { added: number }).added; return n ? `${n} typologie${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""}` : "Les typologies courantes sont déjà dans la liste"; })}>
          <ListPlus className="size-4" /> Ajouter les typologies courantes (benne, 6×4, citerne…)
        </Button>
      </DialogContent>
    </Dialog>
  );
}
