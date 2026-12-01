"use client";

import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthHeader } from "@/components/auth/auth-shell";
import { Divider, Field, FormError, PasswordField, StrengthMeter, Submit, authErrorMessage } from "@/components/auth/fields";
import { SocialButtons } from "@/components/auth/social-buttons";
import { authClient, safeNext } from "@/lib/auth-client";

function SignUp() {
  const next = safeNext(useSearchParams().get("next"));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 10) return setError("A senha precisa ter pelo menos 10 caracteres.");
    setLoading(true);
    const { error } = await authClient.signUp.email({ name, email, password, callbackURL: next });
    setLoading(false);
    if (error) return setError(authErrorMessage(error));
    setSent(true);
  }

  if (sent) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <span className="tile flex size-12 items-center justify-center">
          <MailCheck className="size-6 text-ok" />
        </span>
        <AuthHeader eyebrow="Quase lá" title="Confirme seu e-mail" subtitle={<>Enviamos um link para <b className="text-ink">{email}</b>. Abra-o para ativar sua conta.</>} />
        <Link href="/entrar" className="text-[13px] text-ink-soft hover:text-ink">
          Voltar para entrar
        </Link>
      </div>
    );
  }

  return (
    <>
      <AuthHeader eyebrow="Comece em 1 minuto" title="Criar conta" />
      <SocialButtons next={next} onError={setError} />
      <Divider>ou com e-mail</Divider>
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormError message={error} />
        <Field label="Nome" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Como te chamam" />
        <Field label="E-mail" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@exemplo.com" />
        <div className="flex flex-col gap-2">
          <PasswordField label="Senha" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <StrengthMeter password={password} />
        </div>
        <Submit loading={loading}>Criar conta</Submit>
        <p className="text-center text-[11px] leading-relaxed text-ink-faint">
          Depois de entrar, ative a passkey e o app autenticador em Conta → Segurança.
        </p>
      </form>
      <p className="mt-6 text-center text-[13px] text-ink-soft">
        Já tem conta?{" "}
        <Link href="/entrar" className="font-medium text-ink underline-offset-2 hover:underline">
          Entrar
        </Link>
      </p>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <SignUp />
    </Suspense>
  );
}
