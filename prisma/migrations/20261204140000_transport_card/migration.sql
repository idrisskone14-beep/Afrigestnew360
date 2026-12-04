-- Carte de transporteur : nouveau type de document réglementaire des véhicules
ALTER TYPE "ComplianceKind" ADD VALUE IF NOT EXISTS 'TRANSPORT_CARD' BEFORE 'OTHER';
