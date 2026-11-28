const dateFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" });
const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });

export const fmtDate = (d: Date | string | null | undefined) => (d ? dateFmt.format(new Date(d)) : "—");
export const fmtDateTime = (d: Date | string | null | undefined) => (d ? dateTimeFmt.format(new Date(d)) : "—");
/** Valeur pour <input type="date"> (YYYY-MM-DD) */
export const toInputDate = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");
export const todayInput = () => new Date().toISOString().slice(0, 10);
export const isPast = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() < Date.now() : false);
const monthFmt = new Intl.DateTimeFormat("fr-FR", { month: "short", year: "numeric", timeZone: "UTC" });
/** Mois « AAAA-MM » → « oct. 2025 » (période facturée) ; valeur vide ou invalide → « — ». */
export const fmtMonth = (m: string | null | undefined) => (m && /^\d{4}-\d{2}$/.test(m) ? monthFmt.format(new Date(`${m}-01T00:00:00Z`)) : "—");
