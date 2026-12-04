import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { fleetOptions } from "@/modules/fleet/lists";
import * as ops from "@/modules/fleet/operations";
import { complianceSchema, couplingSchema, driverSchema, tripSchema, vehicleCategorySchema, vehicleSchema } from "@/modules/fleet/schemas";
import * as fl from "@/modules/fleet/service";
import { ctxFor, makeCompany } from "../helpers";

const iso = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const at = (n: number, hhmm = "08:00") => `${iso(n)}T${hhmm}`;

async function setup() {
  const co = await makeCompany("ATTELAGE", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  const porteChar = await fl.createVehicleCategory(ctx, vehicleCategorySchema.parse({ name: "Porte-char" }));
  const plateau = await fl.createVehicleCategory(ctx, vehicleCategorySchema.parse({ name: "Camion plateau" }));
  const n = { v: 1000 };
  const tractor = () => fl.createVehicle(ctx, vehicleSchema.parse({ plate: `TR-${n.v++}-CI`, type: "TRUCK", odometer: 10000 }));
  const trailer = (categoryId = "") => fl.createVehicle(ctx, vehicleSchema.parse({ plate: `RM-${n.v++}-CI`, type: "TRAILER", fuelType: "NONE", categoryId, odometer: 0 }));
  const couple = (tractorId: string, trailerId: string, startDate: string, categoryId = "") => fl.coupleVehicles(ctx, couplingSchema.parse({ tractorId, trailerId, startDate, categoryId }));
  const driver = (name: string) => fl.createDriver(ctx, driverSchema.parse({ fullName: name, licenseExpiry: iso(400) }));
  const trip = (vehicleId: string, driverId: string, day: number) => ops.createTrip(ctx, tripSchema.parse({ vehicleId, driverId, origin: "Abidjan", destination: "San-Pédro", plannedStart: at(day, "06:00"), plannedEnd: at(day, "20:00") }));
  return { ...co, ctx, porteChar, plateau, tractor, trailer, couple, driver, trip };
}

describe("attelage tracteur + remorque (porte-char, plateau…)", () => {
  it("deux immatriculations forment un ensemble daté ; un seul attelage à la fois de chaque côté ; dételage ; historique", async () => {
    const s = await setup();
    const t1 = await s.tractor(), t2 = await s.tractor();
    const r1 = await s.trailer(s.porteChar.id), r2 = await s.trailer();

    // la typologie de l'ensemble est par défaut celle de la remorque
    const c1 = await s.couple(t1.id, r1.id, iso(-30));
    expect(c1.category?.name).toBe("Porte-char");
    // choisie explicitement pour une remorque sans typologie
    const c2 = await s.couple(t2.id, r2.id, iso(-30), s.plateau.id);
    expect(c2.category?.name).toBe("Camion plateau");

    // sens et types contrôlés
    await expect(s.couple(r1.id, r2.id, iso(0))).rejects.toMatchObject({ message: expect.stringContaining("est une remorque") });
    await expect(s.couple(t1.id, t2.id, iso(0))).rejects.toMatchObject({ message: expect.stringContaining("n'est pas enregistré comme remorque") });

    // la remorque r1 passe sur t2 : l'attelage t1+r1 ET celui de t2 (avec r2) se terminent la veille
    await s.couple(t2.id, r1.id, iso(-5));
    const ended = await s.ctx.db.vehicleCoupling.findMany({ where: { id: { in: [c1.id, c2.id] } } });
    expect(ended.map((c) => c.endDate?.toISOString().slice(0, 10))).toEqual([iso(-6), iso(-6)]);
    expect((await fl.couplingAt(s.ctx.db, t1.id))).toBeNull();
    expect(await fl.couplingAt(s.ctx.db, r1.id)).toMatchObject({ tractorId: t2.id, trailerId: r1.id, category: { name: "Porte-char" } });
    expect((await fl.couplingAt(s.ctx.db, r1.id, new Date(`${iso(-10)}T12:00:00Z`)))?.tractorId).toBe(t1.id); // à une date passée
    // pas d'attelage antérieur au plus récent
    await expect(s.couple(t1.id, r1.id, iso(-8))).rejects.toMatchObject({ message: expect.stringContaining("doit être le plus récent") });

    // historique vu de la remorque : deux tracteurs successifs
    expect((await fl.listCouplings(s.ctx, r1.id)).map((c) => c.tractor.plate)).toEqual([t2.plate, t1.plate]);

    // filtre « Porte-char » : la remorque (sa typologie) et le tracteur qui la tire aujourd'hui (l'ensemble)
    const listed = await fl.listVehicles(s.ctx, { categoryId: s.porteChar.id, skip: 0, take: 50 });
    expect(listed.rows.map((v) => v.plate).sort()).toEqual([r1.plate, t2.plate].sort());
    const found = await fl.listVehicles(s.ctx, { categoryId: s.porteChar.id, q: t2.plate, skip: 0, take: 50 });
    expect(found.rows.map((v) => v.plate)).toEqual([t2.plate]); // recherche et typologie se combinent

    // dételage
    const current = (await fl.couplingAt(s.ctx.db, t2.id))!;
    await fl.endCoupling(s.ctx, current.id);
    await expect(fl.endCoupling(s.ctx, current.id)).rejects.toMatchObject({ message: expect.stringContaining("déjà terminé") });
    expect(await s.ctx.db.auditLog.count({ where: { action: { startsWith: "fleet.coupling." } } })).toBe(4);
  });

  it("missions : on part avec le tracteur, la remorque attelée suit ; elle ne peut pas servir deux fois ni partir seule", async () => {
    const s = await setup();
    const t1 = await s.tractor(), t2 = await s.tractor();
    const r1 = await s.trailer(s.porteChar.id);
    await s.couple(t1.id, r1.id, iso(-10));
    const awa = await s.driver("Awa Koné"), moussa = await s.driver("Moussa Traoré");

    // listes : jamais une remorque seule, le tracteur attelé affiche son ensemble
    const opt = await fleetOptions(s.ctx);
    expect(opt.tripVehicles.map((v) => v.name)).toEqual(expect.arrayContaining([`${t1.plate} + ${r1.plate} (Porte-char)`, t2.plate]));
    expect(opt.tripVehicles.some((v) => v.id === r1.id)).toBe(false);
    expect(opt.trailers.map((v) => v.id)).toEqual([r1.id]);

    const a = await s.trip(t1.id, awa.id, 2);
    expect(a.trailerId).toBe(r1.id);
    await expect(s.trip(r1.id, moussa.id, 5)).rejects.toMatchObject({ message: expect.stringContaining("est une remorque") });
    expect((await ops.listTrips(s.ctx, { vehicleId: r1.id, skip: 0, take: 10 })).rows.map((t) => [t.number, t.trailer?.plate])).toEqual([[a.number, r1.plate]]);

    // la remorque passe sur t2 aujourd'hui : une mission de t2 le même jour que celle de t1 la réclamerait deux fois
    await s.couple(t2.id, r1.id, iso(0));
    await expect(s.trip(t2.id, moussa.id, 2)).rejects.toMatchObject({ message: expect.stringContaining("La remorque attelée est déjà occupée par la mission") });
    const b = await s.trip(t2.id, moussa.id, 4);
    expect(b.trailerId).toBe(r1.id);

    // au départ, c'est l'attelage réel qui compte : t1 n'a plus de remorque
    await ops.cancelTrip(s.ctx, b.id);
    const started = await ops.startTrip(s.ctx, { id: a.id } as never);
    expect(started.trailerId).toBeNull();
  });

  it("remorque attelée hors règle ou hors service : mission refusée ; cloisonnement entre entreprises", async () => {
    const s = await setup();
    const t = await s.tractor(), r = await s.trailer();
    await s.couple(t.id, r.id, iso(-3));
    await fl.addCompliance(s.ctx, complianceSchema.parse({ vehicleId: r.id, kind: "INSURANCE", startDate: iso(-400), expiresAt: iso(-1), cost: 0 }));
    const dr = await s.driver("Ibrahim Sanogo");
    await expect(s.trip(t.id, dr.id, 1)).rejects.toMatchObject({ message: expect.stringContaining(`L'assurance du véhicule ${r.plate} a expiré`) });

    const B = await setup();
    const tb = await B.tractor();
    await expect(B.couple(tb.id, r.id, iso(0))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await fl.listCouplings(B.ctx, r.id)).toHaveLength(0);
  });
});
