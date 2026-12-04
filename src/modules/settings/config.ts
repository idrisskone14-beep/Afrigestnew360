import "server-only";
import { audit } from "@/core/audit";
import { businessRule, notFound } from "@/core/errors";
import { NUMBERING_DEFAULTS, NUMBERING_KEYS, formatNumber, type NumberingKey } from "@/core/numbering";
import type { TenantContext } from "@/core/tenant/context";
import type { z } from "zod";
import { DEFAULT_ACCENT, DEFAULT_INK, themeProblems } from "@/core/pdf/theme";
import type { documentThemeSchema, numberingSchema, taxSchema, updateTaxSchema } from "./schemas";

type Ctx = TenantContext;

// ── Taxes ─────────────────────────────────────────────────────

export const listTaxes = (ctx: Pick<Ctx, "db">) => ctx.db.tax.findMany({ orderBy: [{ isDefault: "desc" }, { rate: "desc" }, { name: "asc" }] });

export async function createTax(ctx: Ctx, input: z.output<typeof taxSchema>) {
  const tax = await ctx.tx(async (tx) => {
    if (input.isDefault) await tx.tax.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    return tx.tax.create({ data: { companyId: ctx.company.id, name: input.name, rate: input.rate, isDefault: input.isDefault } });
  });
  await audit(ctx, { action: "tax.create", resource: "Tax", resourceId: tax.id, summary: `${ctx.user.name} a créé la taxe « ${tax.name} » (${input.rate} %).`, after: tax });
  return tax;
}

export async function updateTax(ctx: Ctx, input: z.output<typeof updateTaxSchema>) {
  const before = await ctx.db.tax.findFirst({ where: { id: input.id } });
  if (!before) throw notFound("Taxe");
  if (!input.isActive && (input.isDefault || before.isDefault)) throw businessRule("La taxe par défaut ne peut pas être désactivée : choisissez-en une autre d'abord.");
  const after = await ctx.tx(async (tx) => {
    if (input.isDefault) await tx.tax.updateMany({ where: { isDefault: true, id: { not: input.id } }, data: { isDefault: false } });
    return tx.tax.update({ where: { id: input.id }, data: { name: input.name, rate: input.rate, isDefault: input.isDefault, isActive: input.isActive } });
  });
  await audit(ctx, { action: "tax.update", resource: "Tax", resourceId: after.id, summary: `${ctx.user.name} a modifié la taxe « ${after.name} ».`, before, after });
  return after;
}

// ── Couleurs des documents ────────────────────────────────────

/** Couleurs des factures, devis, bons, bulletins… ; vide = couleur par défaut. Refusées si elles ne se lisent pas sur le papier blanc. */
export async function updateDocumentTheme(ctx: Ctx, input: z.output<typeof documentThemeSchema>) {
  const accent = input.accentColor ? input.accentColor.toUpperCase() : null, ink = input.textColor ? input.textColor.toUpperCase() : null;
  const problems = themeProblems(accent ?? DEFAULT_ACCENT, ink ?? DEFAULT_INK);
  if (problems.length) throw businessRule(problems.join(" "));
  const before = await ctx.db.company.findFirstOrThrow({ where: { id: ctx.company.id }, select: { documentAccentColor: true, documentTextColor: true } });
  await ctx.db.company.update({ where: { id: ctx.company.id }, data: { documentAccentColor: accent, documentTextColor: ink } });
  await audit(ctx, { action: "company.document_theme.update", resource: "Company", resourceId: ctx.company.id, summary: `${ctx.user.name} a modifié les couleurs des documents (principale ${accent ?? "par défaut"}, texte ${ink ?? "par défaut"}).`, before, after: { documentAccentColor: accent, documentTextColor: ink } });
}

// ── Numérotation ──────────────────────────────────────────────

export async function listNumbering(ctx: Pick<Ctx, "db">) {
  const [configs, seqs] = await Promise.all([ctx.db.numberingConfig.findMany(), ctx.db.numberSequence.findMany()]);
  const year = new Date().getFullYear();
  return NUMBERING_KEYS.map((key) => {
    const def = NUMBERING_DEFAULTS[key];
    const cfg = configs.find((c) => c.key === key);
    const fmt = { prefix: cfg?.prefix ?? def.prefix, padding: cfg?.padding ?? def.padding, withYear: cfg?.withYear ?? def.withYear, resetYearly: cfg?.resetYearly ?? true, separator: cfg?.separator ?? "-" };
    const seqYear = fmt.resetYearly ? year : 0;
    const last = seqs.find((s) => s.key === key && s.year === seqYear)?.last ?? 0;
    return { key, label: def.label, ...fmt, last, next: formatNumber(fmt, last + 1, year) };
  });
}

export async function updateNumbering(ctx: Ctx, input: z.output<typeof numberingSchema>) {
  if (!(NUMBERING_KEYS as string[]).includes(input.key)) throw notFound("Type de document");
  const key = input.key as NumberingKey;
  const data = { prefix: input.prefix, padding: input.padding, withYear: input.withYear, resetYearly: input.resetYearly, separator: input.separator };
  const next = input.nextNumber === "" || input.nextNumber === undefined ? null : input.nextNumber;
  const year = new Date().getFullYear(), seqYear = input.resetYearly ? year : 0;
  const cfg = await ctx.tx(async (tx) => {
    const saved = await tx.numberingConfig.upsert({ where: { companyId_key: { companyId: ctx.company.id, key } }, create: { companyId: ctx.company.id, key, ...data }, update: data });
    if (next !== null) {
      const last = (await tx.numberSequence.findFirst({ where: { key, year: seqYear } }))?.last ?? 0;
      if (next <= last) throw businessRule(`Le prochain numéro doit être supérieur au dernier émis (${last}) : un numéro plus bas créerait des doublons.`);
      // jamais à la baisse, même si un document vient d'être numéroté entre-temps
      await tx.$executeRaw`
        INSERT INTO "NumberSequence" ("id", "companyId", "key", "year", "last", "updatedAt")
        VALUES (gen_random_uuid(), ${ctx.company.id}::uuid, ${key}, ${seqYear}, ${next - 1}, now())
        ON CONFLICT ("companyId", "key", "year") DO UPDATE SET "last" = GREATEST("NumberSequence"."last", EXCLUDED."last"), "updatedAt" = now()`;
    }
    return saved;
  });
  const sample = formatNumber(data, next ?? 1, year);
  await audit(ctx, { action: "numbering.update", resource: "NumberingConfig", resourceId: cfg.id, summary: `${ctx.user.name} a modifié la numérotation « ${NUMBERING_DEFAULTS[key].label} » (format ${sample}${next !== null ? `, reprise au n° ${next}` : ""}).`, after: cfg });
  return cfg;
}
