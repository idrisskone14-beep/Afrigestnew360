import { describe, expect, it } from "vitest";
import { formatNumber } from "@/core/numbering";
import { ACCENT_PRESETS, DEFAULT_ACCENT, DEFAULT_INK, contrast, documentTheme, themeProblems } from "@/core/pdf/theme";

describe("couleurs des documents", () => {
  it("contraste, couleurs refusées si illisibles sur le papier blanc, repli sur les couleurs par défaut", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
    expect(themeProblems(DEFAULT_ACCENT, DEFAULT_INK)).toEqual([]);
    for (const p of ACCENT_PRESETS) expect(contrast(p.value, "#FFFFFF")).toBeGreaterThanOrEqual(4.5); // texte blanc lisible sur chaque teinte proposée
    expect(themeProblems("#FFE680", DEFAULT_INK)[0]).toContain("trop claire");
    expect(themeProblems(DEFAULT_ACCENT, "#BBBBBB")[0]).toContain("texte est trop claire");
    expect(themeProblems("bleu", DEFAULT_INK)[0]).toContain("invalide");

    expect(documentTheme({})).toEqual({ accent: DEFAULT_ACCENT, ink: DEFAULT_INK, onAccent: "#FFFFFF" });
    expect(documentTheme({ documentAccentColor: "#0b5cad", documentTextColor: "#111827" })).toEqual({ accent: "#0B5CAD", ink: "#111827", onAccent: "#FFFFFF" });
    expect(documentTheme({ documentAccentColor: "#FFFF00" }).accent).toBe(DEFAULT_ACCENT); // illisible : jamais imprimée
  });

  it("numéros : séparateur au choix", () => {
    const f = { prefix: "FAC", padding: 5, withYear: true };
    expect(formatNumber(f, 42, 2026)).toBe("FAC-2026-00042");
    expect(formatNumber({ ...f, separator: "/" }, 42, 2026)).toBe("FAC/2026/00042");
    expect(formatNumber({ ...f, separator: "" }, 42, 2026)).toBe("FAC202600042");
    expect(formatNumber({ prefix: "EMP", padding: 4, withYear: false, separator: "." }, 7, 2026)).toBe("EMP.0007");
  });
});
