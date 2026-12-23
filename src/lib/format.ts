const dateFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" });
const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });

/** Date courte « 23 déc. 2026 », insécable : elle ne se coupe jamais sur deux lignes dans un tableau. */
export const fmtDate = (d: Date | string | null | undefined) => (d ? dateFmt.format(new Date(d)).replace(/ /g, "\u00a0") : "—");
export const fmtDateTime = (d: Date | string | null | undefined) => (d ? dateTimeFmt.format(new Date(d)) : "—");
/** Valeur pour <input type="date"> (YYYY-MM-DD) */
export const toInputDate = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");
export const todayInput = () => new Date().toISOString().slice(0, 10);
export const isPast = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() < Date.now() : false);
const monthFmt = new Intl.DateTimeFormat("fr-FR", { month: "short", year: "numeric", timeZone: "UTC" });
/**
 * Unité accordée à la quantité : « 2 unités », « 3 sacs », « 1,5 tonne ». Les abréviations (kg, m², L, pcs…)
 * et les unités déjà au pluriel restent telles quelles. Règle française : le pluriel commence à 2.
 */
export function unitFor(quantity: number, unit: string): string {
  const u = unit.trim();
  if (Math.abs(quantity) < 2 || !/^[a-zà-ÿ]{3,}$/i.test(u) || /[sxz]$/i.test(u) || u === u.toUpperCase()) return u;
  if (/(au|eu)$/i.test(u)) return `${u}x`;
  return `${u}s`;
}
/** Mois « AAAA-MM » → « oct. 2025 » (période facturée) ; valeur vide ou invalide → « — ». */
export const fmtMonth = (m: string | null | undefined) => (m && /^\d{4}-\d{2}$/.test(m) ? monthFmt.format(new Date(`${m}-01T00:00:00Z`)) : "—");
