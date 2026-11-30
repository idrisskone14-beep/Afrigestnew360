-- Règlement groupé : un même versement réparti sur plusieurs factures (chaque part reste un paiement ; batchId les relie).
-- Migration additive : colonne facultative et index, rien n'est modifié dans l'existant.

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "batchId" UUID;

-- CreateIndex
CREATE INDEX "Payment_companyId_batchId_idx" ON "Payment"("companyId", "batchId");
