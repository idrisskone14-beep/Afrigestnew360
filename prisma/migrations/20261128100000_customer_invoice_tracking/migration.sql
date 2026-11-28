-- Suivi des factures clients par bon de commande du client : n° de BC client (et BC global) sur la commande,
-- n° de BC client, date de réception par le client et période facturée (AAAA-MM) sur la facture.
-- Migration additive : colonnes facultatives, rien n'est modifié dans l'existant.

-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "customerRef" TEXT,
ADD COLUMN     "customerGlobalRef" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "customerOrderRef" TEXT,
ADD COLUMN     "receivedDate" TIMESTAMP(3),
ADD COLUMN     "servicePeriod" TEXT;
