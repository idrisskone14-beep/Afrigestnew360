-- Suivi des factures : n° de BC global sur la facture et quantité commandée sur les lignes
-- (factures reprises du registre FNE ou saisies sans commande).
ALTER TABLE "Invoice" ADD COLUMN "customerGlobalRef" TEXT;
ALTER TABLE "InvoiceLine" ADD COLUMN "orderedQty" DECIMAL(18,3);
