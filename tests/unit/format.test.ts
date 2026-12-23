import { describe, expect, it } from "vitest";
import { fmtDate, unitFor } from "@/lib/format";

describe("unitFor (pluriel des unités sur les factures)", () => {
  it("accorde les unités en toutes lettres à partir de 2", () => {
    expect(unitFor(26, "sac")).toBe("sacs");
    expect(unitFor(3, "tonne")).toBe("tonnes");
    expect(unitFor(4, "seau")).toBe("seaux");
    expect(unitFor(2.5, "jour")).toBe("jours");
  });
  it("laisse le singulier, les symboles, sigles et mots déjà au pluriel", () => {
    expect(unitFor(1, "sac")).toBe("sac");
    expect(unitFor(1.5, "sac")).toBe("sac");
    expect(unitFor(12, "kg")).toBe("kg");
    expect(unitFor(12, "m³")).toBe("m³");
    expect(unitFor(12, "FFT")).toBe("FFT");
    expect(unitFor(12, "colis")).toBe("colis");
    expect(unitFor(12, "")).toBe("");
  });
});

describe("fmtDate", () => {
  it("ne coupe jamais une date en fin de ligne (espaces insécables)", () => {
    const s = fmtDate(new Date("2026-07-04T12:00:00Z"));
    expect(s).not.toMatch(/ /);
    expect(s.replace(/\u00a0/g, " ")).toMatch(/^4 juil\. 2026$/);
  });
});
