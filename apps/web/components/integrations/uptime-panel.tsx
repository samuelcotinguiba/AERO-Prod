"use client";

import { Activity, ChevronDown, Moon, KeyRound, LoaderCircle, Lock, Pencil, Plus, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Field, FormError } from "@/components/auth/fields";
import { Sheet } from "@/components/sites/sheet";
import { StatusDot, statusMeta } from "@/components/status";
import { ApiError, relativeTime } from "@/lib/api";
import { INTERVALS, sleepyHost, type Endpoint } from "@/lib/uptime";
import { uptimeApi, type EndpointInput, type ProbeResult, type SiteUptimeView } from "@/lib/uptime-client";

const fmtPct = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`);
const every = (s: number) => INTERVALS.find((i) => i.value === s)?.label ?? `${s} s`;

/** Tiny latency line for one endpoint (last 24 h, hourly). */
function Spark({ points, status }: { points: Endpoint["spark"]; status: Endpoint["status"] }) {
  const vals = points.map((p) => p.latency).filter((v): v is number => v !== null);
  if (vals.length < 2) return <span className="h-6 w-20" aria-hidden />;
  const max = Math.max(...vals, 1);
  const d = vals.map((v, i) => `${i === 0 ? "M" : "L"}${((i / (vals.length - 1)) * 80).toFixed(1)},${(22 - (v / max) * 20).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 80 24" className="h-6 w-20 shrink-0" aria-hidden>
      <path d={d} fill="none" stroke={statusMeta[status].hex} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" opacity={0.9} />
    </svg>
  );
}

function EndpointRow({ e, canManage, onEdit }: { e: Endpoint; canManage: boolean; onEdit: () => void }) {
  const problem = e.status === "down" || e.status === "degraded";
  return (
    <li className={`flex flex-col gap-2 rounded-[12px] border bg-surface/40 p-3.5 sm:flex-row sm:items-center sm:gap-4 ${problem ? "border-ember/30" : "border-line"}`}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <StatusDot status={e.status} className="mt-1.5" />
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[14px] font-medium text-ink">
            <span className="truncate">{e.name}</span>
            {e.headerNames.length ? <KeyRound className="size-3 shrink-0 text-ink-faint" aria-label="Com cabeçalho de autorização" /> : null}
          </p>
          <p className="truncate font-mono text-[11px] text-ink-faint">{e.url}</p>
          {e.status === "down" && e.lastError ? <p className="mt-1 text-[12px] text-ember">Fora do ar: {e.lastError}</p> : null}
          {e.status === "degraded" ? <p className="mt-1 text-[12px] text-warn">Lento: {e.lastLatencyMs} ms (limite {e.slowMs} ms)</p> : null}
          {e.status === "unknown" ? <p className="mt-1 text-[12px] text-ink-faint">Aguardando a primeira checagem…</p> : null}
        </div>
      </div>
      <div className="flex items-center gap-4 pl-5 sm:pl-0">
        <Spark points={e.spark} status={e.status} />
        <dl className="grid grid-cols-3 gap-4 text-right">
          <div>
            <dt className="eyebrow !text-[9px]">agora</dt>
            <dd className="font-mono text-[12px] text-ink">{e.lastLatencyMs === null ? "—" : `${e.lastLatencyMs} ms`}</dd>
          </div>
          <div>
            <dt className="eyebrow !text-[9px]">24 h</dt>
            <dd className="font-mono text-[12px] text-ink">{fmtPct(e.uptime24h)}</dd>
          </div>
          <div>
            <dt className="eyebrow !text-[9px]">checa</dt>
            <dd className="font-mono text-[12px] text-ink-soft" title={e.lastCheckAt ? `última: ${new Date(e.lastCheckAt).toLocaleString("pt-BR")}` : undefined}>
              {every(e.intervalSec)}
            </dd>
          </div>
        </dl>
        {canManage ? (
          <button type="button" onClick={onEdit} aria-label={`Editar ${e.name}`} className="btn btn-ghost ml-auto size-9 shrink-0 px-0">
            <Pencil className="size-3.5" />
          </button>
        ) : null}
      </div>
    </li>
  );
}

