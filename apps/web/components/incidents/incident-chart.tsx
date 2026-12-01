"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { withGaps } from "@/lib/chart-gaps";
import type { IncidentDetail } from "@/lib/incidents-server";

// Arctic Terminal: the series is Mint (the system), the incident window is Ember (what needs you).
const C = { mint: "#b8f3e0", ember: "#ff784f", warn: "#eec25e", grid: "#1e2826", tick: "#6b7a76" };
const tz = "America/Sao_Paulo";
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
const full = (ms: number) => new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: tz });
const axisTick = { fill: C.tick, fontSize: 10, fontFamily: "var(--font-geist-mono)" };

function fmt(v: number, unit: string) {
  const n = v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  return unit === "%" ? `${n}%` : unit ? `${n} ${unit}` : n;
}

export type ChartData = NonNullable<IncidentDetail["chart"]>;

/**
 * A metric over time. With `openedAt` (an incident page): before → during → after, the incident window
 * shaded in Ember and the rule's limit. Without it (a resource page): just the series.
 */
export function IncidentChart({ chart, openedAt = null, resolvedAt = null, id = "chart" }: { chart: ChartData; openedAt?: string | null; resolvedAt?: string | null; id?: string }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const data = chart.points.map((p) => ({ t: new Date(p.ts).getTime(), v: p.value }));
  const series = withGaps(data);
  const end = new Date(chart.end).getTime();
  const opened = openedAt ? new Date(openedAt).getTime() : null;
  // Start where the data (or the incident) starts: a window with only a few recent samples stays readable.
  const firstData = data.length ? data[0]!.t : Infinity;
  const start = Math.max(new Date(chart.start).getTime(), Math.min(firstData, opened ?? Infinity) - 5 * 60_000);
  const from = opened === null ? null : Math.max(start, opened);
  const to = Math.min(end, resolvedAt ? new Date(resolvedAt).getTime() : end);
  const inBand = (t: number) => from !== null && t >= from && t <= to;

  return (
    <section className="glass flex flex-col gap-3 p-4 sm:p-5" aria-labelledby={`${id}-title`}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id={`${id}-title`} className="text-[15px] font-semibold text-ink">
            {chart.label}
          </h2>
          <p className="font-mono text-[11px] text-ink-faint">
            {full(start)} → {full(end)}
            {from !== null ? " · faixa laranja = durante o incidente" : ""}
          </p>
        </div>
        {data.length && !chart.hidden ? (
          <div className="segmented" role="group" aria-label="Visualização">
            <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>
              Gráfico
            </button>
            <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
              Números
            </button>
          </div>
        ) : null}
      </header>

      {chart.hidden ? (
        <p className="text-[13px] text-ink-soft">Você não tem permissão para ver métricas deste site.</p>
      ) : !data.length ? (
        <p className="text-[13px] text-ink-soft">Nenhuma medida neste período. Alguns provedores mandam números só por hora fechada, e medidas com mais de 7 dias já foram resumidas.</p>
      ) : view === "table" ? (
        <div className="max-h-72 overflow-auto rounded-[10px] border border-line">
          <table className="w-full text-left text-[12px]">
            <caption className="sr-only">{chart.label} por horário</caption>
            <thead className="sticky top-0 bg-surface font-mono text-[10px] uppercase tracking-wider text-ink-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Horário</th>
                <th className="px-3 py-2 text-right font-medium">{chart.label}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((d) => (
                <tr key={d.t} className={inBand(d.t) ? "bg-ember/[0.06]" : ""}>
                  <td className="px-3 py-1.5 font-mono text-ink-soft">{full(d.t)}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-ink">{fmt(d.v, chart.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-56 w-full" role="img" aria-label={`${chart.label}: ${data.length} medidas${from !== null ? `; o incidente vai de ${hhmm(from)} a ${hhmm(to)}` : ""}`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 8, right: 20, bottom: 0, left: -12 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="t" type="number" scale="time" domain={[start, end]} tickFormatter={hhmm} tick={axisTick} tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis domain={chart.unit === "%" ? [0, 100] : [0, "auto"]} tick={axisTick} tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => fmt(v, chart.unit === "%" ? "%" : "")} />
              {from !== null ? <ReferenceArea x1={from} x2={to} fill={C.ember} fillOpacity={0.1} stroke={C.ember} strokeOpacity={0.35} strokeDasharray="3 3" ifOverflow="hidden" /> : null}
              {chart.threshold !== null ? (
                <ReferenceLine y={chart.threshold} stroke={C.warn} strokeDasharray="4 4" label={{ value: `limite ${fmt(chart.threshold, chart.unit)}`, fill: C.warn, fontSize: 10, position: "insideTopRight" }} />
              ) : null}
              <Tooltip
                cursor={{ stroke: C.tick, strokeDasharray: "3 3" }}
                content={({ active, payload }) =>
                  active && payload?.length && payload[0]!.value !== null && payload[0]!.value !== undefined ? (
                    <div className="rounded-[10px] border border-line bg-surface/95 px-3 py-2 shadow-[0_12px_32px_-12px_black] backdrop-blur-md">
                      <div className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">{full(Number(payload[0]!.payload.t))}</div>
                      <div className="mt-0.5 text-sm font-semibold text-ink">{fmt(Number(payload[0]!.value), chart.unit)}</div>
                    </div>
                  ) : null
                }
              />
              <Line type={chart.metric === "http.up" ? "stepAfter" : "monotone"} dataKey="v" stroke={C.mint} strokeWidth={2} dot={data.length < 30 ? { r: 4, fill: C.mint, stroke: "#121a18", strokeWidth: 2 } : false} activeDot={{ r: 5, stroke: "#121a18", strokeWidth: 2 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
