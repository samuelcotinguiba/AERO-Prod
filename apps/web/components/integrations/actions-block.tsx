"use client";

import { ChevronDown, KeyRound, LoaderCircle, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { FormError } from "@/components/auth/fields";
import { ACTION_CREDENTIAL_HELP, actionsOfProvider, type ActionProvider } from "@aero/connectors/actions/catalog";
import { ApiError } from "@/lib/api";
import { CLOUD_PROVIDERS, type CloudIntegration } from "@/lib/integrations";
import { integrationsApi } from "@/lib/integrations-client";
import { CredentialInputs, Switch } from "./connect-sheet";

/**
 * "Ações do Claude" on a cloud integration (Parte 6c), managers only. Which actions Claude may PROPOSE for
 * this account, and the separate write key used only to run the approved ones. Nothing runs from here.
 */
export function ActionsBlock({ i, siteId, onChanged, notify }: { i: CloudIntegration; siteId: string; onChanged: () => void; notify: (m: string) => void }) {
  const provider = i.provider as ActionProvider;
  const catalog = actionsOfProvider(provider);
  const state = i.actions ?? { configured: false, account: null, allowed: [] };
  // AWS write key: no regions (they come from each instance).
  const fields = CLOUD_PROVIDERS[i.provider].fields.filter((f) => !(i.provider === "aws" && f.key === "regions"));
  const [open, setOpen] = useState(false);
  const [allowed, setAllowed] = useState<string[]>(state.configured ? state.allowed : catalog.map((a) => a.id));
  const [editingKey, setEditingKey] = useState(!state.configured);
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!catalog.length) return null;
  const filled = fields.every((f) => (creds[f.key] ?? "").trim());
  const changed = editingKey ? filled : allowed.slice().sort().join() !== state.allowed.slice().sort().join();

  async function save() {
    setBusy("save");
    setError(null);
    try {
      await integrationsApi.saveActions(siteId, i.id, { ...(editingKey ? { credentials: creds } : {}), allowed });
      setCreds({});
      setEditingKey(false);
      notify(allowed.length ? `${i.name}: o Claude pode sugerir ${allowed.length === 1 ? "1 ação" : `${allowed.length} ações`}.` : `${i.name}: o Claude não sugere ações.`);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível salvar agora. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm(`Apagar a chave de ações de "${i.name}"? O Claude deixa de sugerir ações para esta conta e nada que já foi sugerido poderá ser aprovado.`)) return;
    setBusy("remove");
    try {
      await integrationsApi.removeActions(siteId, i.id);
      setEditingKey(true);
      setAllowed(catalog.map((a) => a.id));
      notify("Chave de ações apagada.");
      onChanged();
    } catch {
      notify("Não foi possível apagar agora. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  const summary = state.configured ? (state.allowed.length ? `${state.allowed.length} de ${catalog.length} ligadas` : "nenhuma ligada") : "desligadas";

  return (
    <div className="rounded-[10px] border border-line">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2.5 text-left">
        <Sparkles className="size-3.5 shrink-0 text-ember" />
        <span className="flex-1 text-[13px] font-medium text-ink">Ações do Claude</span>
        <span className="font-mono text-[11px] text-ink-faint">{summary}</span>
        <ChevronDown className={`size-4 text-ink-faint transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open ? (
        <div className="flex flex-col gap-3 border-t border-line px-3 py-3">
          <p className="flex items-start gap-2 text-[12px] leading-snug text-ink-soft">
            <ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" />
            Num incidente, o Claude pode sugerir uma destas ações. Nada roda sozinho: só depois que alguém com &quot;Aprovar ações&quot; no site tocar em Aprovar. A chave de ações é separada da chave de leitura e fica cifrada.
          </p>

          <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
            {catalog.map((a) => (
              <li key={a.id} className="flex items-start gap-3 px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-ink">{a.label}</span>
                  <span className="block text-[11px] leading-snug text-ink-faint">{a.effect}</span>
                </span>
                <Switch on={allowed.includes(a.id)} onChange={(v) => setAllowed((cur) => (v ? [...cur, a.id] : cur.filter((x) => x !== a.id)))} label={`O Claude pode sugerir: ${a.label}`} disabled={!!busy} />
              </li>
            ))}
          </ul>

          {state.configured && !editingKey ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto flex min-w-0 items-center gap-1.5 text-[12px] text-ink-soft">
                <KeyRound className="size-3.5 shrink-0 text-ok" /> <span className="truncate">{state.account ?? "chave de ações salva"}</span>
              </span>
              <button type="button" className="btn btn-ghost h-9 px-3 text-xs" disabled={!!busy} onClick={() => setEditingKey(true)}>
                <KeyRound className="size-3.5" /> Trocar chave de ações
              </button>
              <button type="button" className="btn btn-ghost h-9 px-3 text-xs" disabled={!!busy} onClick={remove}>
                {busy === "remove" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Apagar
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-[12px] leading-snug text-ink-soft">{ACTION_CREDENTIAL_HELP[provider]}</p>
              <CredentialInputs fields={fields} creds={creds} set={(k, v) => setCreds((c) => ({ ...c, [k]: v }))} />
              {state.configured ? (
                <button type="button" className="self-start font-mono text-[11px] text-ink-soft hover:text-ink" onClick={() => (setEditingKey(false), setCreds({}))}>
                  manter a chave atual
                </button>
              ) : null}
            </div>
          )}

          <FormError message={error} />
          {editingKey || changed ? (
            <button type="button" className="btn btn-ember h-10 self-start px-4 text-[13px]" disabled={!!busy || !changed} onClick={save}>
              {busy === "save" ? <LoaderCircle className="size-4 animate-spin" /> : null}
              {editingKey ? "Conferir e salvar" : "Salvar"}
            </button>
          ) : null}
          {editingKey ? <p className="-mt-1 text-[11px] text-ink-faint">Conferir não muda nada no provedor: o Aero só confirma que a chave funciona.</p> : null}
        </div>
      ) : null}
    </div>
  );
}
