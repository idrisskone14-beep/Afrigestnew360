-- Suivi des factures fournisseur : date de réception de la facture et période facturée (mois, AAAA-MM).
-- Migration additive : colonnes facultatives, rien n'est modifié dans l'existant.

-- AlterTable
ALTER TABLE "SupplierBill" ADD COLUMN     "receivedDate" TIMESTAMP(3),
ADD COLUMN     "servicePeriod" TEXT;
