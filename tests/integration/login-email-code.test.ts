import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { platformDb } from "@/core/db/client";
import { makeUser } from "../helpers";

// e-mails capturés : on y lit le code comme l'utilisateur le lirait
const sent: { to: string; subject: string; text: string }[] = [];
let mailFails = false;
vi.mock("@/core/mail", () => ({
  sendMail: async (m: { to: string; subject: string; text: string }) => { if (mailFails) throw new Error("Impossible d'envoyer l'e-mail."); sent.push(m); },
  appUrl: (p = "") => `http://test${p}`,
}));

const { authenticateCredentials } = await import("@/core/auth/login");
type LoginError = import("@/core/auth/login").LoginError;
const { describeDevice, maskEmail } = await import("@/core/auth/email-code");
const { changePassword, resetPassword, requestPasswordReset } = await import("@/core/auth/service");
const { encryptSecret } = await import("@/core/auth/crypto");
const { generateTotpSecret, totp } = await import("@/core/auth/totp");

const PASSWORD = "Passw0rd!Test";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
type Input = Parameters<typeof authenticateCredentials>[0];
const reason = async (p: Promise<unknown>) => ((await p.then(() => null, (e: unknown) => e)) as LoginError | null)?.reason ?? "ok";
const codeIn = (m: { text: string }) => /code de connexion : (\d{6})/.exec(m.text)![1]!;
const login = (email: string, more: Partial<Input> = {}) => authenticateCredentials({ email, password: PASSWORD, ip: "41.202.1.2", userAgent: UA, ...more });
/** Recule le dernier code du compte dans le temps (renvoi possible au-delà d'une minute, expiration au-delà de 10). */
const age = async (userId: string, minutes: number) => {
  const last = await platformDb.loginCode.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });
  await platformDb.loginCode.update({ where: { id: last.id }, data: { createdAt: new Date(last.createdAt.getTime() - minutes * 60_000), expiresAt: new Date(last.expiresAt.getTime() - minutes * 60_000) } });
};

beforeAll(() => { process.env.LOGIN_EMAIL_CODE = "true"; });
afterAll(() => { process.env.LOGIN_EMAIL_CODE = "false"; });
beforeEach(() => { sent.length = 0; mailFails = false; });