const EMPTY: EndpointInput = { name: "", url: "", intervalSec: 60, expectStatus: 200, timeoutMs: 10_000, slowMs: 1500 };

function EndpointSheet({ siteId, editing, open, onClose, onSaved }: { siteId: string; editing: Endpoint | null; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<EndpointInput>(EMPTY);
  const [headers, setHeaders] = useState<{ name: string; value: string }[]>([]);
  const [replaceHeaders, setReplaceHeaders] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null);
  const [test, setTest] = useState<ProbeResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(editing ? { name: editing.name, url: editing.url, intervalSec: editing.intervalSec, expectStatus: editing.expectStatus, timeoutMs: editing.timeoutMs, slowMs: editing.slowMs } : EMPTY);
    setHeaders([]);
    setReplaceHeaders(!editing?.headerNames.length);
    setAdvanced(false);
    setError(null);
    setTest(null);
  }, [open, editing]);

  const set = <K extends keyof EndpointInput>(k: K, v: EndpointInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  // Free plans that sleep (Render, Heroku Eco): warn before the probe keeps the machine awake.
  const sleepy = sleepyHost(form.url);
  const cleanHeaders = headers.filter((h) => h.name.trim() && h.value);
  const payload = (): EndpointInput => ({ ...form, name: form.name.trim(), url: form.url.trim(), ...(replaceHeaders ? { headers: cleanHeaders } : {}) });
  const fail = (e: unknown, fallback: string) => setError(e instanceof ApiError && e.message && e.message !== e.code ? e.message : fallback);

  async function run(kind: "save" | "test" | "remove") {
    setError(null);
    if (kind !== "remove") {
      if (!form.url.trim()) return setError("Informe o endereço a monitorar.");
      if (kind === "save" && !form.name.trim()) return setError("Dê um nome ao endereço.");
      if (form.slowMs >= form.timeoutMs) return setError("O limite de lentidão precisa ser menor que o tempo máximo.");
    }
    setBusy(kind);
    try {
      if (kind === "test") {
        const { name: _n, ...rest } = payload();
        setTest(await uptimeApi.test(siteId, { ...rest, headers: replaceHeaders ? cleanHeaders : undefined }));
      } else if (kind === "remove") {
        if (!editing || !confirm(`Parar de monitorar "${editing.name}"? O histórico de checagens também será apagado.`)) return;
        await uptimeApi.remove(siteId, editing.id);
        onSaved();
        onClose();
      } else {
        if (editing) await uptimeApi.update(siteId, editing.id, payload());
        else await uptimeApi.create(siteId, payload());
        onSaved();
        onClose();
      }
    } catch (e) {
      fail(e, kind === "test" ? "Não foi possível testar agora." : "Não foi possível salvar.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow="Uptime HTTP"
      title={editing ? "Editar endereço" : "Monitorar um endereço"}
      footer={
        <div className="flex items-center gap-2">
          {editing ? (
            <button type="button" className="btn btn-ghost h-11 px-3 text-xs" disabled={!!busy} onClick={() => run("remove")}>
              <Trash2 className="size-3.5" /> Remover
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost ml-auto h-11 px-3 text-xs" disabled={!!busy} onClick={() => run("test")}>
            {busy === "test" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Zap className="size-3.5" />} Testar
          </button>
          <button type="button" className="btn btn-ember h-11 px-5 text-sm" disabled={!!busy} onClick={() => run("save")}>
            {busy === "save" ? <LoaderCircle className="size-4 animate-spin" /> : null} {editing ? "Salvar" : "Monitorar"}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        <Field label="Nome" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Loja · página inicial" maxLength={60} />
        <Field label="Endereço" type="url" inputMode="url" value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://lojadojoao.com.br" />
        {sleepy ? (
          <div className="flex items-start gap-2.5 rounded-[10px] border border-warn/40 bg-warn/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-ink-soft" role="note">
            <Moon className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <span>
              <b className="text-ink">Este endereço está no {sleepy.name}.</b> No plano free, a máquina desliga sozinha depois de ~{sleepy.minutes} min sem acesso e liga de novo na próxima visita. Checar daqui a cada
              poucos minutos <b className="text-ink">acorda a máquina toda vez</b>: ela nunca dorme e gasta {sleepy.quota}.
              {sleepy.name === "Render" ? (
                <>
                  {" "}
                  Prefira a integração <b className="text-ink">Render</b> em Integrações: ela lê o estado pela API (no ar, dormindo, deploy com falha) sem acessar o site.
                </>
              ) : null}{" "}
              Se o plano for pago (não dorme), pode adicionar normalmente.
            </span>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-ink-soft">Checar a cada</span>
          <div className="segmented w-full [&>button]:flex-1" role="group" aria-label="Intervalo">
            {INTERVALS.map((i) => (
              <button key={i.value} type="button" aria-pressed={form.intervalSec === i.value} onClick={() => set("intervalSec", i.value)}>
                {i.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-ink-faint">Só avisa depois de 2 falhas seguidas, para não alarmar por um soluço da rede.</p>
        </div>

        {test ? (
          <p className={`flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[12px] ${test.status === "down" ? "border-ember/40 text-ember" : test.status === "degraded" ? "border-warn/40 text-warn" : "border-ok/40 text-ink"}`} role="status">
            <StatusDot status={test.status} />
            {test.status === "down" ? `Fora do ar: ${test.error ?? "sem resposta"}` : `${test.status === "degraded" ? "Respondeu, mas lento" : "Respondeu"} em ${test.latencyMs} ms${test.httpStatus ? ` · HTTP ${test.httpStatus}` : ""}`}
          </p>
        ) : null}

        <button type="button" onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced} className="flex items-center gap-1.5 self-start text-[12px] font-medium text-ink-soft hover:text-ink">
          <ChevronDown className={`size-3.5 transition-transform ${advanced ? "rotate-180" : ""}`} /> Opções avançadas
        </button>
        {advanced ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-3 gap-2">
              <Field label="Status esperado" type="number" inputMode="numeric" min={100} max={599} value={form.expectStatus} onChange={(e) => set("expectStatus", Number(e.target.value))} />
              <Field label="Lento (ms)" type="number" inputMode="numeric" min={100} step={100} value={form.slowMs} onChange={(e) => set("slowMs", Number(e.target.value))} />
              <Field label="Tempo máx. (s)" type="number" inputMode="numeric" min={1} max={30} value={form.timeoutMs / 1000} onChange={(e) => set("timeoutMs", Math.round(Number(e.target.value) * 1000))} />
            </div>

            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink-soft">
                <Lock className="size-3" /> Cabeçalhos (opcional)
              </span>
              {editing?.headerNames.length && !replaceHeaders ? (
                <div className="flex items-center gap-2 rounded-[10px] border border-line px-3 py-2 text-[12px] text-ink-soft">
                  <KeyRound className="size-3.5 text-ink-faint" />
                  <span className="flex-1 font-mono">{editing.headerNames.join(", ")}</span>
                  <button type="button" className="text-[12px] font-medium text-ink hover:text-ember" onClick={() => setReplaceHeaders(true)}>
                    Trocar
                  </button>
                </div>
              ) : (
                <>
                  {headers.map((h, i) => (
                    <div key={i} className="grid grid-cols-[1fr_1.4fr_auto] items-center gap-2">
                      <input aria-label="Nome do cabeçalho" value={h.name} placeholder="Authorization" onChange={(e) => setHeaders((hs) => hs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="well h-9 min-w-0 px-3 font-mono text-[12px] text-ink placeholder:text-ink-faint focus:border-ember focus:outline-none" />
                      <input aria-label="Valor do cabeçalho" type="password" autoComplete="off" value={h.value} placeholder="Bearer …" onChange={(e) => setHeaders((hs) => hs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} className="well h-9 min-w-0 px-3 font-mono text-[12px] text-ink placeholder:text-ink-faint focus:border-ember focus:outline-none" />
                      <button type="button" aria-label="Remover cabeçalho" onClick={() => setHeaders((hs) => hs.filter((_, j) => j !== i))} className="btn btn-ghost size-9 px-0">
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                  {headers.length < 5 ? (
                    <button type="button" onClick={() => setHeaders((hs) => [...hs, { name: "", value: "" }])} className="flex items-center gap-1.5 self-start text-[12px] text-ink-soft hover:text-ink">
                      <Plus className="size-3.5" /> Adicionar cabeçalho
                    </button>
                  ) : null}
                </>
              )}
              <p className="text-[11px] text-ink-faint">Os valores são guardados criptografados e nunca aparecem de novo na tela.</p>
            </div>
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}

export function UptimePanel({ siteId, siteName }: { siteId: string; siteName: string }) {
  const [data, setData] = useState<SiteUptimeView | null>(null);
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState<{ open: boolean; editing: Endpoint | null }>({ open: false, editing: null });

  const load = useCallback(() => {
    uptimeApi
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
    // Keep it fresh while the page is open (checks run every 30 s – 5 min).
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  const down = data?.endpoints.filter((e) => e.status === "down").length ?? 0;

  return (
    <section className="glass flex flex-col gap-4 p-4 sm:p-5" aria-labelledby="uptime-title">
      <div className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <p className="eyebrow">Uptime HTTP · {siteName}</p>
          <h2 id="uptime-title" className="mt-1 flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Activity className="size-4 text-primary" /> Endereços monitorados
            {data?.endpoints.length ? <span className="font-mono text-[12px] font-normal text-ink-faint">{data.endpoints.length}</span> : null}
          </h2>
          <p className="mt-1 max-w-xl text-[12px] text-ink-soft">O Aero acessa cada endereço no intervalo escolhido e mede se respondeu, com que status e em quanto tempo.</p>
        </div>
        {data?.canManage ? (
          <button type="button" className="btn btn-iris" onClick={() => setSheet({ open: true, editing: null })}>
            <Plus className="size-4" strokeWidth={2.5} /> Adicionar endereço
          </button>
        ) : null}
      </div>

      {failed && !data ? <p className="px-1 text-[12px] text-ember">Não foi possível carregar os endereços.</p> : null}
      {!data && !failed ? (
        <p className="flex items-center gap-2 px-1 text-[12px] text-ink-faint">
          <LoaderCircle className="size-3.5 animate-spin" /> Carregando…
        </p>
      ) : null}
      {data && !data.endpoints.length ? (
        <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed border-line px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-ink">Nenhum endereço monitorado neste site</p>
          <p className="max-w-sm text-[12px] text-ink-soft">{data.canManage ? "Adicione a página inicial, o checkout ou o /health da sua API." : "Quem gerencia as integrações deste site pode adicionar endereços."}</p>
        </div>
      ) : null}
      {data?.endpoints.length ? (
        <>
          {down ? <p className="px-1 text-[12px] font-medium text-ember">{down === 1 ? "1 endereço fora do ar" : `${down} endereços fora do ar`}</p> : null}
          <ul className="flex flex-col gap-2">
            {data.endpoints.map((e) => (
              <EndpointRow key={e.id} e={e} canManage={data.canManage} onEdit={() => setSheet({ open: true, editing: e })} />
            ))}
          </ul>
          <p className="px-1 font-mono text-[10px] text-ink-faint">atualiza sozinho · última checagem {data.endpoints.some((e) => e.lastCheckAt) ? relativeTime(data.endpoints.map((e) => e.lastCheckAt ?? "").sort().at(-1)!) : "—"}</p>
        </>
      ) : null}

      <EndpointSheet siteId={siteId} editing={sheet.editing} open={sheet.open} onClose={() => setSheet({ open: false, editing: null })} onSaved={load} />
    </section>
  );
}
