import { describe, expect, it } from "vitest";
import { platformDb } from "@/core/db/client";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { analyzeImport, previewImport, runImport } from "@/modules/data/import-service";
import * as emp from "@/modules/hr/employees";
import * as lv from "@/modules/hr/leave";
import { employeeSchema } from "@/modules/hr/schemas";
import { addMember, ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("CONGES", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  const awa = await emp.createEmployee(ctx, employeeSchema.parse({ firstName: "Awa", lastName: "Koné", hireDate: "2020-01-06", baseSalary: 300000, jobTitle: "Comptable" }));
  const moussa = await emp.createEmployee(ctx, employeeSchema.parse({ firstName: "Moussa", lastName: "Traoré", hireDate: "2024-03-01", baseSalary: 250000, jobTitle: "Chauffeur" }));
  return { ...co, ctx, awa, moussa };
}
type S = Awaited<ReturnType<typeof setup>>;
const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(";")).join("\n"), "utf8");
const preview = async (ctx: S["ctx"], rows: string[][]) => {
  const a = await analyzeImport(ctx, "leaves", { name: "conges.csv", size: 1 }, csv(rows));
  return { a, p: await previewImport(ctx, a.id, a.suggested) };
};
const msg = (p: Awaited<ReturnType<typeof previewImport>>, line: number) => p.preview.find((r) => r.line === line)?.messages.join(" ") ?? "";
const HEAD = ["Matricule", "Nom", "Prénoms", "Type de congé", "Date de début", "Date de fin", "Nombre de jours", "Motif"];

