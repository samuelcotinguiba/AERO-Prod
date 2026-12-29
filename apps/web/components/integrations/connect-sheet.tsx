"use client";

import { Check, ChevronDown, LoaderCircle, ShieldCheck, Zap, Moon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Field, FormError, PasswordField } from "@/components/auth/fields";
import { Sheet } from "@/components/sites/sheet";
import { StatusDot } from "@/components/status";
import { ApiError } from "@/lib/api";
import { CLOUD_PROVIDERS, type CloudIntegration, type CloudProvider, type CredentialField, type ProbePreview } from "@/lib/integrations";
import { integrationsApi } from "@/lib/integrations-client";

const message = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.message !== e.code ? e.message : fallback);

/** Small switch, same look as the permission editor. */
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="shrink-0 disabled:cursor-not-allowed disabled:opacity-50">
      <span aria-hidden className={`relative block h-5 w-9 rounded-full border transition-colors ${on ? "border-ok/60 bg-ok/25" : "border-line bg-bg/60"}`}>
        <span className={`absolute top-0.5 size-3.5 rounded-full transition-all ${on ? "left-[18px] bg-ok shadow-[0_0_8px_#38eac1aa]" : "left-0.5 bg-ink-faint"}`} />
      </span>
    </button>
  );
}

/**
 * Connect a provider (or replace the key of an existing connection):
 * instructions → key → "Testar conexão" (lists what the key can see) → pick resources → "Conectar".
 * The key lives only in this form's state and is cleared when the sheet closes.
 */
