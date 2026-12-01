"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FormAlert, SubmitButton, applyServerErrors } from "@/components/app/form-kit";
import { loginAction } from "@/core/auth/actions";
import { loginSchema } from "@/core/auth/schemas";
import type { z } from "zod";

type Values = z.input<typeof loginSchema>;
/** Étape de la connexion : identifiants, code de l'application d'authentification, ou code reçu par e-mail (nouvel appareil). */
type Step = "credentials" | "totp" | "email";

export function LoginForm({ next }: { next?: string }) {
  const [pending, start] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("credentials");
  const [emailHint, setEmailHint] = useState("");
  const { register, handleSubmit, setError, setValue, getValues, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", totp: "", emailCode: "", next },
  });

  const submit = (values: Values, resend = false) =>
    start(async () => {
      setFormError(null);
      setNotice(null);
      const res = await loginAction({ ...values, emailCode: resend ? "" : values.emailCode, resendCode: resend, next });
      if (!res.ok) return setFormError(applyServerErrors(res.error, setError));
      if (res.data.twoFactorRequired) return setStep("totp");
      if (res.data.emailCodeRequired) {
        setEmailHint(res.data.emailHint ?? "");
        if (resend || step === "email") setValue("emailCode", "");
        setNotice(res.data.notice ?? (resend || step === "email" ? "Un nouveau code vient de vous être envoyé." : null));
        return setStep("email");
      }
      // navigation complète : le cookie de session vient d'être posé
      window.location.assign(res.data.next);
    });

  const back = () => { setStep("credentials"); setFormError(null); setNotice(null); setValue("totp", ""); setValue("emailCode", ""); };

  return (
    <form onSubmit={handleSubmit((v) => submit(v))} className="grid gap-4" noValidate>
      <FormAlert message={formError} />
      <div className={step === "credentials" ? "grid gap-4" : "hidden"}>
        <Field label="Adresse e-mail" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="username" autoFocus {...register("email")} />
        </Field>
        <Field label="Mot de passe" htmlFor="password" error={errors.password?.message}>
          <Input id="password" type="password" autoComplete="current-password" {...register("password")} />
        </Field>
      </div>
      {step === "totp" && (
        <Field label="Code de vérification" htmlFor="totp" hint="Code à 6 chiffres de votre application, ou un code de secours." error={errors.totp?.message}>
          <Input id="totp" inputMode="text" autoComplete="one-time-code" autoFocus {...register("totp")} />
        </Field>
      )}
      {step === "email" && (
        <>
          <div role="status" className="flex gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
            <MailCheck className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden="true" />
            <p>Vous vous connectez depuis un nouvel appareil. Un code à 6 chiffres a été envoyé à <strong>{emailHint}</strong>. Il est valable 10 minutes.</p>
          </div>
          {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
          <Field label="Code reçu par e-mail" htmlFor="emailCode" hint="Pensez à regarder dans les courriers indésirables. Cet appareil sera ensuite reconnu pendant 30 jours." error={errors.emailCode?.message}>
            <Input id="emailCode" inputMode="numeric" pattern="[0-9 ]*" maxLength={7} autoComplete="one-time-code" autoFocus placeholder="000000" className="text-center text-lg tracking-[0.4em] tabular" {...register("emailCode")} />
          </Field>
        </>
      )}
      <SubmitButton pending={pending} className="w-full">{step === "credentials" ? "Se connecter" : "Valider"}</SubmitButton>
      {step === "credentials" ? (
        <div className="flex items-center justify-between text-sm">
          <Link href="/mot-de-passe-oublie" className="text-brand hover:underline">Mot de passe oublié ?</Link>
          <Link href="/inscription" className="text-muted-foreground hover:text-foreground">Créer un compte</Link>
        </div>
      ) : (
        <div className="flex items-center justify-between">
          <Button type="button" variant="ghost" size="sm" onClick={back}>Retour</Button>
          {step === "email" && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => submit(getValues(), true)}>Renvoyer le code</Button>}
        </div>
      )}
    </form>
  );
}
