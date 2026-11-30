"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineTenantAction } from "@/core/actions/define";
import { businessRule } from "@/core/errors";
import { IMPORT_MAX_MB } from "@/lib/upload-limits";
import { IMPORT_MAX_BYTES } from "@/modules/data/parse";
import { fneFeatureEnabled } from "@/modules/sales/fne/feature";
import { importFneReceived } from "./fne-received";

/**
 * Importe l'export « factures reçues » de l'espace FNE (FormData : file) : fournisseurs et factures fournisseur, sans écriture
 * comptable ni doublon (voir fne-received.ts). Réservé à qui peut créer des factures fournisseur ET des fournisseurs.
 */
export const importFneReceivedAction = defineTenantAction({
  input: z.instanceof(FormData),
  module: "purchases",
  permission: ["purchases.bill.create", "purchases.supplier.create"],
  handler: async ({ ctx, input }) => {
    if (!fneFeatureEnabled()) throw businessRule("La FNE n'est pas ouverte sur cette plateforme.");
    const file = input.get("file");
    if (!(file instanceof File) || file.size === 0) throw businessRule("Choisissez le fichier des factures reçues exporté depuis l'espace FNE.");
    if (file.size > IMPORT_MAX_BYTES) throw businessRule(`Le fichier dépasse ${IMPORT_MAX_MB} Mo : exportez une période plus courte.`);
    const res = await importFneReceived(ctx, { name: file.name }, Buffer.from(await file.arrayBuffer()));
    revalidatePath("/app/purchases", "layout");
    return res;
  },
});
