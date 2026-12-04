import type { Metadata } from "next";
import { requirePagePermission } from "@/core/tenant/guards";
import { listNumbering } from "@/modules/settings/config";
import { DocumentColorsCard } from "./document-colors-card";
import { NumberingPanel } from "./numbering-panel";

export const metadata: Metadata = { title: "Paramètres — Personnalisation" };

/** Personnalisation des documents : couleurs (factures, devis, bulletins…) et numérotation (factures, matricules…). */
export default async function PersonalizationPage() {
  const ctx = await requirePagePermission("settings.company.read");
  const c = await ctx.db.company.findFirstOrThrow({ where: { id: ctx.company.id }, select: { documentAccentColor: true, documentTextColor: true, tradeName: true, legalName: true } });
  return (
    <div className="space-y-6">
      <DocumentColorsCard accent={c.documentAccentColor} ink={c.documentTextColor} canEdit={ctx.can("settings.company.update")} companyName={c.tradeName ?? c.legalName} />
      <NumberingPanel canManage={ctx.can("settings.numbering.manage")} rows={await listNumbering(ctx)} />
    </div>
  );
}
