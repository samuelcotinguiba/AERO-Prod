"use client";

import { Cloud, KeyRound, LoaderCircle, Plus, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { StatusDot, StatusPill } from "@/components/status";
import { ApiError, relativeTime } from "@/lib/api";
import { CLOUD_PROVIDERS, POLL_CHOICES, fmtMoney, pollEstimate, pollPhrase, type CloudIntegration, type CloudProvider, type SiteIntegrationsView } from "@/lib/integrations";
import { integrationsApi } from "@/lib/integrations-client";
import { ActionsBlock } from "./actions-block";
import { ConnectSheet, Switch } from "./connect-sheet";

const SOON = [
  { id: "azure", name: "Azure", monogram: "AZ" },
  { id: "mongodb-atlas", name: "MongoDB Atlas", monogram: "MD" },
] as const;
const SHOWN = 8;

/** What a faster poll changes, per provider (status sooner; metrics keep their own pace). */
const POLL_HINT: Record<CloudProvider, string> = {
  aws: "Mais rápido só atualiza o estado antes: as métricas do CloudWatch chegam em blocos de 5 min e o custo de leitura não aumenta.",
  cloudflare: "Mais rápido só atualiza o estado antes: o tráfego e o R2 chegam por hora fechada.",
  supabase: "Mais rápido avisa antes se um serviço do projeto cair; as requisições chegam por hora.",
  render: "Mais rápido avisa antes de queda e de deploy que falhou. Não acorda o serviço: o Aero só fala com a API do Render.",
  oracle: "Mais rápido só atualiza o estado antes: as métricas chegam em blocos de 5 min, e o Monitoring é grátis no Always Free.",
};

function IntegrationBlock({
  i,
  siteId,
  siteName,
  canViewCosts,
  onChanged,
  onReplace,
  notify,
}: {
  i: CloudIntegration;
  siteId: string;
  siteName: string;
  canViewCosts: boolean;
  onChanged: () => void;
  onReplace: () => void;
  notify: (m: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const info = CLOUD_PROVIDERS[i.provider];
  const failing = i.failing && !!i.lastError;
  const linked = i.resources.filter((r) => r.linked).length;
  const list = all ? i.resources : i.resources.slice(0, SHOWN);

  async function act(kind: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(kind);
    try {
      await fn();
      if (done) notify(done);
      onChanged();
    } catch (e) {
      notify(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível agora. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }
  const toggle = (id: string) => {
    const next = i.resources.filter((r) => (r.id === id ? !r.linked : r.linked)).map((r) => r.id);
    act(`link-${id}`, () => integrationsApi.links(siteId, i.id, next));
  };

  return (
    <li className={`flex flex-col gap-3 rounded-[12px] border bg-surface/40 p-3.5 ${failing ? "border-ember/40" : "border-line"}`}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="tile flex size-9 shrink-0 items-center justify-center font-mono text-[11px] font-semibold text-ink-soft">{info.monogram}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium text-ink">{i.name}</p>
          <p className="truncate font-mono text-[11px] text-ink-faint">
            {i.lastSyncAt ? `coletado ${relativeTime(i.lastSyncAt)}` : "primeira coleta em andamento…"} · {pollPhrase(i.pollIntervalSec)}
            {i.manageable ? ` · ${linked}/${i.resources.length} neste site` : ""}
          </p>
        </div>
        <StatusPill status={i.status} />
      </div>

      {failing ? (
        <p className="flex items-start gap-2 rounded-[10px] border border-ember/30 bg-ember/[0.07] px-3 py-2 text-[12px] text-ink" role="alert">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-ember" /> {i.lastError}
        </p>
      ) : i.lastError ? (
        <p className="flex items-start gap-2 rounded-[10px] border border-warn/30 px-3 py-2 text-[12px] text-ink-soft">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" /> {i.lastError.split(" · ").join(" ")}
        </p>
      ) : null}

      {canViewCosts && i.cost ? (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-[10px] border border-line px-3 py-2">
          <span className="eyebrow !text-[9px]">custo do mês</span>
          <span className="font-mono text-[13px] text-ink">{fmtMoney(i.cost.monthToDate, i.cost.currency)}</span>
          {i.cost.forecast !== null ? <span className="font-mono text-[11px] text-ink-soft">previsão {fmtMoney(i.cost.forecast, i.cost.currency)}</span> : null}
          <span className="w-full truncate text-[11px] text-ink-faint">
            {i.cost.byService
              .slice(0, 3)
              .map((s) => `${s.name.replace(/^Amazon |^AWS /, "")} ${fmtMoney(s.amount, i.cost!.currency)}`)
              .join(" · ") || "sem gastos ainda"}
          </span>
        </div>
      ) : null}

      {i.resources.length ? (
        <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
          {list.map((r) => (
            <li key={r.id} className={`flex items-center gap-3 px-3 py-2 ${r.missing ? "opacity-60" : ""}`}>
              <StatusDot status={r.status} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink">{r.name}</span>
                <span className="block truncate font-mono text-[10px] text-ink-faint">
                  {r.kindLabel}
                  {r.region && r.region !== "global" ? ` · ${r.region}` : ""}
                  {r.detail ? ` · ${r.detail}` : ""}
                </span>
              </span>
              {i.manageable && r.missing ? (
                <button
                  type="button"
                  className="btn btn-ghost h-8 px-2.5 text-[11px]"
                  disabled={!!busy}
                  onClick={() =>
                    confirm(`Remover "${r.name}" do Aero? Ele não existe mais no provedor; o histórico de métricas dele também sai.`) &&
                    act(`rm-${r.id}`, () => integrationsApi.removeResource(siteId, i.id, r.id), `${r.name} removido.`)
                  }
                >
                  {busy === `rm-${r.id}` ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Remover
                </button>
              ) : i.manageable ? (
                busy === `link-${r.id}` ? (
                  <LoaderCircle className="size-4 animate-spin text-ink-faint" />
                ) : (
                  <Switch on={r.linked} onChange={() => toggle(r.id)} label={`${r.name} faz parte de ${siteName}`} disabled={!!busy} />
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-1 text-[12px] text-ink-faint">{i.lastSyncAt ? "Nenhum recurso encontrado com esta chave." : "Procurando recursos…"}</p>
      )}
      {i.resources.length > SHOWN ? (
        <button type="button" className="self-start font-mono text-[11px] text-ink-soft hover:text-ink" onClick={() => setAll((a) => !a)}>
          {all ? "mostrar menos" : `ver todos (${i.resources.length})`}
        </button>
      ) : null}

      {i.manageable ? (
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-wrap items-center gap-2 text-[12px] text-ink-soft">
            Coletar
            <select
              value={i.pollIntervalSec}
              disabled={!!busy}
              aria-label={`Intervalo de coleta de ${i.name}`}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v !== i.pollIntervalSec) act("poll", () => integrationsApi.update(siteId, i.id, { pollIntervalSec: v }), `${i.name}: ${pollPhrase(v)}.`);
              }}
              className="min-w-0 max-w-full rounded-[8px] border border-line bg-bg px-2 py-1.5 font-mono text-[12px] text-ink [color-scheme:dark]"
            >
              {POLL_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.value === 0 ? "manual (só no Coletar agora)" : `a cada ${c.label}`} · {pollEstimate(i.provider, c.value, i.usage).short}
                </option>
              ))}
            </select>
          </label>
          <ul className="flex flex-col gap-0.5 text-[11px] text-ink-faint">
            {pollEstimate(i.provider, i.pollIntervalSec, i.usage).lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
            {i.pollIntervalSec === 0 ? <li>Manual: nada é lido sozinho e não há alertas desta conta até você tocar em Coletar agora. Cada coleta busca até as últimas 24 h de métricas.</li> : null}
          </ul>
          <p className="text-[11px] text-ink-faint">{POLL_HINT[i.provider]}</p>
        </div>
      ) : null}

      {i.manageable && i.actions ? <ActionsBlock i={i} siteId={siteId} onChanged={onChanged} notify={notify} /> : null}

      {i.manageable ? (
        <div className="flex flex-wrap items-center gap-2">
          {i.connectedHere ? (
            <label className="mr-auto flex items-center gap-2 text-[12px] text-ink-soft">
              <Switch on={i.autoLink} onChange={(v) => act("auto", () => integrationsApi.update(siteId, i.id, { autoLink: v }))} label="Ligar recursos novos a este site" disabled={!!busy} />
              Recursos novos entram neste site
            </label>
          ) : (
            <span className="mr-auto text-[11px] text-ink-faint">Conectada em outro site</span>
          )}
          <button
            type="button"
            className="btn btn-ghost h-9 px-3 text-xs"
            disabled={!!busy}
            onClick={() => act("sync", () => integrationsApi.sync(siteId, i.id), "Coleta pedida. Os números aparecem em até 1 minuto.")}
          >
            {busy === "sync" ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Coletar agora
          </button>
          <button type="button" className="btn btn-ghost h-9 px-3 text-xs" disabled={!!busy} onClick={onReplace}>
            <KeyRound className="size-3.5" /> Trocar chave
          </button>
          <button
            type="button"
            className="btn btn-ghost h-9 px-3 text-xs"
            disabled={!!busy}
            onClick={() =>
              confirm(`Desconectar "${i.name}"? A chave é apagada e o histórico de métricas destes recursos também.`) &&
              act("remove", () => integrationsApi.remove(siteId, i.id), `${i.name} desconectada.`)
            }
          >
            <Trash2 className="size-3.5" /> Desconectar
          </button>
        </div>
      ) : null}
    </li>
  );
}

/** Provider tiles + connected clouds for one site. */
export function CloudPanel({ siteId, siteName }: { siteId: string; siteName: string }) {
  const [data, setData] = useState<SiteIntegrationsView | null>(null);
  const [failed, setFailed] = useState(false);
  const [connect, setConnect] = useState<{ provider: CloudProvider; replacing: CloudIntegration | null } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    integrationsApi
      .list(siteId)
      .then((d) => {
        setData(d);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [siteId]);

  useEffect(() => {
    setData(null);
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const count = (p: CloudProvider) => data?.integrations.filter((i) => i.provider === p).length ?? 0;

  return (
    <>
      <section aria-label="Provedores" className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        <a href="#uptime-title" className="tile flex w-44 shrink-0 snap-start items-center gap-2.5 p-3 hover:border-secondary/40">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] border border-line font-mono text-[11px] font-semibold text-ink-soft">UP</span>
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-ink">Uptime HTTP</span>
            <span className="block font-mono text-[10px] text-ok">Disponível</span>
          </span>
        </a>
        {(Object.keys(CLOUD_PROVIDERS) as CloudProvider[]).map((p) => {
          const info = CLOUD_PROVIDERS[p];
          const n = count(p);
          const can = !!data?.canManage;
          return (
            <button
              key={p}
              type="button"
              disabled={!can}
              onClick={() => setConnect({ provider: p, replacing: null })}
              className="tile flex w-44 shrink-0 snap-start items-center gap-2.5 p-3 text-left enabled:hover:border-ember/50 disabled:cursor-default"
              aria-label={`${info.name}: ${n ? `${n} conectada${n > 1 ? "s" : ""}` : can ? "conectar" : "não conectada"}`}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] border border-line font-mono text-[11px] font-semibold text-ink-soft">{info.monogram}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-ink">{info.name}</span>
                <span className={`block font-mono text-[10px] ${n ? "text-ok" : "text-ink-faint"}`}>{n ? `${n} conectada${n > 1 ? "s" : ""}` : can ? "Conectar" : "Não conectada"}</span>
              </span>
              {can ? <Plus className="size-3.5 shrink-0 text-ink-faint" /> : null}
            </button>
          );
        })}
        {SOON.map((p) => (
          <div key={p.id} className="tile flex w-44 shrink-0 snap-start items-center gap-2.5 p-3 opacity-55" aria-label={`${p.name}: em breve`}>
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] border border-line font-mono text-[11px] font-semibold text-ink-soft">{p.monogram}</span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium text-ink">{p.name}</span>
              <span className="block font-mono text-[10px] text-ink-faint">Em breve</span>
            </span>
          </div>
        ))}
      </section>

      {toast ? (
        <p role="status" className="glass px-4 py-3 text-[13px] text-ink">
          {toast}
        </p>
      ) : null}

      {failed && !data ? <p className="px-1 text-[12px] text-ember">Não foi possível carregar as integrações.</p> : null}
      {!data && !failed ? (
        <p className="flex items-center gap-2 px-1 text-[12px] text-ink-faint">
          <LoaderCircle className="size-3.5 animate-spin" /> Carregando integrações…
        </p>
      ) : null}

      {data && (data.integrations.length || data.canManage) ? (
        <section className="glass flex flex-col gap-4 p-4 sm:p-5" aria-labelledby="cloud-title">
          <div className="px-1">
            <p className="eyebrow">Nuvens · {siteName}</p>
            <h2 id="cloud-title" className="mt-1 flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Cloud className="size-4 text-primary" /> Contas conectadas
              {data.integrations.length ? <span className="font-mono text-[12px] font-normal text-ink-faint">{data.integrations.length}</span> : null}
            </h2>
            <p className="mt-1 max-w-xl text-[12px] text-ink-soft">Só leitura. Escolha quais recursos de cada conta fazem parte deste site: quem você convidar vê só esses.</p>
          </div>
          {data.integrations.length ? (
            <ul className="flex flex-col gap-3">
              {data.integrations.map((i) => (
                <IntegrationBlock
                  key={i.id}
                  i={i}
                  siteId={siteId}
                  siteName={siteName}
                  canViewCosts={data.canViewCosts}
                  onChanged={load}
                  notify={setToast}
                  onReplace={() => setConnect({ provider: i.provider, replacing: i })}
                />
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed border-line px-4 py-8 text-center">
              <p className="text-[13px] font-medium text-ink">Nenhuma nuvem conectada a este site</p>
              <p className="max-w-sm text-[12px] text-ink-soft">Toque em AWS, Cloudflare ou Supabase acima e cole uma chave só de leitura.</p>
            </div>
          )}
        </section>
      ) : null}

      <ConnectSheet
        siteId={siteId}
        siteName={siteName}
        provider={connect?.provider ?? null}
        replacing={connect?.replacing}
        onClose={() => setConnect(null)}
        onDone={(m) => {
          setToast(m);
          load();
        }}
      />
    </>
  );
}
