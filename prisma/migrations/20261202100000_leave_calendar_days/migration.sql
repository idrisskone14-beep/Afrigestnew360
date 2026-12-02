-- Décompte des congés au choix de l'entreprise : jours travaillés (par défaut, comportement actuel) ou jours calendaires.
-- Migration additive : colonne à valeur par défaut, rien ne change pour les entreprises existantes tant qu'elles ne la modifient pas.

-- AlterTable
ALTER TABLE "HrSettings" ADD COLUMN     "leaveCalendarDays" BOOLEAN NOT NULL DEFAULT false;
