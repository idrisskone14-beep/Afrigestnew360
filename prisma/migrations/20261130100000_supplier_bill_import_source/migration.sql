-- Factures FNE reçues : provenance d'une facture fournisseur reprise d'un export (jamais comptabilisée par le rattrapage).
-- Migration additive : colonne facultative, rien n'est modifié dans l'existant.

-- AlterTable
ALTER TABLE "SupplierBill" ADD COLUMN     "importSource" TEXT;
