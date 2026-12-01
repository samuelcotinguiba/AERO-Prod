"use client";

import { clearBoardCache } from "@/lib/board-store";
import { disablePush } from "@/lib/push";
import { Check, Copy, Fingerprint, KeyRound, LogOut, ShieldCheck, Smartphone, Trash2 } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { BackgroundBubbles } from "@/components/bubbles";
import { FormError, PasswordField, authErrorMessage } from "@/components/auth/fields";
import { OtpInput } from "@/components/auth/otp-input";
import { SocialButtons } from "@/components/auth/social-buttons";
import { Nav } from "@/components/nav";
import { AccountTabs } from "@/components/account-tabs";
import { authClient } from "@/lib/auth-client";

function Section({ icon: Icon, title, description, children }: { icon: typeof ShieldCheck; title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="glass p-5 sm:p-6">
      <header className="mb-5 flex items-start gap-3">
        <span className="tile flex size-9 shrink-0 items-center justify-center">
          <Icon className="size-4 text-primary" />
        </span>
        <div>
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-[13px] text-ink-soft">{description}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

/* ───────────── 2FA: password → QR → confirm code → backup codes ───────────── */
function TwoFactorSection({ enabled, onChange }: { enabled: boolean; onChange: () => void }) {
  const [step, setStep] = useState<"idle" | "password" | "scan" | "codes" | "disable">("idle");
  const [password, setPassword] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [backup, setBackup] = useState<string[]>([]);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error } = await authClient.twoFactor.enable({ password });
    setBusy(false);
    if (error || !data) return setError(authErrorMessage(error));
    if (data.method !== "totp") return setError("Resposta inesperada do servidor ao ativar o 2FA.");
    setQr(await QRCode.toDataURL(data.totpURI, { margin: 1, width: 200, color: { dark: "#080b0c", light: "#eaf4ef" } }));
    setSecret(new URL(data.totpURI).searchParams.get("secret"));
    setBackup(data.backupCodes);
    setStep("scan");
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (error) return setError(authErrorMessage(error));
    setStep("codes");
    onChange();
  }

  async function disable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await authClient.twoFactor.disable({ password });
    setBusy(false);
    if (error) return setError(authErrorMessage(error));
    setStep("idle");
    setPassword("");
    onChange();
  }

  if (step === "password" || step === "disable") {
    return (
      <form onSubmit={step === "password" ? start : disable} className="flex max-w-sm flex-col gap-4">
        <FormError message={error} />
        <PasswordField label="Confirme sua senha" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="flex gap-2">
          <button className="btn btn-ember" disabled={busy}>
            {step === "password" ? "Continuar" : "Desativar 2FA"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setStep("idle")}>
            Cancelar
          </button>
        </div>
      </form>
    );
  }

  if (step === "scan") {
    return (
      <form onSubmit={confirm} className="grid gap-6 sm:grid-cols-[200px_1fr]">
        <div className="flex flex-col items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {qr ? <img src={qr} alt="QR code para o app autenticador" className="size-[200px] rounded-[12px]" /> : null}
          {secret ? <code className="break-all text-center font-mono text-[10px] text-ink-faint">{secret}</code> : null}
        </div>
        <div className="flex flex-col gap-4">
          <ol className="flex flex-col gap-2 text-[13px] text-ink-soft">
            <li>
              <span className="font-mono text-primary">01</span> Abra o Google Authenticator (ou 1Password, Authy…).
            </li>
            <li>
              <span className="font-mono text-primary">02</span> Toque em “+” e escaneie o QR code — ou digite a chave abaixo dele.
            </li>
            <li>
              <span className="font-mono text-primary">03</span> Digite o código de 6 dígitos que aparecer.
            </li>
          </ol>
          <FormError message={error} />
          <OtpInput value={code} onChange={setCode} />
          <button className="btn btn-ember h-11" disabled={busy || code.length < 6}>
            Ativar 2FA
          </button>
        </div>
      </form>
    );
  }

  if (step === "codes") {
    return (
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2 text-[13px] text-ink">
          <Check className="size-4 text-ok" /> 2FA ativado. Guarde estes códigos de backup num lugar seguro — cada um funciona uma vez, se você perder o celular.
        </p>
        <div className="well grid grid-cols-2 gap-2 p-4 font-mono text-[13px] text-ink sm:grid-cols-5">
          {backup.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={async () => {
              await navigator.clipboard.writeText(backup.join("\n"));
              setCopied(true);
            }}
          >
            {copied ? <Check className="size-4 text-ok" /> : <Copy className="size-4" />} {copied ? "Copiados" : "Copiar códigos"}
          </button>
          <button type="button" className="btn btn-ember" onClick={() => setStep("idle")}>
            Já guardei
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className={`inline-flex items-center gap-2 text-[13px] ${enabled ? "text-ink" : "text-ink-soft"}`}>
        <span className={`size-2 rounded-full ${enabled ? "bg-ok shadow-[0_0_6px_#38eac1]" : "bg-dim"}`} />
        {enabled ? "Ativado — o app autenticador é pedido ao entrar" : "Desativado"}
      </span>
      {enabled ? (
        <button type="button" className="btn btn-ghost" onClick={() => setStep("disable")}>
          Desativar
        </button>
      ) : (
        <button type="button" className="btn btn-ember" onClick={() => setStep("password")}>
          <Smartphone className="size-4" /> Ativar app autenticador
        </button>
      )}
    </div>
  );
}

/* ───────────── Passkeys ───────────── */
type PasskeyRow = { id: string; name?: string | null; createdAt?: Date | string | null; deviceType?: string };

function PasskeySection() {
  const [list, setList] = useState<PasskeyRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await authClient.passkey.listUserPasskeys();
    setList((data as PasskeyRow[] | null) ?? []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="flex flex-col gap-4">
      <FormError message={error} />
      {list.length ? (
        <ul className="divide-y divide-line">
          {list.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-3">
              <Fingerprint className="size-4 text-ok" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-ink">{p.name || "Passkey"}</div>
                <div className="font-mono text-[11px] text-ink-faint">
                  {p.deviceType === "multiDevice" ? "sincronizada (iCloud / Google)" : "neste dispositivo"}
                  {p.createdAt ? ` · desde ${new Date(p.createdAt).toLocaleDateString("pt-BR")}` : ""}
                </div>
              </div>
              <button
                type="button"
                aria-label={`Remover ${p.name || "passkey"}`}
                className="btn btn-ghost size-9 px-0"
                onClick={async () => {
                  const { error } = await authClient.passkey.deletePasskey({ id: p.id });
                  if (error) setError(authErrorMessage(error));
                  load();
                }}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-ink-soft">Nenhuma passkey ainda. Com uma, você entra com Face ID, Touch ID ou Windows Hello — sem senha.</p>
      )}
      <div>
        <button
          type="button"
          className="btn btn-iris"
          onClick={async () => {
            setError(null);
            const res = await authClient.passkey.addPasskey({ name: navigator.platform || "Meu dispositivo" });
            if (res?.error) setError(authErrorMessage(res.error));
            load();
          }}
        >
          <Fingerprint className="size-4" /> Adicionar passkey
        </button>
      </div>
    </div>
  );
}

/* ───────────── Page ───────────── */
export default function SecurityPage() {
  const { data: session, refetch } = authClient.useSession();
  const [error, setError] = useState<string | null>(null);
  const user = session?.user as { name: string; email: string; twoFactorEnabled?: boolean | null } | undefined;

  return (
    <>
      <BackgroundBubbles />
      <div className="mx-auto flex max-w-[1440px] gap-4 p-4 pb-28 lg:pb-4">
        <Nav active="account" />
        <main className="flex min-w-0 flex-1 flex-col gap-4">
          <header className="flex flex-wrap items-center gap-3 px-1 pt-1">
            <div className="mr-auto">
              <p className="eyebrow">Conta</p>
              <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink">Segurança</h1>
              {user ? <p className="mt-1 font-mono text-[11px] text-ink-faint">{user.email}</p> : null}
            </div>
            <AccountTabs active="seguranca" />
            <button
              type="button"
              className="btn btn-ghost"
              onClick={async () => {
                clearBoardCache(); // RAM copies of boards go with the session
                await disablePush(); // this device stops getting this account's alerts
                await authClient.signOut();
                window.location.href = "/entrar";
              }}
            >
              <LogOut className="size-4" /> Sair
            </button>
          </header>

          <div className="grid max-w-3xl gap-4">
            <Section icon={Smartphone} title="App autenticador (2FA)" description="Um código de 6 dígitos do celular, além da senha. Protege mesmo se a senha vazar.">
              <TwoFactorSection enabled={!!user?.twoFactorEnabled} onChange={() => refetch()} />
            </Section>
            <Section icon={Fingerprint} title="Passkeys" description="Entrar sem senha, com a biometria do aparelho. Resistente a phishing.">
              <PasskeySection />
            </Section>
            <Section icon={KeyRound} title="Contas conectadas" description="Vincule Google, GitHub ou Apple para entrar com um clique.">
              <FormError message={error} />
              <SocialButtons next="/conta/seguranca" onError={setError} />
            </Section>
          </div>
        </main>
      </div>
    </>
  );
}
