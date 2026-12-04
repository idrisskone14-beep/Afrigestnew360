-- Personnalisation : couleurs des documents et séparateur de numérotation
ALTER TABLE "Company" ADD COLUMN "documentAccentColor" TEXT;
ALTER TABLE "Company" ADD COLUMN "documentTextColor" TEXT;
ALTER TABLE "NumberingConfig" ADD COLUMN "separator" TEXT NOT NULL DEFAULT '-';
