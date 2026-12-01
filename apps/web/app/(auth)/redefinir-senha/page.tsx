"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthHeader } from "@/components/auth/auth-shell";
import { FormError, PasswordField, StrengthMeter, Submit, authErrorMessage } from "@/components/auth/fields";
import { authClient } from "@/lib/auth-client";

function Reset() {
  const params = useSearchParams();
  const token = params.get("token");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(params.get("error") ? "Este link expirou ou já foi usado. Peça um novo." : null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!token) return setError("Link inválido. Peça um novo.");
    if (password.length < 10) return setError("A senha precisa ter pelo menos 10 caracteres.");
    if (password !== confirm) return setError("As senhas não são iguais.");
    setLoading(true);
    const { error } = await authClient.resetPassword({ newPassword: password, token });
    setLoading(false);
    if (error) return setError(authErrorMessage(error));
    window.location.href = "/entrar";
  }

  return (
    <>
      <AuthHeader eyebrow="Nova senha" title="Criar uma nova senha" subtitle="Depois de salvar, você entra com ela." />
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError message={error} />
        <div className="flex flex-col gap-2">
          <PasswordField label="Nova senha" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <StrengthMeter password={password} />
        </div>
        <PasswordField label="Repita a senha" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <Submit loading={loading}>Salvar senha</Submit>
      </form>
      <p className="mt-6 text-center text-[13px]">
        <Link href="/recuperar-senha" className="text-ink-soft hover:text-ink">
          Pedir outro link
        </Link>
      </p>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Reset />
    </Suspense>
  );
}
