import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { analyzeImport, previewImport, runImport } from "@/modules/data/import-service";
import { leaveCountingSchema, leaveCountsCalendarDays, setLeaveCounting } from "@/modules/hr/calendar";
import * as emp from "@/modules/hr/employees";
import * as lv from "@/modules/hr/leave";
import { calendarDays, leaveDays } from "@/modules/hr/leave-calc";
import { monthlyReport } from "@/modules/hr/reports";
import { employeeSchema, leaveRequestSchema } from "@/modules/hr/schemas";
import { ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("CALENDAIRE", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  const awa = await emp.createEmployee(ctx, employeeSchema.parse({ firstName: "Awa", lastName: "Koné", hireDate: "2020-01-06", baseSalary: 300000, jobTitle: "Comptable" }));
  const annual = (await lv.listLeaveTypes(ctx)).find((t) => t.name === "Congé annuel")!;
  return { ...co, ctx, awa, annual };
}
const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(";")).join("\n"), "utf8");

describe("décompte des congés en jours calendaires (réglage de l'entreprise)", () => {
  it("calcul : jours calendaires = tous les jours de la période ; jours travaillés = week-ends et fériés exclus", () => {
    const cal = { workDays: new Set([1, 2, 3, 4, 5]), holidays: new Set(["2025-08-07"]) };
    const from = new Date("2025-08-04T00:00:00Z"), to = new Date("2025-08-22T00:00:00Z"); // du lundi 4 au vendredi 22 août
    expect(calendarDays(from, to)).toBe(19);
    expect(leaveDays(from, to, cal, true)).toBe(19);
    expect(leaveDays(from, to, cal, false)).toBe(14); // 15 jours ouvrés moins le férié du 7 août
  });

  it("nouvel import après passage en jours calendaires : les congés déjà enregistrés sont corrigés, pas doublés", async () => {
    const s = await setup();
    const file = (rows: string[][]) => csv([["Nom", "Prénom", "Type de congé", "Date de début", "Date de fin", "Motif"], ...rows]);
    const importFile = async (rows: string[][]) => {
      const a = await analyzeImport(s.ctx, "leaves", { name: "c.csv", size: 1 }, file(rows));
      const p = await previewImport(s.ctx, a.id, a.suggested);
      return { p, r: await runImport(s.ctx, a.id) };
    };
    const rows = [["Koné", "Awa", "Congé annuel", "04/08/2025", "22/08/2025", "Congés d'été"], ["Koné", "Awa", "Congé annuel", "22/12/2025", "09/01/2026", ""]];
    await importFile(rows); // premier import, en jours travaillés
    const days = async () => (await s.ctx.db.leaveRequest.findMany({ orderBy: { startDate: "asc" } })).map((l) => Number(l.days));
    expect(await days()).toEqual([15, 8, 7]);

    await setLeaveCounting(s.ctx, leaveCountingSchema.parse({ calendarDays: true }));
    const { p, r } = await importFile([rows[0]!, ["Koné", "Awa", "Maladie", "22/12/2025", "09/01/2026", "Grippe"]]);
    expect(p).toMatchObject({ valid: 2, errors: 0, ignored: 0 });
    expect(p.preview[0]!.messages.join(" ")).toContain("15 → 19 jours");
    expect(p.preview[1]!.messages.join(" ")).toMatch(/2025 : 8 → 10 jours, type « Congé annuel » → « Maladie », motif mis à jour ; 2026 : 7 → 9 jours/);
    expect(r).toMatchObject({ created: 2, failed: 0 });
    const after = await s.ctx.db.leaveRequest.findMany({ orderBy: { startDate: "asc" }, include: { type: true } });
    expect(after.map((l) => [Number(l.days), l.type.name, l.reason])).toEqual([[19, "Congé annuel", "Congés d'été"], [10, "Maladie", "Grippe"], [9, "Maladie", "Grippe"]]);
    expect(after).toHaveLength(3); // corrigés, jamais doublés

    // troisième passage : tout est déjà correct, rien n'est modifié
    const again = await importFile([rows[0]!, ["Koné", "Awa", "Maladie", "22/12/2025", "09/01/2026", "Grippe"]]);
    expect(again.p).toMatchObject({ valid: 0, ignored: 2 });
  });

  it("par défaut en jours travaillés ; une fois en jours calendaires : demandes, soldes, import et rapport mensuel suivent", async () => {
    const s = await setup();
    expect(await leaveCountsCalendarDays(s.ctx.db)).toBe(false);
    const before = await lv.requestLeave(s.ctx, leaveRequestSchema.parse({ employeeId: s.awa.id, typeId: s.annual.id, startDate: "2025-03-03", endDate: "2025-03-09", reason: "" }));
    expect(Number((await lv.getLeaveRequest(s.ctx, before.id)).days)).toBe(5); // lundi → dimanche : 5 jours travaillés

    await setLeaveCounting(s.ctx, leaveCountingSchema.parse({ calendarDays: true }));
    expect(await leaveCountsCalendarDays(s.ctx.db)).toBe(true);
    expect(await s.ctx.db.auditLog.count({ where: { action: "hr.leave_counting.update" } })).toBe(1);

    // demande : même période, désormais 7 jours ; le congé déjà enregistré garde ses 5 jours
    const after = await lv.requestLeave(s.ctx, leaveRequestSchema.parse({ employeeId: s.awa.id, typeId: s.annual.id, startDate: "2025-06-02", endDate: "2025-06-08", reason: "" }));
    expect(Number((await lv.getLeaveRequest(s.ctx, after.id)).days)).toBe(7);
    expect(Number((await lv.getLeaveRequest(s.ctx, before.id)).days)).toBe(5);

    // import : durée calculée en jours calendaires (un week-end seul compte 2 jours), découpage par année compris
    const a = await analyzeImport(s.ctx, "leaves", { name: "c.csv", size: 1 }, csv([["Nom", "Prénom", "Type de congé", "Date de début", "Date de fin"],
      ["Koné", "Awa", "Congé annuel", "04/08/2025", "22/08/2025"],
      ["Koné", "Awa", "Maladie", "06/09/2025", "07/09/2025"],
      ["Koné", "Awa", "Congé annuel", "22/12/2025", "09/01/2026"]]));
    const p = await previewImport(s.ctx, a.id, a.suggested);
    expect(p).toMatchObject({ valid: 3, errors: 0 });
    await runImport(s.ctx, a.id);
    const imported = await s.ctx.db.leaveRequest.findMany({ where: { createdAt: { gte: new Date(Date.now() - 60_000) }, startDate: { gte: new Date("2025-08-01T00:00:00Z") } }, orderBy: { startDate: "asc" } });
    expect(imported.map((l) => Number(l.days))).toEqual([19, 2, 10, 9]); // 4→22 août ; week-end ; 22→31 déc. ; 1→9 janv.

    // soldes 2025 du congé annuel : 7 + 5 (avant le réglage) + 19 + 10
    expect((await lv.leaveBalances(s.ctx, s.awa.id, 2025)).find((b) => b.type.id === s.annual.id)!.taken.toNumber()).toBe(41);

    // rapport mensuel d'août : 19 jours de congé (calendaires)
    const report = await monthlyReport(s.ctx, 2025, 8);
    expect(report.rows.find((r) => r.employeeId === s.awa.id)!.leaveDays).toBe(19);

    // retour aux jours travaillés
    await setLeaveCounting(s.ctx, leaveCountingSchema.parse({ calendarDays: false }));
    expect((await monthlyReport(s.ctx, 2025, 8)).rows.find((r) => r.employeeId === s.awa.id)!.leaveDays).toBe(15);
  });
});
