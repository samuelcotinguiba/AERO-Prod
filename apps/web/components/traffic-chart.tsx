"use client";

import { useEffect, useState } from "react";
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type TrafficData } from "@/lib/api";
import type { Range, TrafficRow } from "@/lib/mock";

const C = {
  mint: "#b8f3e0",
  teal: "#6e9e9a",
  warn: "#eec25e",
  grid: "#1e2826",
  down: "#FF784F",
  tick: "#6b7a76",
};

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

const fmtReq = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}k` : String(v));
const axisTick = { fill: C.tick, fontSize: 10, fontFamily: "var(--font-geist-mono)" };

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: { value: number | null; payload?: { full?: string } }[]; label?: string; unit: string }) {
  if (!active || !payload?.length || payload[0]!.value === null) return null;
  const v = payload[0]!.value;
  return (
    <div className="rounded-[10px] border border-line bg-surface/95 px-3 py-2 shadow-[0_12px_32px_-12px_black] backdrop-blur-md">
      <div className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">{payload[0]!.payload?.full ?? label}</div>
      <div className="mt-0.5 text-sm font-semibold text-ink">{unit === "ms" ? `${v} ms` : `${v.toLocaleString("pt-BR")} req`}</div>
    </div>
  );
}

function Legend({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="inline-block h-[2px] w-3 rounded-full" style={{ background: color }} aria-hidden />
      <span className="text-xs font-medium text-ink-soft">{label}</span>
      <span className="font-mono text-[11px] text-ink">{value}</span>
    </div>
  );
}

type Row = { label: string; full?: string; requests: number | null; latency: number | null; down?: boolean };

/** Consecutive blocks where something was down → one shaded band each (x = axis labels). */
function downRuns(rows: Row[]): { x1: string; x2: string }[] {
  const out: { x1: string; x2: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i]!.down) continue;
    let j = i;
    while (j + 1 < rows.length && rows[j + 1]!.down) j++;
    out.push({ x1: rows[i]!.label, x2: rows[Math.min(j + 1, rows.length - 1)]!.label });
    i = j;
  }
  return out;
}
const UPTIME = "Uptime HTTP";
const HIDDEN_KEY = "aero.traffic.hidden";


/**
 * Requests + latency. Real data from /api/me/traffic (requests from the connected providers, worst
 * uptime p95); `demo` keeps the sample series for demo mode. Missing hours are gaps, never zeros.
 */
export function TrafficPanel({ demo, siteId }: { demo?: { data: Record<Range, TrafficRow[]>; slo: number }; siteId?: string | null }) {
  const [range, setRange] = useState<Range>("24h");
  const [view, setView] = useState<"chart" | "table">("chart");
  const [real, setReal] = useState<TrafficData | null>(null);
  const [failed, setFailed] = useState(false);
  // Services switched off on this device (everything on by default).
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) ?? "[]");
      if (Array.isArray(saved)) setHidden(new Set(saved.filter((x): x is string => typeof x === "string")));
    } catch {
      /* ignore a broken value */
    }
  }, []);
  const toggle = (name: string) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      window.localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
      return next;
    });
  const animate = !useReducedMotion();

  useEffect(() => {
    if (demo) return;
    let alive = true;
    setFailed(false);
    api<TrafficData>(`/api/me/traffic?range=${range}${siteId ? `&site=${siteId}` : ""}`)
      .then((d) => alive && setReal(d))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [demo, range, siteId]);

  // Requests: an hour without any is 0 (a line on the floor), summed over the services switched on.
  // Latency: no reading isn't 0 ms, so the line just bridges it.
  const available = real?.available ?? [];
  const onSources = available.filter((n) => !hidden.has(n));
  const latencyOn = !hidden.has(UPTIME);
  const rows: Row[] = demo
    ? demo.data[range]
    : (real?.points ?? []).map((p) => ({
        label: p.label,
        full: p.full,
        // 24 h: requests come hourly, so only the block that starts the hour has a value (the line joins them).
        requests: onSources.length && p.reqSlot ? onSources.reduce((a, n) => a + (p.bySource[n] ?? 0), 0) : null,
        latency: latencyOn ? p.latency : null,
        down: latencyOn && p.down,
      }));
  const bands = demo ? [] : downRuns(rows);
  const fine = !demo && range === "24h";
  const perSource = Object.fromEntries(available.map((n) => [n, (real?.points ?? []).reduce((a, p) => a + (p.bySource[n] ?? 0), 0)]));
  const slo = demo ? demo.slo : (real?.slowMs ?? null);
  const hasReq = demo ? true : onSources.length > 0;
  const hasLat = demo ? true : latencyOn && rows.some((r) => r.latency !== null);
  const sourceLine = demo ? "Cloudflare + AWS ALB" : real ? [...onSources, ...(latencyOn && real.endpoints ? [UPTIME] : [])].join(" + ") || "nenhum serviço escolhido" : "carregando…";
  const totalReq = rows.reduce((a, r) => a + (r.requests ?? 0), 0);
  const lats = rows.map((r) => r.latency).filter((v): v is number => v !== null);
  const peakLat = lats.length ? Math.max(...lats) : 0;
  const tickInterval = Math.max(0, Math.ceil(rows.length / 6) - 1);
  // 24 h in 10-min blocks: ticks on round hours every 4 h (and the date at midnight), not on "03:20".
  const hourTicks = range === "24h" && !demo ? rows.map((r) => r.label).filter((l) => /^\d\d\/\d\d$/.test(l) || (/^(\d\d):00$/.test(l) && Number(l.slice(0, 2)) % 4 === 0)) : undefined;
  const loading = !demo && !real && !failed;
  const nothing = !demo && real && !available.length && !real.endpoints;
  const noneChosen = !demo && real && !nothing && !hasReq && !hasLat;
  const chips = demo || !real ? [] : [...available, ...(real.endpoints ? [UPTIME] : [])];

  return (
    <section className="glass flex flex-col p-5" aria-labelledby="traffic-title">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Tráfego · {sourceLine}</p>
          <h2 id="traffic-title" className="mt-1 text-[15px] font-semibold text-ink">
            Requisições e latência
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="segmented" role="group" aria-label="Período">
            {(["24h", "7d", "30d"] as const).map((r) => (
              <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
                {r}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label="Visualização">
            <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>
              gráfico
            </button>
            <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
              tabela
            </button>
          </div>
        </div>
      </header>

      {chips.length ? (
        <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Serviços no gráfico">
          {chips.map((n) => {
            const on = !hidden.has(n);
            const total = perSource[n];
            return (
              <button
                key={n}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(n)}
                title={n === UPTIME ? "Latência dos endereços do Uptime HTTP" : total ? undefined : "Nenhuma requisição registrada no período"}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition-colors ${on ? "border-secondary/50 bg-secondary/10 text-ink" : "border-line text-ink-faint hover:text-ink-soft"}`}
              >
                <span className={`size-1.5 rounded-full ${on ? (n === UPTIME ? "bg-[#6e9e9a]" : "bg-[#b8f3e0]") : "bg-line"}`} aria-hidden />
                {n}
                <span className="font-mono text-[10px] text-ink-faint">{n === UPTIME ? "latência" : fmtReq(total ?? 0)}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {loading ? (
        <div className="mt-5 h-80 animate-pulse rounded-[10px] bg-raised/40" />
      ) : failed ? (
        <p className="mt-5 text-[13px] text-ink-soft">Não consegui carregar o tráfego agora.</p>
      ) : nothing ? (
        <div className="well mt-5 flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <p className="text-[13px] font-medium text-ink">Sem dados de tráfego {range === "24h" ? "nas últimas 24 h" : "no período"}</p>
          <p className="max-w-sm text-[12px] text-ink-soft">
            As requisições vêm do Render, Cloudflare, Supabase e AWS; a latência, do Uptime HTTP. Conecte um deles em Integrações (ou aguarde a primeira coleta).
          </p>
        </div>
      ) : noneChosen ? (
        <p className="mt-5 text-[13px] text-ink-soft">Escolha pelo menos um serviço acima para ver o gráfico.</p>
      ) : view === "chart" ? (
        <div className="mt-5 flex flex-1 flex-col gap-5">
          {hasReq ? (
          <div>
            <Legend color={C.mint} label="Requisições" value={`${fmtReq(totalReq)} no período`} />
            <div className="mt-2 h-40">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={rows} syncId="traffic" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="reqFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor={C.mint} stopOpacity={0.2} />
                      <stop offset="1" stopColor={C.mint} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  {bands.map((b) => (
                    <ReferenceArea key={`r-${b.x1}`} x1={b.x1} x2={b.x2} fill={C.down} fillOpacity={0.16} strokeOpacity={0} ifOverflow="extendDomain" />
                  ))}
                  <XAxis dataKey="label" hide />
                  <YAxis tick={axisTick} tickLine={false} axisLine={false} width={44} tickFormatter={fmtReq} tickCount={4} />
                  <Tooltip cursor={{ stroke: C.teal, strokeOpacity: 0.7 }} content={<ChartTooltip unit="req" />} />
                  <Area
                    type="monotone"
                    dataKey="requests"
                    stroke={C.mint}
                    strokeWidth={2}
                    connectNulls
                    fill="url(#reqFill)"
                    isAnimationActive={animate}
                    activeDot={{ r: 4, fill: C.mint, stroke: "#121a18", strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
          ) : null}

          {hasLat ? (
          <div>
            <Legend
              color={C.teal}
              label={demo ? "Latência p95" : fine ? `Latência · pico a cada 10 min${real?.endpoints ? ` · ${real.endpoints} ${real.endpoints === 1 ? "endereço" : "endereços"}` : ""}` : `Latência p95 · pior endereço${real?.endpoints ? ` de ${real.endpoints}` : ""}`}
              value={`pico ${peakLat} ms${!demo && slo !== null ? ` · lento a partir de ${slo} ms` : ""}${bands.length ? ` · ${bands.length} ${bands.length === 1 ? "queda" : "quedas"} (faixa laranja)` : ""}`}
            />
            <div className="mt-2 h-36">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={rows} syncId="traffic" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  {bands.map((b) => (
                    <ReferenceArea key={`l-${b.x1}`} x1={b.x1} x2={b.x2} fill={C.down} fillOpacity={0.16} strokeOpacity={0} ifOverflow="extendDomain" />
                  ))}
                  <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} interval={hourTicks ? 0 : tickInterval} ticks={hourTicks} />
                  <YAxis
                    tick={axisTick}
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    tickCount={3}
                    domain={[0, (max: number) => Math.ceil((Math.max(max * 1.25, demo ? (slo ?? 0) * 1.15 : 0, 50)) / 50) * 50]}
                  />
                  <Tooltip cursor={{ stroke: C.teal, strokeOpacity: 0.7 }} content={<ChartTooltip unit="ms" />} />
                  {slo !== null && (demo || slo <= peakLat * 1.25) ? (
                    <ReferenceLine
                      y={slo}
                      stroke={C.warn}
                      strokeOpacity={0.5}
                      strokeDasharray="3 3"
                      label={{ value: demo ? `SLO ${slo} ms` : `lento a partir de ${slo} ms`, position: "insideTopLeft", fill: C.warn, fontSize: 10, fontFamily: "var(--font-geist-mono)" }}
                    />
                  ) : null}
                  <Line
                    type="monotone"
                    dataKey="latency"
                    stroke={C.teal}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={animate}
                    activeDot={{ r: 4, fill: C.teal, stroke: "#121a18", strokeWidth: 2 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          ) : null}
        </div>
      ) : (
        <div className="well mt-5 max-h-[372px] flex-1 overflow-auto">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">Requisições e latência p95 por período</caption>
            <thead className="sticky top-0 bg-surface">
              <tr className="eyebrow">
                <th className="px-3 py-2 font-medium">Período</th>
                <th className="px-3 py-2 text-right font-medium">Requisições</th>
                <th className="px-3 py-2 text-right font-medium">Latência p95</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line font-mono tabular-nums">
              {rows.map((r) => (
                <tr key={r.full ?? r.label}>
                  <td className="px-3 py-1.5 text-ink-soft">{r.full ?? r.label}</td>
                  <td className="px-3 py-1.5 text-right text-ink">{r.requests === null ? "—" : r.requests.toLocaleString("pt-BR")}</td>
                  <td className={`px-3 py-1.5 text-right ${r.down ? "text-ember" : slo !== null && r.latency !== null && r.latency > slo ? "text-warn" : "text-ink"}`}>
                    {r.down ? "fora do ar" : r.latency === null ? "—" : `${r.latency} ms`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
