import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { fleetAttention } from "@/modules/fleet/costs";
import { complianceSchema, vehicleSchema } from "@/modules/fleet/schemas";
import * as fl from "@/modules/fleet/service";
import { ctxFor, makeCompany } from "../helpers";

const iso = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("carte de transporteur", () => {
  it("enregistrée avec son numéro et son échéance ; alerte avant expiration ; jamais exigée", async () => {
    const co = await makeCompany("CARTE", "enterprise");
    await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
    const ctx = await ctxFor(co.owner.id, co.company.id);
    const v = await fl.createVehicle(ctx, vehicleSchema.parse({ plate: "CI-3344-TR-01", type: "TRUCK", odometer: 1000 }));

    // sans carte : aucune alerte « non renseignée » pour elle
    expect((await fleetAttention(ctx.db, co.company.id)).some((a) => a.label.includes("Carte de transporteur"))).toBe(false);

    const card = await fl.addCompliance(ctx, complianceSchema.parse({ vehicleId: v.id, kind: "TRANSPORT_CARD", reference: "CT-2026-00457", provider: "Ministère des Transports", startDate: iso(-340), expiresAt: iso(20), cost: 50000 }));
    expect(card).toMatchObject({ kind: "TRANSPORT_CARD", reference: "CT-2026-00457" });
    expect(fl.complianceStatus(await fl.listCompliance(ctx, v.id), "TRANSPORT_CARD").state).toBe("EXPIRING");
    expect((await fleetAttention(ctx.db, co.company.id)).find((a) => a.label.startsWith("Carte de transporteur expire"))).toMatchObject({ vehicleId: v.id, severity: "warning" });
    expect((await ctx.db.auditLog.findFirstOrThrow({ where: { action: "fleet.compliance.create" } })).summary).toContain("la carte de transporteur n° CT-2026-00457");
  });
});
