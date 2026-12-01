"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthHeader } from "@/components/auth/auth-shell";
import { Divider, Field, FormError, PasswordField, Submit, authErrorMessage } from "@/components/auth/fields";
import { PasskeyButton, SocialButtons } from "@/components/auth/social-buttons";
import { authClient, safeNext } from "@/lib/auth-client";

function SignIn() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { data, error } = await authClient.signIn.email({ email, password, callbackURL: next });
    setLoading(false);
    if (error) return setError(authErrorMessage(error));
    // With 2FA on, the client plugin redirects to /entrar/2fa via onTwoFactorRedirect.
    if (data && !("twoFactorRedirect" in data && data.twoFactorRedirect)) window.location.href = next;
  }

  return (
    <>
      <AuthHeader eyebrow="Bem-vindo de volta" title="Entrar no Aero" />

      <PasskeyButton next={next} onError={setError} />
      <Divider>ou com e-mail</Divider>

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormError message={error} />
        <Field label="E-mail" type="email" autoComplete="email webauthn" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@exemplo.com" />
        <PasswordField
          label="Senha"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={
            <Link href="/recuperar-senha" className="text-[12px] text-ink-soft hover:text-ink">
              Esqueci a senha
            </Link>
          }
        />
        <Submit loading={loading}>Entrar</Submit>
      </form>

      <Divider>ou continue com</Divider>
      <SocialButtons next={next} onError={setError} />

      <p className="mt-6 text-center text-[13px] text-ink-soft">
        Ainda não tem conta?{" "}
        <Link href={`/criar-conta${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-ink underline-offset-2 hover:underline">
          Criar conta
        </Link>
      </p>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
