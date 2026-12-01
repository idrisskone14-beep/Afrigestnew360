import "server-only";
import { createHmac, randomInt } from "node:crypto";
import { platformDb } from "@/core/db/client";
import { appUrl, sendMail } from "@/core/mail";
import { emailDeliveryAvailable } from "@/core/platform-settings";
import { hashToken, safeEqual } from "./crypto";

/**
 * Code de connexion par e-mail sur un appareil inconnu.
 *
 * Après un mot de passe correct, un appareil (navigateur) qui n'est pas encore reconnu reçoit un code à 6 chiffres par e-mail.
 * Une fois le code validé, l'appareil est reconnu pendant 30 jours (cookie httpOnly ; seule l'empreinte du jeton est stockée).
 * Les comptes protégés par une application d'authentification (TOTP) ont déjà un second facteur : ils ne reçoivent pas de code.
 *
 * Règle de fonctionnement : jamais de compte bloqué par un e-mail qui ne peut pas partir. Sans envoi opérationnel (production
 * sans clé Resend), ou si LOGIN_EMAIL_CODE=false, l'étape est désactivée.
 */
export const DEVICE_COOKIE = "gg_device";
export const DEVICE_TRUST_DAYS = 30;
export const CODE_TTL_MINUTES = 10;
export const MAX_CODE_ATTEMPTS = 5;
/** Délai minimal entre deux envois de code au même compte (évite d'inonder une boîte mail). */
export const RESEND_AFTER_SECONDS = 60;

export const emailCodeEnabled = () => process.env.LOGIN_EMAIL_CODE !== "false" && emailDeliveryAvailable();

/** Empreinte d'un code : HMAC (clé serveur) lié au compte, pour qu'une fuite de la base ne livre pas les codes par simple essai. */
const codeHash = (userId: string, code: string) =>
  createHmac("sha256", process.env.AUTH_SECRET || process.env.ENCRYPTION_KEY || "global-gest").update(`${userId}:${code}`).digest("hex");

export interface DeviceMeta { ip?: string | null; userAgent?: string | null }

/** Appareil reconnu (jeton du cookie valide pour ce compte) ? Met à jour sa dernière utilisation. */
export async function isTrustedDevice(userId: string, token?: string | null): Promise<boolean> {
  if (!token) return false;
  const device = await platformDb.trustedDevice.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!device || device.userId !== userId || device.expiresAt <= new Date()) return false;
  await platformDb.trustedDevice.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } });
  return true;
}

/** Reconnaît l'appareil pour 30 jours (après un code validé). */
export async function trustDevice(userId: string, token: string, meta: DeviceMeta) {
  await platformDb.trustedDevice.create({
    data: { userId, tokenHash: hashToken(token), ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null, expiresAt: new Date(Date.now() + DEVICE_TRUST_DAYS * 86_400_000) },
  });
}

/** Oublie tous les appareils reconnus d'un compte (mot de passe changé ou réinitialisé). */
export async function forgetDevices(userId: string) {
  await platformDb.trustedDevice.deleteMany({ where: { userId } });
}

/** Description lisible d'un appareil à partir de son user-agent (« Chrome sur Windows »). */
export function describeDevice(userAgent?: string | null): string {
  const ua = userAgent ?? "";
  const os = /Windows/i.test(ua) ? "Windows" : /iPhone|iPad|iOS/i.test(ua) ? "iPhone / iPad" : /Android/i.test(ua) ? "Android" : /Mac OS X|Macintosh/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [browser, os].filter(Boolean).join(" sur ") || "appareil inconnu";
}

/**
 * Envoie un code au compte, sauf si un code encore valide vient d'être envoyé (moins de 60 s) : « recent ».
 * Un nouvel envoi rend les codes précédents inutilisables. Lève une erreur si l'e-mail ne part pas.
 */
export async function sendLoginCode(user: { id: string; email: string; name: string }, meta: DeviceMeta): Promise<"sent" | "recent"> {
  const now = new Date();
  const last = await platformDb.loginCode.findFirst({ where: { userId: user.id, usedAt: null, expiresAt: { gt: now } }, orderBy: { createdAt: "desc" } });
  if (last && last.attempts < MAX_CODE_ATTEMPTS && now.getTime() - last.createdAt.getTime() < RESEND_AFTER_SECONDS * 1000) return "recent";

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await platformDb.loginCode.updateMany({ where: { userId: user.id, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
  await platformDb.loginCode.create({
    data: { userId: user.id, codeHash: codeHash(user.id, code), expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000), ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null },
  });
  const when = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Abidjan" }).format(now);
  const device = describeDevice(meta.userAgent);
  const reset = appUrl("/mot-de-passe-oublie");
  await sendMail({
    to: user.email,
    subject: `${code} est votre code de connexion — Global Gest`,
    text: [
      `Bonjour ${user.name},`,
      "",
      `Votre code de connexion : ${code}`,
      "",
      `Il est valable ${CODE_TTL_MINUTES} minutes. Il a été demandé le ${when} (GMT) pour une connexion depuis un nouvel appareil : ${device}${meta.ip ? `, adresse IP ${meta.ip}` : ""}.`,
      "",
      `Si ce n'est pas vous, ne communiquez ce code à personne et changez votre mot de passe : ${reset}`,
    ].join("\n"),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:480px">
<p>Bonjour ${escapeHtml(user.name)},</p>
<p>Votre code de connexion :</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:16px 0;color:#007a58">${code}</p>
<p>Il est valable ${CODE_TTL_MINUTES} minutes. Il a été demandé le ${when} (GMT) pour une connexion depuis un nouvel appareil : <strong>${escapeHtml(device)}</strong>${meta.ip ? `, adresse IP ${escapeHtml(meta.ip)}` : ""}.</p>
<p style="color:#64748b;font-size:13px">Si ce n'est pas vous, ne communiquez ce code à personne et <a href="${reset}">changez votre mot de passe</a>.</p>
</div>`,
  });
  return "sent";
}

/** Vérifie le dernier code envoyé au compte : usage unique, 10 minutes, 5 essais au plus. */
export async function verifyLoginCode(userId: string, raw: string): Promise<"ok" | "invalid" | "expired"> {
  const code = raw.replace(/\s/g, "");
  const last = await platformDb.loginCode.findFirst({ where: { userId, usedAt: null }, orderBy: { createdAt: "desc" } });
  if (!last || last.expiresAt <= new Date() || last.attempts >= MAX_CODE_ATTEMPTS) return "expired";
  if (!/^\d{6}$/.test(code) || !safeEqual(last.codeHash, codeHash(userId, code))) {
    await platformDb.loginCode.update({ where: { id: last.id }, data: { attempts: { increment: 1 } } });
    return "invalid";
  }
  // usage unique, même en cas de double envoi simultané : seul le premier passage marque le code
  const claimed = await platformDb.loginCode.updateMany({ where: { id: last.id, usedAt: null }, data: { usedAt: new Date() } });
  return claimed.count === 1 ? "ok" : "expired";
}

/** « i****4@gmail.com » : l'adresse où le code est parti, sans l'exposer en entier sur l'écran de connexion. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  const visible = local.length <= 2 ? local.slice(0, 1) : `${local[0]}${"*".repeat(Math.min(6, local.length - 2))}${local.at(-1)}`;
  return `${visible}@${domain}`;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
