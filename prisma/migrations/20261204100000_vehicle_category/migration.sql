-- Typologies de véhicules (Camion benne, Camion 6×4, Tracteur routier…) définies par chaque entreprise, rattachées aux véhicules.
-- Migration additive : nouvelle table isolée par entreprise (RLS) et colonne facultative sur les véhicules.

-- CreateTable
CREATE TABLE "VehicleCategory" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VehicleCategory_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Vehicle" ADD COLUMN     "categoryId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "VehicleCategory_companyId_name_key" ON "VehicleCategory"("companyId", "name");

-- CreateIndex
CREATE INDEX "Vehicle_companyId_categoryId_idx" ON "Vehicle"("companyId", "categoryId");

-- AddForeignKey
ALTER TABLE "VehicleCategory" ADD CONSTRAINT "VehicleCategory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "VehicleCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Isolation par entreprise (RLS)
SELECT afg_enable_rls('"VehicleCategory"');
