"use client";

import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AuthHeader } from "@/components/auth/auth-shell";
import { Field, FormError, Submit, authErrorMessage } from "@/components/auth/fields";
import { authClient } from "@/lib/auth-client";

export default function Page() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/redefinir-senha" });
    setLoading(false);
    if (error) return setError(authErrorMessage(error));
    setSent(true); // Same message whether or not the e-mail exists (no account enumeration).
  }

  if (sent) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <span className="tile flex size-12 items-center justify-center">
          <MailCheck className="size-6 text-ok" />
        </span>
        <AuthHeader eyebrow="Verifique sua caixa de entrada" title="Link enviado" subtitle="Se existir uma conta com esse e-mail, você vai receber um link para criar uma nova senha. Ele vale por 1 hora." />
        <Link href="/entrar" className="text-[13px] text-ink-soft hover:text-ink">
          Voltar para entrar
        </Link>
      </div>
    );
  }

  return (
    <>
      <AuthHeader eyebrow="Acontece" title="Esqueceu a senha?" subtitle="Digite seu e-mail e enviamos um link para criar outra." />
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError message={error} />
        <Field label="E-mail" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@exemplo.com" />
        <Submit loading={loading}>Enviar link</Submit>
      </form>
      <p className="mt-6 text-center text-[13px]">
        <Link href="/entrar" className="text-ink-soft hover:text-ink">
          Voltar para entrar
        </Link>
      </p>
    </>
  );
}
