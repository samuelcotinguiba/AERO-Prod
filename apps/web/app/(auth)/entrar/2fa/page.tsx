"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthHeader } from "@/components/auth/auth-shell";
import { Field, FormError, Submit, authErrorMessage } from "@/components/auth/fields";
import { OtpInput } from "@/components/auth/otp-input";
import { authClient, safeNext } from "@/lib/auth-client";

function TwoFactor() {
  const next = safeNext(useSearchParams().get("next"));
  const [mode, setMode] = useState<"totp" | "backup">("totp");
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error } =
      mode === "totp"
        ? await authClient.twoFactor.verifyTotp({ code, trustDevice: trust })
        : await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice: trust });
    setLoading(false);
    if (error) return setError(authErrorMessage(error));
    window.location.href = next;
  }

  return (
    <>
      <AuthHeader
        eyebrow="Verificação em duas etapas"
        title={mode === "totp" ? "Digite o código do app" : "Use um código de backup"}
        subtitle={
          mode === "totp"
            ? "Abra o Google Authenticator (ou outro app autenticador) e digite os 6 dígitos do Aero."
            : "Cada código de backup funciona uma única vez."
        }
      />
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError message={error} />
        {mode === "totp" ? (
          <OtpInput value={code} onChange={setCode} />
        ) : (
          <Field label="Código de backup" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="xxxxx-xxxxx" />
        )}
        <label className="flex items-center gap-2 text-[13px] text-ink-soft">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} className="size-4 accent-[#ff784f]" />
          Confiar neste dispositivo por 30 dias
        </label>
        <Submit loading={loading}>Verificar</Submit>
      </form>
      <div className="mt-5 flex items-center justify-between text-[13px]">
        <button
          type="button"
          className="text-ink-soft hover:text-ink"
          onClick={() => {
            setMode(mode === "totp" ? "backup" : "totp");
            setCode("");
            setError(null);
          }}
        >
          {mode === "totp" ? "Perdi o acesso ao app" : "Usar o app autenticador"}
        </button>
        <Link href="/entrar" className="text-ink-soft hover:text-ink">
          Voltar
        </Link>
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <TwoFactor />
    </Suspense>
  );
}
