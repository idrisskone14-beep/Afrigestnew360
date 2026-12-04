-- Attelage tracteur + remorque (porte-char, plateau…) et remorque des missions

CREATE TABLE "VehicleCoupling" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "tractorId" UUID NOT NULL,
    "trailerId" UUID NOT NULL,
    "categoryId" UUID,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VehicleCoupling_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VehicleCoupling_companyId_tractorId_startDate_idx" ON "VehicleCoupling"("companyId", "tractorId", "startDate");
CREATE INDEX "VehicleCoupling_companyId_trailerId_startDate_idx" ON "VehicleCoupling"("companyId", "trailerId", "startDate");
CREATE INDEX "VehicleCoupling_companyId_categoryId_idx" ON "VehicleCoupling"("companyId", "categoryId");

ALTER TABLE "VehicleCoupling" ADD CONSTRAINT "VehicleCoupling_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VehicleCoupling" ADD CONSTRAINT "VehicleCoupling_tractorId_fkey" FOREIGN KEY ("tractorId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VehicleCoupling" ADD CONSTRAINT "VehicleCoupling_trailerId_fkey" FOREIGN KEY ("trailerId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VehicleCoupling" ADD CONSTRAINT "VehicleCoupling_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "VehicleCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Trip" ADD COLUMN "trailerId" UUID;
CREATE INDEX "Trip_companyId_trailerId_idx" ON "Trip"("companyId", "trailerId");
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_trailerId_fkey" FOREIGN KEY ("trailerId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT afg_enable_rls('"VehicleCoupling"');
