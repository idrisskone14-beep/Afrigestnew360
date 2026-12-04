/**
 * Couleurs des documents (factures, devis, bons, bulletins…) choisies par l'entreprise. Pur : utilisable côté serveur (PDF)
 * et côté navigateur (aperçu, contrôle de lisibilité).
 */
export interface DocumentTheme {
  /** Bandeaux des tableaux, encadré récapitulatif, intitulés (« Émetteur », « Client »…). */
  accent: string;
  /** Texte principal et titre du document. */
  ink: string;
  /** Texte posé sur la couleur principale : blanc ou encre foncée, selon ce qui se lit le mieux. */
  onAccent: string;
}

export const DEFAULT_ACCENT = "#007A58";
export const DEFAULT_INK = "#06192B";
export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** Teintes proposées (toutes lisibles sur fond blanc et avec un texte blanc posé dessus). */
export const ACCENT_PRESETS = [
  { value: "#007A58", label: "Vert (par défaut)" }, { value: "#0B5CAD", label: "Bleu" }, { value: "#1E3A8A", label: "Bleu nuit" },
  { value: "#B4231C", label: "Rouge" }, { value: "#C2410C", label: "Orange" }, { value: "#6D28D9", label: "Violet" },
  { value: "#0F766E", label: "Turquoise" }, { value: "#374151", label: "Gris anthracite" },
] as const;

const channel = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** Luminance relative (WCAG) d'une couleur #RRGGBB. */
export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
/** Rapport de contraste WCAG entre deux couleurs (1 à 21). */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/**
 * Lisibilité d'un choix de couleurs sur un document imprimé sur fond blanc : un message par problème, vide si tout va bien.
 * Couleur principale : au moins 3:1 sur blanc (intitulés, gros texte). Texte : au moins 4,5:1 sur blanc.
 */
export function themeProblems(accent: string, ink: string): string[] {
  const out: string[] = [];
  if (!HEX_COLOR.test(accent)) out.push("Couleur principale invalide (format #RRGGBB).");
  else if (contrast(accent, "#FFFFFF") < 3) out.push("La couleur principale est trop claire : les intitulés seraient illisibles sur le papier blanc. Choisissez une teinte plus foncée.");
  if (!HEX_COLOR.test(ink)) out.push("Couleur du texte invalide (format #RRGGBB).");
  else if (contrast(ink, "#FFFFFF") < 4.5) out.push("La couleur du texte est trop claire pour être lue sur le papier blanc. Choisissez une teinte plus foncée.");
  return out;
}

/** Thème d'une entreprise ; une couleur absente ou illisible reprend la couleur par défaut. */
export function documentTheme(c: { documentAccentColor?: string | null; documentTextColor?: string | null }): DocumentTheme {
  const accent = c.documentAccentColor && HEX_COLOR.test(c.documentAccentColor) && contrast(c.documentAccentColor, "#FFFFFF") >= 3 ? c.documentAccentColor.toUpperCase() : DEFAULT_ACCENT;
  const ink = c.documentTextColor && HEX_COLOR.test(c.documentTextColor) && contrast(c.documentTextColor, "#FFFFFF") >= 4.5 ? c.documentTextColor.toUpperCase() : DEFAULT_INK;
  return { accent, ink, onAccent: contrast(accent, "#FFFFFF") >= contrast(accent, ink) ? "#FFFFFF" : ink };
}