export function ConnectSheet({
  siteId,
  siteName,
  provider,
  replacing,
  onClose,
  onDone,
}: {
  siteId: string;
  siteName: string;
  provider: CloudProvider | null;
  replacing?: CloudIntegration | null;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const info = provider ? CLOUD_PROVIDERS[provider] : null;
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<ProbePreview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [autoLink, setAutoLink] = useState(true);
  const [howOpen, setHowOpen] = useState(true);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Fresh form every time; the typed key never outlives the sheet.
    setCreds(Object.fromEntries((info?.fields ?? []).map((f) => [f.key, f.initial ?? ""])));
    setName("");
    setPreview(null);
    setPicked(new Set());
    setAutoLink(true);
    setHowOpen(!replacing);
    setError(null);
  }, [provider, replacing, info]);

  if (!info) return null;
  const filled = info.fields.every((f) => (creds[f.key] ?? "").trim());
  const set = (k: string, v: string) => {
    setCreds((c) => ({ ...c, [k]: v }));
    setPreview(null); // a changed key needs a new test
  };

  async function test() {
    setError(null);
    if (!filled) return setError("Preencha todos os campos.");
    setBusy("test");
    try {
      const p = await integrationsApi.test(siteId, info!.id, creds);
      setPreview(p);
      setPicked(new Set(p.resources.map((r) => r.externalId)));
    } catch (e) {
      setError(message(e, "Não foi possível testar agora."));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setError(null);
    if (!preview) return test();
    setBusy("save");
    try {
      if (replacing) {
        await integrationsApi.update(siteId, replacing.id, { credentials: creds });
        onDone("Chave trocada. A próxima coleta já usa a nova.");
      } else {
        const all = autoLink && picked.size === preview.resources.length;
        const r = await integrationsApi.connect(siteId, { provider: info!.id, credentials: creds, name: name.trim() || undefined, link: all ? "all" : [...picked] });
        onDone(`${info!.name} conectada: ${r.linked} de ${r.resources} recursos ligados a ${siteName}. A primeira coleta começa em instantes.`);
      }
      onClose();
    } catch (e) {
      setError(message(e, "Não foi possível salvar."));
    } finally {
      setBusy(null);
    }
  }

  const toggle = (id: string) => setPicked((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  return (
    <Sheet
      open={!!provider}
      onClose={onClose}
      eyebrow={replacing ? `${info.name} · ${replacing.name}` : `${siteName} · conectar`}
      title={replacing ? "Trocar a chave" : `Conectar ${info.name}`}
      footer={
        <div className="flex items-center gap-2">
          <button type="button" className="btn btn-ghost h-11 px-3 text-xs" disabled={!!busy} onClick={test}>
            {busy === "test" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Zap className="size-3.5" />} Testar conexão
          </button>
          <button type="button" className="btn btn-ember ml-auto h-11 px-5 text-sm" disabled={!!busy || !preview || (!replacing && picked.size === 0 && preview.resources.length > 0)} onClick={save}>
            {busy === "save" ? <LoaderCircle className="size-4 animate-spin" /> : null} {replacing ? "Trocar chave" : "Conectar"}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="flex items-start gap-2 text-[12px] text-ink-soft">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>Só leitura. {info.reads} A chave é guardada criptografada e nunca volta para a tela.</span>
        </p>

        {info.sleepNotice ? (
          <div className="flex items-start gap-2.5 rounded-[10px] border border-warn/40 bg-warn/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-ink-soft" role="note">
            <Moon className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <span>{info.sleepNotice}</span>
          </div>
        ) : null}

        <div className="rounded-[12px] border border-line">
          <button
            type="button"
            onClick={() => setHowOpen((o) => !o)}
            aria-expanded={howOpen}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[13px] font-medium text-ink"
          >
            Como criar uma chave só de leitura
            <ChevronDown className={`size-4 text-ink-faint transition-transform ${howOpen ? "rotate-180" : ""}`} />
          </button>
          {howOpen ? (
            <div className="flex flex-col gap-3 border-t border-line px-3.5 py-3">
              <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-[12px] text-ink-soft marker:font-mono marker:text-ink-faint">
                {info.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <div className="flex flex-wrap gap-1.5">
                {info.permissions.map((p) => (
                  <span key={p} className="rounded-full border border-line px-2 py-0.5 font-mono text-[10px] text-ink-soft">
                    {p}
                  </span>
                ))}
              </div>
              {info.note ? <p className="text-[11px] text-ink-faint">{info.note}</p> : null}
            </div>
          ) : null}
        </div>

        <FormError message={error} />

        <CredentialInputs fields={info.fields} creds={creds} set={set} />
        {!replacing ? <Field label="Nome (opcional)" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${info.name} · conta principal`} maxLength={60} /> : null}

        {preview ? (
          <div className="flex flex-col gap-2" role="status">
            <p className="flex items-center gap-2 rounded-[10px] border border-ok/40 px-3 py-2 text-[12px] text-ink">
              <Check className="size-3.5 text-ok" /> Conectou: {preview.account}, {preview.resources.length} {preview.resources.length === 1 ? "recurso" : "recursos"} visíveis.
            </p>
            {preview.warnings.map((w) => (
              <p key={w} className="rounded-[10px] border border-warn/40 px-3 py-2 text-[12px] text-ink-soft">
                {w}
              </p>
            ))}
            {!replacing && preview.resources.length ? (
              <>
                <div className="mt-1 flex items-center justify-between gap-2 px-1">
                  <span className="text-[12px] font-medium text-ink-soft">Fazem parte de {siteName}</span>
                  <button
                    type="button"
                    className="font-mono text-[11px] text-ink-soft hover:text-ink"
                    onClick={() => setPicked(picked.size === preview.resources.length ? new Set() : new Set(preview.resources.map((r) => r.externalId)))}
                  >
                    {picked.size === preview.resources.length ? "nenhum" : "todos"}
                  </button>
                </div>
                <ul className="flex max-h-64 flex-col divide-y divide-line overflow-y-auto rounded-[12px] border border-line">
                  {preview.resources.map((r) => (
                    <li key={r.externalId} className="flex items-center gap-3 px-3 py-2">
                      <StatusDot status={r.status} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-ink">{r.name}</span>
                        <span className="block font-mono text-[10px] text-ink-faint">
                          {r.kindLabel}
                          {r.region ? ` · ${r.region}` : ""}
                        </span>
                      </span>
                      <Switch on={picked.has(r.externalId)} onChange={() => toggle(r.externalId)} label={`${r.name} faz parte de ${siteName}`} />
                    </li>
                  ))}
                </ul>
                <label className="flex items-center gap-3 px-1 text-[12px] text-ink-soft">
                  <span className="flex-1">Ligar a {siteName} os recursos que aparecerem depois</span>
                  <Switch
                    on={autoLink && picked.size === preview.resources.length}
                    disabled={picked.size !== preview.resources.length}
                    onChange={setAutoLink}
                    label="Ligar recursos novos automaticamente"
                  />
                </label>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}

/** The credential fields of a provider (also used for the write key of Claude actions). */
export function CredentialInputs({ fields, creds, set }: { fields: readonly CredentialField[]; creds: Record<string, string>; set: (key: string, value: string) => void }) {
  return (
    <>
      {fields.map((f) =>
      f.multiline ? (
        <MultilineField key={f.key} label={f.label} hint={f.hint} secret={f.secret} value={creds[f.key] ?? ""} placeholder={f.placeholder} onChange={(v) => set(f.key, v)} />
      ) : f.secret ? (
        <PasswordField
          key={f.key}
          label={f.label}
          value={creds[f.key] ?? ""}
          onChange={(e) => set(f.key, e.target.value)}
          placeholder={f.placeholder}
          autoComplete="off"
          spellCheck={false}
          className="h-full w-full min-w-0 bg-transparent font-mono text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
        />
      ) : (
        <Field
          key={f.key}
          label={f.label}
          hint={f.hint ? <span className="font-mono text-[10px] text-ink-faint">{f.hint}</span> : undefined}
          value={creds[f.key] ?? ""}
          onChange={(e) => set(f.key, e.target.value)}
          placeholder={f.placeholder}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          className="h-full w-full min-w-0 bg-transparent font-mono text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
        />
      ),
    )}
    </>
  );
}

/** A key file pasted whole (Oracle's .pem). Secret ones are masked like a password, never spell-checked. */
function MultilineField({ label, hint, secret, value, placeholder, onChange }: { label: string; hint?: string; secret: boolean; value: string; placeholder: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[12px] font-medium text-ink-soft">
          {label}
        </label>
        {hint ? <span className="font-mono text-[10px] text-ink-faint">{hint}</span> : null}
      </div>
      <textarea
        id={id}
        rows={4}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        style={secret && value ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties) : undefined}
        className="well w-full resize-y px-3.5 py-2.5 font-mono text-[12px] leading-snug text-ink placeholder:text-ink-faint focus:border-ember focus:outline-none"
      />
    </div>
  );
}
