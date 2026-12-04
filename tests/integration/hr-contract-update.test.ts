import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import * as emp from "@/modules/hr/employees";
import { contractSchema, employeeSchema, updateContractSchema } from "@/modules/hr/schemas";
import { addMember, ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("CONTRATS", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  const e = await emp.createEmployee(ctx, employeeSchema.parse({ firstName: "Awa", lastName: "Koné", hireDate: "2025-01-06", baseSalary: 200000, jobTitle: "Assistante" }));
  return { ...co, ctx, e };
}
const upd = (id: string, v: Record<string, unknown>) => updateContractSchema.parse({ id, type: "PERMANENT", startDate: "2026-12-05", endDate: "", jobTitle: "", salary: 0, notes: "", ...v });

describe("modification d'un contrat", () => {
  it("corrige type, dates, poste et salaire ; le contrat le plus récent met à jour la fiche du salarié ; tracé", async () => {
    const s = await setup();
    const old = await emp.addContract(s.ctx, contractSchema.parse({ employeeId: s.e.id, type: "FIXED_TERM", startDate: "2025-01-06", endDate: "2025-12-31", jobTitle: "Assistante", salary: 200000 }));
    const cur = await emp.addContract(s.ctx, contractSchema.parse({ employeeId: s.e.id, type: "PERMANENT", startDate: "2026-12-05", endDate: "2027-05-04", salary: 0 })); // saisi avec une erreur

    // CDI saisi à tort avec une fin et un salaire nul : corrigé
    await emp.updateContract(s.ctx, upd(cur.id, { endDate: "", jobTitle: "Comptable", salary: 350000 }));
    const c = await s.ctx.db.employmentContract.findUniqueOrThrow({ where: { id: cur.id } });
    expect([c.type, c.endDate, c.jobTitle, Number(c.salary)]).toEqual(["PERMANENT", null, "Comptable", 350000]);
    const e = await s.ctx.db.employee.findUniqueOrThrow({ where: { id: s.e.id } });
    expect([Number(e.baseSalary), e.jobTitle]).toEqual([350000, "Comptable"]);
    const log = await s.ctx.db.auditLog.findFirstOrThrow({ where: { action: "hr.contract.update" } });
    expect(log.summary).toContain("fin 2027-05-04 → aucune");
    expect(log.summary).toContain("Comptable");

    // un ancien contrat corrigé ne touche pas au salaire actuel
    await emp.updateContract(s.ctx, upd(old.id, { type: "FIXED_TERM", startDate: "2025-01-06", endDate: "2025-12-31", jobTitle: "Assistante", salary: 210000 }));
    expect(Number((await s.ctx.db.employee.findUniqueOrThrow({ where: { id: s.e.id } })).baseSalary)).toBe(350000);

    // règles : pas de chevauchement, CDD avec une fin, fin après le début
    await expect(emp.updateContract(s.ctx, upd(old.id, { type: "FIXED_TERM", startDate: "2025-01-06", endDate: "2026-12-10", salary: 210000 }))).rejects.toMatchObject({ message: expect.stringContaining("chevauchent un autre contrat") });
    await expect(emp.updateContract(s.ctx, upd(cur.id, { type: "FIXED_TERM", salary: 350000 }))).rejects.toMatchObject({ message: expect.stringContaining("CDD doit avoir une date de fin") });
    await expect(emp.updateContract(s.ctx, upd(cur.id, { endDate: "2026-01-01", salary: 350000 }))).rejects.toMatchObject({ message: expect.stringContaining("précède son début") });
  });

  it("réservé aux gestionnaires des contrats ; contrat d'une autre entreprise introuvable", async () => {
    const s = await setup();
    const c = await emp.addContract(s.ctx, contractSchema.parse({ employeeId: s.e.id, type: "PERMANENT", startDate: "2026-01-01", salary: 200000 }));
    const B = await setup();
    await expect(emp.updateContract(B.ctx, upd(c.id, { salary: 1 }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    const member = await addMember(s.company.id, "employee");
    const mctx = await ctxFor(member.user.id, s.company.id);
    expect(mctx.can("hr.contract.manage")).toBe(false);
  });
});