describe("code de connexion par e-mail sur un appareil inconnu", () => {
  it("nouvel appareil : code envoyé, vérifié une seule fois, puis appareil reconnu 30 jours", async () => {
    const u = await makeUser({ password: PASSWORD });
    expect(await reason(login(u.email))).toBe("email_code_required");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(u.email);
    expect(sent[0]!.subject).toContain(codeIn(sent[0]!));
    expect(sent[0]!.text).toContain("Chrome sur Windows");
    expect(sent[0]!.text).toContain("41.202.1.2");
    expect(await platformDb.userSession.count({ where: { userId: u.id } })).toBe(0); // aucune session sans le code

    // retaper le mot de passe dans la minute ne renvoie pas d'e-mail ; demander un renvoi trop tôt non plus
    expect(await reason(login(u.email))).toBe("email_code_required");
    expect(await reason(login(u.email, { resendCode: true }))).toBe("email_code_recent");
    expect(sent).toHaveLength(1);

    const code = codeIn(sent[0]!);
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await reason(login(u.email, { emailCode: wrong }))).toBe("invalid_email_code");
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).failedLoginCount).toBe(1);

    const ok = await login(u.email, { emailCode: ` ${code.slice(0, 3)} ${code.slice(3)} `, newDeviceToken: "jeton-appareil-1" });
    expect(ok.sessionId).toBeTruthy();
    const device = await platformDb.trustedDevice.findFirstOrThrow({ where: { userId: u.id } });
    expect(device.tokenHash).not.toBe("jeton-appareil-1"); // seule l'empreinte est stockée
    expect(Math.round((device.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(30);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).failedLoginCount).toBe(0);

    // le même code ne sert pas deux fois
    expect(await reason(login(u.email, { emailCode: code }))).toBe("email_code_expired");
    // l'appareil reconnu se connecte sans code ; un autre appareil en redemande un
    sent.length = 0;
    expect(await reason(login(u.email, { deviceToken: "jeton-appareil-1" }))).toBe("ok");
    expect(sent).toHaveLength(0);
    expect(await reason(login(u.email, { deviceToken: "jeton-inconnu" }))).toBe("email_code_required");
    expect(sent).toHaveLength(1);
  });

  it("code expiré, renvoi après une minute (l'ancien code ne vaut plus), 5 essais au plus", async () => {
    const u = await makeUser({ password: PASSWORD });
    await reason(login(u.email));
    const first = codeIn(sent[0]!);
    await age(u.id, 11);
    expect(await reason(login(u.email, { emailCode: first }))).toBe("email_code_expired");

    await age(u.id, 2);
    expect(await reason(login(u.email, { resendCode: true }))).toBe("email_code_required");
    expect(sent).toHaveLength(2);
    const second = codeIn(sent[1]!);
    if (second !== first) expect(await reason(login(u.email, { emailCode: first }))).toBe("invalid_email_code");

    // trop d'essais : le code est grillé, même juste
    const u2 = await makeUser({ password: PASSWORD });
    await reason(login(u2.email));
    const good = codeIn(sent.at(-1)!);
    const bad = good === "123456" ? "654321" : "123456";
    for (let i = 0; i < 4; i++) expect(await reason(login(u2.email, { emailCode: bad }))).toBe("invalid_email_code");
    await platformDb.user.update({ where: { id: u2.id }, data: { failedLoginCount: 0 } }); // isole la règle des 5 essais du code de celle du verrouillage du compte
    expect(await reason(login(u2.email, { emailCode: bad }))).toBe("invalid_email_code");
    expect(await reason(login(u2.email, { emailCode: good }))).toBe("email_code_expired");
  });

  it("pas de code pour un compte protégé par une application d'authentification, ni quand la fonction est coupée", async () => {
    const secret = generateTotpSecret();
    const u = await makeUser({ password: PASSWORD });
    await platformDb.user.update({ where: { id: u.id }, data: { totpSecretEnc: encryptSecret(secret), totpEnabledAt: new Date() } });
    expect(await reason(login(u.email))).toBe("two_factor_required");
    expect(await reason(login(u.email, { totp: totp(secret) }))).toBe("ok");
    expect(sent).toHaveLength(0);

    const v = await makeUser({ password: PASSWORD });
    process.env.LOGIN_EMAIL_CODE = "false";
    try { expect(await reason(login(v.email))).toBe("ok"); } finally { process.env.LOGIN_EMAIL_CODE = "true"; }
    expect(sent).toHaveLength(0);
  });

  it("e-mail impossible à envoyer : message clair, pas de session ; mot de passe changé ou réinitialisé : plus aucun appareil reconnu", async () => {
    const u = await makeUser({ password: PASSWORD });
    mailFails = true;
    expect(await reason(login(u.email))).toBe("email_code_unavailable");
    expect(await platformDb.userSession.count({ where: { userId: u.id } })).toBe(0);
    mailFails = false;

    await age(u.id, 2);
    await reason(login(u.email));
    const s = await login(u.email, { emailCode: codeIn(sent.at(-1)!), newDeviceToken: "appareil-a" });
    expect(await platformDb.trustedDevice.count({ where: { userId: u.id } })).toBe(1);
    await changePassword(u.id, PASSWORD, "N0uveau!Passw0rd", s.sessionId);
    expect(await platformDb.trustedDevice.count({ where: { userId: u.id } })).toBe(0);

    const w = await makeUser({ password: PASSWORD });
    await reason(login(w.email));
    await login(w.email, { emailCode: codeIn(sent.at(-1)!), newDeviceToken: "appareil-b" });
    await requestPasswordReset(w.email);
    const token = /token=([\w-]+)/.exec(sent.at(-1)!.text)![1]!;
    await resetPassword(token, "N0uveau!Passw0rd");
    expect(await platformDb.trustedDevice.count({ where: { userId: w.id } })).toBe(0);
  });

  it("adresse masquée et appareil décrit lisiblement", () => {
    expect(maskEmail("compta.client@exemple.ci")).toBe("c******t@exemple.ci");
    expect(maskEmail("ab@x.ci")).toBe("a@x.ci");
    expect(describeDevice(UA)).toBe("Chrome sur Windows");
    expect(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe("Safari sur iPhone / iPad");
    expect(describeDevice(null)).toBe("appareil inconnu");
  });
});
