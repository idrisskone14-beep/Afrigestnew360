import { describe, expect, it } from "vitest";
import { platformDb, tenantTransaction } from "@/core/db/client";
import { nextNumber } from "@/core/numbering";
import { ensureCompanyDefaults } from "@/core/tenant/defaults";
import { listNumbering, updateDocumentTheme, updateNumbering } from "@/modules/settings/config";
import { documentThemeSchema, numberingSchema } from "@/modules/settings/schemas";
import { issuer } from "@/modules/sales/pdf";
import { renderBusinessDocument } from "@/core/pdf/business-document";
import { addMember, ctxFor, makeCompany } from "../helpers";

async function setup() {
  const co = await makeCompany("PERSO", "enterprise");
  await platformDb.$transaction(async (tx) => ensureCompanyDefaults(tx as never, co.company.id, "CI"));
  const ctx = await ctxFor(co.owner.id, co.company.id);
  return { ...co, ctx };
}
const num = (companyId: string, key: "invoice" | "employee") => tenantTransaction(companyId, (tx) => nextNumber(tx, companyId, key));
const year = new Date().getFullYear();

describe("personnalisation des documents", () => {
  it("couleurs : enregistrées, appliquées aux PDF, refusées si illisibles, retour aux couleurs par défaut", async () => {
    const s = await setup();
    expect((await issuer(s.ctx)).theme).toEqual({ accent: "#007A58", ink: "#06192B", onAccent: "#FFFFFF" });
    await updateDocumentTheme(s.ctx, documentThemeSchema.parse({ accentColor: "#0b5cad", textColor: "#111827" }));
    const base = await issuer(s.ctx);
    expect(base.theme).toEqual({ accent: "#0B5CAD", ink: "#111827", onAccent: "#FFFFFF" });
    const pdf = await renderBusinessDocument({ ...base, title: "Facture", number: "FAC-1", currency: "XOF", recipient: { name: "SIBM", lines: [] }, dates: [], lines: [{ description: "Transport", quantity: 1, unit: "", unitPrice: 1000, discountPct: 0, taxRate: 18, net: 1000, tax: 180, total: 1180 } as never], totals: [{ label: "Total TTC", value: 1180, bold: true }] });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");

    await expect(updateDocumentTheme(s.ctx, documentThemeSchema.parse({ accentColor: "#FFF5B0", textColor: "" }))).rejects.toMatchObject({ message: expect.stringContaining("trop claire") });
    await updateDocumentTheme(s.ctx, documentThemeSchema.parse({ accentColor: "", textColor: "" }));
    expect((await issuer(s.ctx)).theme.accent).toBe("#007A58");
    expect(await s.ctx.db.auditLog.count({ where: { action: "company.document_theme.update" } })).toBe(2);
  });

  it("numérotation : séparateur, reprise au prochain numéro (jamais en dessous du dernier émis), matricules", async () => {
    const s = await setup();
    expect(await num(s.company.id, "invoice")).toBe(`FAC-${year}-00001`);

    // reprise d'une numérotation existante : la prochaine facture porte le n° 154, au format FAC/2026/0154
    await updateNumbering(s.ctx, numberingSchema.parse({ key: "invoice", prefix: "FAC", padding: 4, withYear: true, resetYearly: true, separator: "/", nextNumber: 154 }));
    expect((await listNumbering(s.ctx)).find((r) => r.key === "invoice")).toMatchObject({ separator: "/", last: 153, next: `FAC/${year}/0154` });
    expect(await num(s.company.id, "invoice")).toBe(`FAC/${year}/0154`);
    expect(await num(s.company.id, "invoice")).toBe(`FAC/${year}/0155`);
    await expect(updateNumbering(s.ctx, numberingSchema.parse({ key: "invoice", prefix: "FAC", padding: 4, withYear: true, resetYearly: true, separator: "/", nextNumber: 100 }))).rejects.toMatchObject({ message: expect.stringContaining("supérieur au dernier émis (155)") });

    // matricules des salariés : sans année, sans séparateur
    await updateNumbering(s.ctx, numberingSchema.parse({ key: "employee", prefix: "GT", padding: 3, withYear: false, resetYearly: false, separator: "", nextNumber: 25 }));
    expect(await num(s.company.id, "employee")).toBe("GT025");
    expect((await s.ctx.db.auditLog.findFirstOrThrow({ where: { action: "numbering.update" }, orderBy: { createdAt: "desc" } })).summary).toContain("reprise au n° 25");

    // une autre entreprise garde ses compteurs
    const B = await setup();
    expect(await num(B.company.id, "invoice")).toBe(`FAC-${year}-00001`);
  });

  it("droits : seuls les gestionnaires modifient les couleurs", async () => {
    const s = await setup();
    const m = await addMember(s.company.id, "employee");
    const mctx = await ctxFor(m.user.id, s.company.id);
    expect(mctx.can("settings.company.update")).toBe(false);
    expect(mctx.can("settings.numbering.manage")).toBe(false);
  });
});
