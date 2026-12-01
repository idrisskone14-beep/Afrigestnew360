import "server-only";
import { platformDb } from "@/core/db/client";
import { getSignupMode } from "@/core/platform-settings";
import { decryptSecret, hashToken, safeEqual } from "./crypto";
import { dummyVerify, verifyPassword } from "./password";
import { emailCodeEnabled, isTrustedDevice, sendLoginCode, trustDevice, verifyLoginCode } from "./email-code";
import { verifyTotp } from "./totp";

export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export type LoginFailure =
  | "invalid_credentials"
  | "account_locked"
  | "account_disabled"
  | "account_pending"
  | "email_unverified"
  | "two_factor_required"
  | "invalid_two_factor"
  /** appareil inconnu : un code vient d'être envoyé par e-mail (ou l'a été il y a moins d'une minute) */
  | "email_code_required"
  /** nouvel envoi demandé moins d'une minute après le précédent : le code déjà envoyé reste valable */
  | "email_code_recent"
  | "invalid_email_code"
  | "email_code_expired"
  /** l'e-mail contenant le code n'a pas pu partir */
  | "email_code_unavailable";

export class LoginError extends Error {
  constructor(readonly reason: LoginFailure) {
    super(reason);
  }
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
const normalizeRecovery = (code: string) => code.trim().toUpperCase().replace(/\s/g, "");

export interface LoginInput {
  email: string;
  password: string;
  /** Code TOTP à 6 chiffres ou code de secours. */
  totp?: string;
  /** Jeton de l'appareil (cookie) : un appareil reconnu ne reçoit pas de code e-mail. */
  deviceToken?: string | null;
  /** Code à 6 chiffres reçu par e-mail. */
  emailCode?: string;
  /** Demande l'envoi d'un nouveau code e-mail. */
  resendCode?: boolean;
  /** Jeton à reconnaître pour 30 jours si le code e-mail est validé (posé ensuite en cookie par l'action de connexion). */
  newDeviceToken?: string;
  ip?: string | null;
  userAgent?: string | null;
}

export interface LoginSuccess {
  userId: string;
  name: string;
  email: string;
  sessionId: string;
}

/**
 * La confirmation de l'adresse e-mail est-elle exigée à la connexion ?
 * Oui seulement si REQUIRE_EMAIL_VERIFICATION=true ET que les inscriptions fonctionnent par e-mail. En mode « validation par le
 * Super Admin » (choisi dans la console, ou imposé faute d'envoi d'e-mails opérationnel), c'est le Super Admin qui se porte garant
 * des inscrits : on n'exige alors AUCUN e-mail, sinon des comptes resteraient bloqués par un message qui n'arrive jamais.
 */
export async function requireEmailVerification(): Promise<boolean> {
  if (process.env.REQUIRE_EMAIL_VERIFICATION !== "true") return false;
  return (await getSignupMode()) === "email";
}

/** Vérifie les identifiants, applique verrouillage + 2FA, et crée une session révocable. */
export async function authenticateCredentials(input: LoginInput): Promise<LoginSuccess> {
  const email = normalizeEmail(input.email);
  const user = await platformDb.user.findUnique({ where: { email } });

  if (!user || user.deletedAt) {
    await dummyVerify(input.password);
    throw new LoginError("invalid_credentials");
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new LoginError("account_locked");

  const passwordOk = await verifyPassword(input.password, user.passwordHash);
  if (!passwordOk) {
    await registerFailure(user.id, user.failedLoginCount + 1);
    throw new LoginError("invalid_credentials");
  }
  // vérifié APRÈS le mot de passe : seul celui qui le connaît apprend que le compte attend sa validation
  if (user.status === "PENDING") throw new LoginError("account_pending");
  if (user.status !== "ACTIVE") throw new LoginError("account_disabled");
  if (!user.emailVerifiedAt && (await requireEmailVerification())) throw new LoginError("email_unverified");

  if (user.totpEnabledAt && user.totpSecretEnc) {
    const code = input.totp?.trim();
    if (!code) throw new LoginError("two_factor_required");
    const secret = decryptSecret(user.totpSecretEnc);
    let accepted = verifyTotp(secret, code);
    let remainingCodes = user.recoveryCodes;
    if (!accepted) {
      const hashed = hashToken(normalizeRecovery(code));
      const match = user.recoveryCodes.find((c) => safeEqual(c, hashed));
      if (match) {
        accepted = true;
        remainingCodes = user.recoveryCodes.filter((c) => c !== match);
      }
    }
    if (!accepted) {
      await registerFailure(user.id, user.failedLoginCount + 1);
      throw new LoginError("invalid_two_factor");
    }
    if (remainingCodes.length !== user.recoveryCodes.length) {
      await platformDb.user.update({ where: { id: user.id }, data: { recoveryCodes: remainingCodes } });
    }
  } else if (emailCodeEnabled() && !(await isTrustedDevice(user.id, input.deviceToken))) {
    // appareil inconnu (et pas d'application d'authentification) : code à 6 chiffres par e-mail
    const meta = { ip: input.ip, userAgent: input.userAgent };
    const code = input.emailCode?.trim();
    if (!code || input.resendCode) {
      const sent = await sendLoginCode(user, meta).catch((e) => { console.error("[connexion] code e-mail non envoyé", e); return "failed" as const; });
      if (sent === "failed") throw new LoginError("email_code_unavailable");
      throw new LoginError(sent === "recent" && input.resendCode ? "email_code_recent" : "email_code_required");
    }
    const verdict = await verifyLoginCode(user.id, code);
    if (verdict === "invalid") {
      await registerFailure(user.id, user.failedLoginCount + 1);
      throw new LoginError("invalid_email_code");
    }
    if (verdict === "expired") throw new LoginError("email_code_expired");
    if (input.newDeviceToken) await trustDevice(user.id, input.newDeviceToken, meta);
  }

  const created = await platformDb.userSession.create({
    data: {
      userId: user.id,
      ip: input.ip ?? null,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000),
    },
  });
  await platformDb.user.update({
    where: { id: user.id },
    data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
  });

  return { userId: user.id, name: user.name, email: user.email, sessionId: created.id };
}

async function registerFailure(userId: string, count: number) {
  await platformDb.user.update({
    where: { id: userId },
    data: {
      failedLoginCount: count,
      lockedUntil: count >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : undefined,
    },
  });
}
