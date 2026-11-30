"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { FormAlert } from "@/components/app/form-kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { IMPORT_MAX_MB } from "@/lib/upload-limits";
import { importFneReceivedAction } from "../fne-received-actions";
import type { FneReceivedImportResult } from "../fne-received";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

/** Import de l'export « factures reçues » de l'espace FNE. Ré-importable : seuls les documents nouveaux sont créés. */
export function FneReceivedImportCard() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FneReceivedImportResult | null>(null);
  const [pending, start] = useTransition();

  const submit = () => start(async () => {
    setError(null); setResult(null);
    if (!file) return setError("Choisissez le fichier Excel des factures reçues, exporté depuis l'espace FNE.");
    const fd = new FormData();
    fd.set("file", file);
    const res = await importFneReceivedAction(fd);
    if (!res.ok) return setError(res.error.message);
    setResult(res.data);
    setFile(null);
    if (input.current) input.current.value = "";
    toast.success(res.data.billsCreated > 0 ? `${plural(res.data.billsCreated, "facture fournisseur créée", "factures fournisseur créées")}` : "Rien de nouveau : tout était déjà dans vos achats");
    router.refresh();
  });

  const r = result;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><FileSpreadsheet className="size-5 text-brand" aria-hidden="true" /> Importer les factures reçues</CardTitle>
        <CardDescription>
          Dans votre espace FNE, exportez la liste des factures <strong>reçues</strong> de vos fournisseurs (fichier Excel avec les colonnes « Entreprise » et « NCC de l&apos;entreprise »), puis chargez-la ici. Vous pouvez recommencer avec un export plus récent : une facture déjà présente (même numéro FNE) n&apos;est jamais créée deux fois.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <FormAlert message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <Input ref={input} type="file" accept=".xlsx" className="max-w-sm" aria-label="Export des factures FNE reçues" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(null); }} />
          <Button onClick={submit} disabled={pending || !file}><Upload className="size-4" aria-hidden="true" /> {pending ? "Import en cours…" : "Importer"}</Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Fichier .xlsx, {IMPORT_MAX_MB} Mo au plus. Les fournisseurs manquants sont créés (rapprochés par NCC, puis par nom). Les factures payées en espèces sont marquées payées ; les autres sont à payer.
          Aucune écriture comptable ni mouvement de trésorerie n&apos;est créé : ces achats sont supposés déjà tenus dans votre comptabilité.
        </p>
        {r && (
          <div role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
            <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-4 text-success" aria-hidden="true" /> {plural(r.total, "ligne lue", "lignes lues")}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li><span className="text-foreground">{plural(r.billsCreated, "facture fournisseur créée", "factures fournisseur créées")}</span>{r.billsCreated > 0 && <> (dont {plural(r.paidCash, "payée en espèces", "payées en espèces")})</>}</li>
              <li>{plural(r.suppliersCreated, "fournisseur créé", "fournisseurs créés")}, {plural(r.suppliersMatched, "fournisseur existant retrouvé", "fournisseurs existants retrouvés")}</li>
              {r.cancelledByRefund > 0 && <li>{plural(r.cancelledByRefund, "facture annulée par un avoir", "factures annulées par un avoir")}</li>}
              {r.alreadyKnown > 0 && <li>{plural(r.alreadyKnown, "document déjà présent ignoré", "documents déjà présents ignorés")}</li>}
              {r.proformas > 0 && <li>{plural(r.proformas, "proforma ignorée", "proformas ignorées")} (ce ne sont pas des achats)</li>}
              {r.duplicatesInFile > 0 && <li>{plural(r.duplicatesInFile, "doublon dans le fichier ignoré", "doublons dans le fichier ignorés")}</li>}
              {r.skipped > 0 && <li>{plural(r.skipped, "ligne ignorée (type de document non pris en charge)", "lignes ignorées (type de document non pris en charge)")}</li>}
              {r.amountsToCheck > 0 && <li className="text-warning">{plural(r.amountsToCheck, "facture dont les totaux ne concordent pas : à vérifier dans l'espace FNE", "factures dont les totaux ne concordent pas : à vérifier dans l'espace FNE")}</li>}
              {r.refundsToReview.length > 0 && <li className="text-warning">{plural(r.refundsToReview.length, "avoir à traiter à la main", "avoirs à traiter à la main")} : {r.refundsToReview.slice(0, 5).map((x) => `${x.reference} (${x.reason})`).join(" ; ")}{r.refundsToReview.length > 5 ? "…" : ""}</li>}
              {r.invalidCount > 0 && <li className="text-destructive">{plural(r.invalidCount, "ligne illisible", "lignes illisibles")} : {r.invalid.map((i) => `ligne ${i.line} (${i.reason})`).join(", ")}{r.invalidCount > r.invalid.length ? "…" : ""}</li>}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
