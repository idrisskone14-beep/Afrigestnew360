-- Soldes d'ouverture (factures clients et fournisseurs reprises par import) : marqués « opening » pour que le rattrapage comptable
-- ne les comptabilise pas comme des ventes ou achats nouveaux, et qu'une facture client reprise ne puisse pas être certifiée FNE.
-- Les documents déjà repris sont retrouvés par leur trace d'audit (« invoice.import », « supplier_bill.import »). Données uniquement.

UPDATE "Invoice" AS i SET "importSource" = 'opening'
FROM "AuditLog" AS a
WHERE a."action" = 'invoice.import' AND a."resourceId" = i."id"::text AND a."companyId" = i."companyId" AND i."importSource" IS NULL;

UPDATE "SupplierBill" AS b SET "importSource" = 'opening'
FROM "AuditLog" AS a
WHERE a."action" = 'supplier_bill.import' AND a."resourceId" = b."id"::text AND a."companyId" = b."companyId" AND b."importSource" IS NULL;
