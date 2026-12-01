"use client";

import { BellOff, BellRing, Check, Mail } from "lucide-react";
import { useEffect, useState } from "react";
import { AccountTabs } from "@/components/account-tabs";
import { AppShell, PageHeader } from "@/components/app-shell";
import { FormError } from "@/components/auth/fields";
import { PushDevice } from "@/components/notifications/push-device";
import { api, type SiteNotificationPref } from "@/lib/api";

const SEVERITY = [
  { value: "info", label: "Tudo", hint: "até avisos informativos" },
  { value: "warning", label: "Atenção+", hint: "atenção e críticos" },
  { value: "critical", label: "Só crítico", hint: "só quando cai" },
] as const;

const DIGEST = [
  { value: "off", label: "Desligado" },
  { value: "daily", label: "Diário · 8h" },
  { value: "weekly", label: "Semanal · seg 8h" },
] as const;

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className={`segmented w-fit flex-wrap ${disabled ? "pointer-events-none opacity-40" : ""}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function SiteRow({ pref, onSave }: { pref: SiteNotificationPref; onSave: (p: SiteNotificationPref) => Promise<void> }) {
  const [p, setP] = useState(pref);
  const [saved, setSaved] = useState(false);
  async function update(next: SiteNotificationPref) {
    setP(next);
    setSaved(false);
    await onSave(next);
    setSaved(true);
    setTimeout(() => setSaved(false), 1600);
  }
  return (
    <li className="flex flex-col gap-4 py-5 first:pt-1 last:pb-1">
      <div className="flex items-center gap-3">
        <span className="tile flex size-9 shrink-0 items-center justify-center font-mono text-[11px] font-semibold text-ink-soft">
          {p.name
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0])
            .join("")
            .toUpperCase()}
        </span>
        <h2 className="flex-1 text-[14px] font-semibold text-ink">{p.name}</h2>
        {saved ? (
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ok" role="status">
            <Check className="size-3.5" /> salvo
          </span>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-x-6">
        <span className="inline-flex items-center gap-2 text-[12px] font-medium text-ink-soft">
          {p.push ? <BellRing className="size-3.5 text-ember" /> : <BellOff className="size-3.5" />} Push no celular
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={p.push}
            aria-label={`Push de ${p.name}`}
            onClick={() => update({ ...p, push: !p.push })}
            className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors ${p.push ? "border-ok/60 bg-ok/25" : "border-line bg-bg/60"}`}
          >
            <span className={`absolute top-0.5 size-[18px] rounded-full transition-all ${p.push ? "left-[22px] bg-ok shadow-[0_0_8px_#38eac1aa]" : "left-0.5 bg-ink-faint"}`} />
          </button>
          <Segmented label={`Gravidade mínima de ${p.name}`} value={p.minSeverity} options={SEVERITY} onChange={(v) => update({ ...p, minSeverity: v })} disabled={!p.push} />
        </div>
        <span className="inline-flex items-center gap-2 text-[12px] font-medium text-ink-soft">
          <Mail className="size-3.5" /> Resumo por e-mail
        </span>
        <Segmented label={`Resumo de ${p.name}`} value={p.emailDigest} options={DIGEST} onChange={(v) => update({ ...p, emailDigest: v })} />
      </div>
    </li>
  );
}

export default function NotificationsPage() {
  const [prefs, setPrefs] = useState<SiteNotificationPref[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<SiteNotificationPref[]>("/api/me/notifications")
      .then(setPrefs)
      .catch(() => setError("Não consegui carregar suas preferências. A API e o banco estão rodando?"));
  }, []);

  return (
    <AppShell active="account">
      <PageHeader eyebrow="Conta" title="Notificações">
        <AccountTabs active="notificacoes" />
      </PageHeader>
      <FormError message={error} />
      <PushDevice />
      <section className="glass max-w-3xl p-5 sm:p-6">
        <p className="mb-4 text-[13px] leading-relaxed text-ink-soft">
          Cada site tem sua regra. Planos free que <span className="text-ink">dormem</span> nunca disparam alerta. Os custos só aparecem no resumo de quem tem permissão para vê-los.
        </p>
        {prefs === null && !error ? (
          <div className="h-48 animate-pulse rounded-[10px] bg-raised/40" />
        ) : prefs?.length ? (
          <ul className="divide-y divide-line">
            {prefs.map((p) => (
              <SiteRow
                key={p.siteId}
                pref={p}
                onSave={async (next) => {
                  try {
                    await api("/api/me/notifications", { method: "PUT", json: { siteId: next.siteId, push: next.push, minSeverity: next.minSeverity, emailDigest: next.emailDigest } });
                  } catch {
                    setError("Não foi possível salvar. Tente de novo.");
                  }
                }}
              />
            ))}
          </ul>
        ) : prefs ? (
          <p className="text-[13px] text-ink-soft">Você ainda não tem sites com notificações.</p>
        ) : null}
      </section>
    </AppShell>
  );
}
