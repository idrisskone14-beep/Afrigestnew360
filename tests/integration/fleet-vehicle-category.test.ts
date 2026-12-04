import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { EXPORTERS } from "@/modules/data/exports";
import { DEFAULT_VEHICLE_CATEGORIES, updateVehicleCategorySchema, updateVehicleSchema, vehicleCategorySchema, vehicleSchema } from "@/modules/fleet/schemas";
import * as fl from "@/modules/fleet/service";
import { addMember, ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("TYPO", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  return { ...co, ctx };
}
const plate = () => `CI-${Math.floor(1000 + Math.random() * 8999)}-AB`;

describe("typologies de véhicules (camion benne, 6×4…)", () => {
  it("liste propre à l'entreprise : typologies courantes, ajout, doublons refusés, renommage, désactivation", async () => {
    const s = await setup();
    expect(await fl.listVehicleCategories(s.ctx)).toHaveLength(0);

    expect(await fl.addDefaultVehicleCategories(s.ctx)).toBe(DEFAULT_VEHICLE_CATEGORIES.length);
    expect(await fl.addDefaultVehicleCategories(s.ctx)).toBe(0); // rejouable sans doublon
    const names = (await fl.listVehicleCategories(s.ctx)).map((c) => c.name);
    expect(names).toContain("Camion benne");
    expect(names).toContain("Camion 6×4");

    const special = await fl.createVehicleCategory(s.ctx, vehicleCategorySchema.parse({ name: "  Camion benne 6×4  " }));
    expect(special.name).toBe("Camion benne 6×4");
    await expect(fl.createVehicleCategory(s.ctx, vehicleCategorySchema.parse({ name: "camion BENNE" }))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(fl.updateVehicleCategory(s.ctx, updateVehicleCategorySchema.parse({ id: special.id, name: "Camion Benne", isActive: true }))).rejects.toMatchObject({ code: "CONFLICT" });

    await fl.updateVehicleCategory(s.ctx, updateVehicleCategorySchema.parse({ id: special.id, name: "Benne 6×4 (carrière)", isActive: false }));
    expect((await fl.listVehicleCategories(s.ctx)).map((c) => c.name)).not.toContain("Benne 6×4 (carrière)");
    expect((await fl.listVehicleCategories(s.ctx, { includeInactive: true })).find((c) => c.id === special.id)).toMatchObject({ name: "Benne 6×4 (carrière)", isActive: false });
    expect(await s.ctx.db.auditLog.count({ where: { action: { startsWith: "fleet.vehicle_category." } } })).toBe(3);
  });

  it("véhicule : typologie enregistrée, affichée, filtrée, exportée ; désactivée = conservée mais plus proposée", async () => {
    const s = await setup();
    await fl.addDefaultVehicleCategories(s.ctx);
    const cats = await fl.listVehicleCategories(s.ctx);
    const benne = cats.find((c) => c.name === "Camion benne")!, sixFour = cats.find((c) => c.name === "Camion 6×4")!;

    const v1 = await fl.createVehicle(s.ctx, vehicleSchema.parse({ plate: plate(), type: "TRUCK", categoryId: benne.id, odometer: 1000 }));
    const v2 = await fl.createVehicle(s.ctx, vehicleSchema.parse({ plate: plate(), type: "TRUCK", categoryId: sixFour.id, odometer: 500 }));
    const v3 = await fl.createVehicle(s.ctx, vehicleSchema.parse({ plate: plate(), type: "VAN", categoryId: "", odometer: 0 }));
    expect((await fl.getVehicle(s.ctx, v1.id)).category).toMatchObject({ name: "Camion benne" });
    expect((await fl.getVehicle(s.ctx, v3.id)).category).toBeNull();

    const listed = await fl.listVehicles(s.ctx, { categoryId: benne.id, skip: 0, take: 50 });
    expect(listed.rows.map((r) => [r.id, r.category?.name])).toEqual([[v1.id, "Camion benne"]]);
    expect((await fl.listVehicles(s.ctx, { skip: 0, take: 50 })).total).toBe(3);
    expect((await fl.listVehicleCategories(s.ctx)).find((c) => c.id === benne.id)!._count.vehicles).toBe(1);

    const exported = await EXPORTERS.vehicules!.build(s.ctx, {} as never);
    expect(exported.columns.map((c) => c.label)).toContain("Typologie");
    expect(exported.rows.find((r) => r.plate === v2.plate)).toMatchObject({ category: "Camion 6×4" });

    // typologie désactivée : le véhicule qui la porte la garde (même en le modifiant), un autre ne peut plus la prendre
    await fl.updateVehicleCategory(s.ctx, updateVehicleCategorySchema.parse({ id: benne.id, name: benne.name, isActive: false }));
    const edit = (v: typeof v1, categoryId: string) => fl.updateVehicle(s.ctx, updateVehicleSchema.parse({ id: v.id, plate: v.plate, type: v.type, fuelType: v.fuelType, odometer: v.odometer, status: v.status, categoryId }));
    await edit(v1, benne.id);
    expect((await fl.getVehicle(s.ctx, v1.id)).category).toMatchObject({ name: "Camion benne", isActive: false });
    await expect(edit(v2, benne.id)).rejects.toMatchObject({ message: expect.stringContaining("désactivée") });
    await expect(fl.createVehicle(s.ctx, vehicleSchema.parse({ plate: plate(), type: "TRUCK", categoryId: benne.id, odometer: 0 }))).rejects.toMatchObject({ message: expect.stringContaining("désactivée") });

    // typologie retirée du véhicule
    await edit(v2, "");
    expect((await fl.getVehicle(s.ctx, v2.id)).categoryId).toBeNull();
  });

  it("cloisonnement entre entreprises et droits", async () => {
    const A = await setup(), B = await setup();
    const a = await fl.createVehicleCategory(A.ctx, vehicleCategorySchema.parse({ name: "Porte-engins" }));
    expect(await fl.listVehicleCategories(B.ctx)).toHaveLength(0);
    await fl.createVehicleCategory(B.ctx, vehicleCategorySchema.parse({ name: "Porte-engins" })); // même nom permis ailleurs
    await expect(fl.createVehicle(B.ctx, vehicleSchema.parse({ plate: plate(), type: "TRUCK", categoryId: a.id, odometer: 0 }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(fl.updateVehicleCategory(B.ctx, updateVehicleCategorySchema.parse({ id: a.id, name: "Piratée", isActive: true }))).rejects.toMatchObject({ code: "NOT_FOUND" });

    const viewer = await addMember(A.company.id, "employee");
    const vctx = await ctxFor(viewer.user.id, A.company.id);
    expect(vctx.can("fleet.vehicle.manage")).toBe(false);
  });
});