describe("import des congés passés (historique)", () => {
  it("congés repris approuvés, jours calculés ou fournis, découpés par année ; refus clairs ; rejouable sans doublon", async () => {
    const s = await setup();
    const rows = [HEAD,
      ["", "KONÉ", "Awa", "Congé annuel", "04/08/2025", "22/08/2025", "", "Congés d'été"], // 2 : par le nom et le prénom (casse et accents ignorés) ; 15 jours travaillés
      ["", "Traore", "Moussa", "congé annuel", "22/12/2025", "09/01/2026", "", ""], // 3 : sans accent ; à cheval sur deux années
      [s.awa.number, "", "", "Maladie", "10/03/2025", "12/03/2025", "3", "Grippe"], // 4 : par le matricule seul ; jours fournis
      ["", "Koné", "Awa", "Congé annuel", "18/08/2025", "29/08/2025", "", ""], // 5 : chevauche la ligne 2
      ["", "Durand", "Paul", "Congé annuel", "01/03/2025", "05/03/2025", "", ""], // 6 : salarié inconnu
      [s.awa.number, "Koné", "Awa", "Congé exceptionnel", "01/04/2025", "02/04/2025", "", ""], // 7 : type inconnu
      [s.moussa.number, "", "", "Congé annuel", "01/02/2024", "05/02/2024", "", ""], // 8 : avant l'embauche
      ["", "Koné", "Awa", "Congé annuel", "22/12/2024", "09/01/2025", "15", ""], // 9 : deux années avec un nombre de jours imposé
      ["", "Koné", "Awa", "Congé annuel", "04/08/2025", "22/08/2025", "", "Congés d'été"], // 10 : doublon de la ligne 2
      ["", "", "", "Congé annuel", "06/09/2025", "07/09/2025", "", ""]]; // 11 : ni matricule ni nom
    const { a, p } = await preview(s.ctx, rows);
    expect(a.suggested).toMatchObject({ number: 0, lastName: 1, firstName: 2, type: 3, start: 4, end: 5, days: 6, reason: 7 });
    expect(p).toMatchObject({ valid: 3, errors: 7, ignored: 0 });
    expect(msg(p, 5)).toContain("autre ligne du fichier");
    expect(msg(p, 6)).toContain("introuvable");
    expect(msg(p, 7)).toContain("inconnu");
    expect(msg(p, 8)).toContain("antérieure à l'embauche");
    expect(msg(p, 9)).toContain("deux années");
    expect(msg(p, 10)).toContain("Doublon");
    expect(msg(p, 11)).toContain("indiquez son matricule, ou son nom et son prénom");
    expect(await s.ctx.db.leaveRequest.count()).toBe(0); // la prévisualisation n'écrit rien

    expect(await runImport(s.ctx, a.id)).toMatchObject({ created: 3, failed: 0 });
    const leaves = await s.ctx.db.leaveRequest.findMany({ orderBy: [{ employeeId: "asc" }, { startDate: "asc" }], include: { type: true } });
    expect(leaves.every((l) => l.status === "APPROVED")).toBe(true);
    const of = (id: string) => leaves.filter((l) => l.employeeId === id).map((l) => [l.type.name, l.startDate.toISOString().slice(0, 10), l.endDate.toISOString().slice(0, 10), Number(l.days)]);
    expect(of(s.awa.id)).toEqual([["Maladie", "2025-03-10", "2025-03-12", 3], ["Congé annuel", "2025-08-04", "2025-08-22", 15]]);
    expect(of(s.moussa.id)).toEqual([["Congé annuel", "2025-12-22", "2025-12-31", 8], ["Congé annuel", "2026-01-01", "2026-01-09", 7]]);
    expect(leaves.find((l) => l.days.toNumber() === 15)!.reason).toBe("Congés d'été");
    expect(await s.ctx.db.approvalRequest.count()).toBe(0); // aucun circuit de validation
    expect(await s.ctx.db.auditLog.count({ where: { action: "hr.leave.import" } })).toBe(3);

    // les jours repris comptent dans les soldes de leur année
    const annual = (await lv.leaveBalances(s.ctx, s.awa.id, 2025)).find((b) => b.type.name === "Congé annuel")!;
    expect(annual.taken.toNumber()).toBe(15);
    expect((await lv.leaveBalances(s.ctx, s.moussa.id, 2026)).find((b) => b.type.name === "Congé annuel")!.taken.toNumber()).toBe(7);

    // rejouer le fichier : rien n'est doublé
    const again = await preview(s.ctx, rows);
    expect(again.p).toMatchObject({ valid: 0, ignored: 3 });
    expect(await runImport(s.ctx, again.a.id)).toMatchObject({ created: 0 });
    expect(await s.ctx.db.leaveRequest.count()).toBe(4);

    // un congé déjà saisi dans l'application n'est pas chevauché
    const { p: clash } = await preview(s.ctx, [HEAD, [s.awa.number, "", "", "Maladie", "20/08/2025", "21/08/2025", "", ""]]);
    expect(msg(clash, 2)).toContain("déjà enregistré");

    // nom et prénom dans une seule colonne (« Nom et prénoms »), dans un ordre ou l'autre ; période sans jour travaillé ; matricule erroné
    const one = await preview(s.ctx, [["Nom et prénoms", "Type de congé", "Date de début", "Date de fin"],
      ["TRAORÉ Moussa", "Maladie", "02/06/2025", "03/06/2025"],
      ["Awa Koné", "Maladie", "06/09/2025", "07/09/2025"]]);
    expect(one.a.suggested).toMatchObject({ employee: 0, type: 1, start: 2, end: 3 });
    expect(one.p).toMatchObject({ valid: 1, errors: 1 });
    expect(msg(one.p, 3)).toContain("aucun jour travaillé");
    const { p: badNumber } = await preview(s.ctx, [HEAD, ["EMP-99999", "", "", "Maladie", "02/06/2025", "03/06/2025", "", ""]]);
    expect(msg(badNumber, 2)).toContain("Matricule « EMP-99999 » introuvable");
  });

  it("réservé à qui peut valider les congés ; les salariés d'une autre entreprise sont introuvables", async () => {
    const s = await setup();
    const employee = await addMember(s.company.id, "employee");
    const ectx = await ctxFor(employee.user.id, s.company.id);
    await expect(analyzeImport(ectx, "leaves", { name: "x.csv", size: 1 }, csv([HEAD, [s.awa.number, "", "", "Congé annuel", "04/08/2025", "08/08/2025", "", ""]]))).rejects.toMatchObject({ code: "FORBIDDEN" });

    // une autre entreprise : son import ne vise que SES salariés (même matricule auto-attribué), jamais ceux de s
    const B = await setup();
    const { a, p } = await preview(B.ctx, [HEAD, [s.awa.number, "", "", "Congé annuel", "04/08/2025", "08/08/2025", "", ""]]);
    expect(p.valid).toBe(1);
    await runImport(B.ctx, a.id);
    expect(await s.ctx.db.leaveRequest.count()).toBe(0);
    expect((await B.ctx.db.leaveRequest.findMany()).map((l) => l.employeeId)).toEqual([B.awa.id]);
  });
});
