import type { ProviderSummary } from "@/lib/mock";
import { StatusPill, statusMeta } from "./status";

/** Calm when healthy (teal), loud when not (status color). */
function Sparkline({ data, status }: { data: number[]; status: ProviderSummary["status"] }) {
  const w = 120;
  const h = 32;
  const max = Math.max(...data, 1);
  const step = w / (data.length - 1);
  const pts = data.map((v, i) => [i * step, h - 2 - (v / max) * (h - 4)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const calm = status === "healthy" || status === "sleeping";
  const color = status === "healthy" ? "#6e9e9a" : statusMeta[status].hex; // sleeping → unlit mint
  const id = `spark-${status}-${data.length}-${data[0]}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-8 w-full" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity={calm ? 0.14 : 0.22} />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function ProviderCard({ p }: { p: ProviderSummary }) {
  const problem = p.status === "degraded" || p.status === "down";
  return (
    <a
      href={p.href ?? "#"}
      className="glass group flex flex-col gap-3 p-4 transition-colors duration-200 hover:border-secondary/40"
      aria-label={`${p.name}: ${statusMeta[p.status].label}. ${p.headline}`}
    >
      {/* status edge: only problems get a colored rule */}
      {problem ? <span aria-hidden className={`absolute inset-y-5 -left-px w-[2px] rounded-full ${statusMeta[p.status].bg}`} /> : null}
      <div className="flex items-center gap-3">
        <span className="tile flex size-9 shrink-0 items-center justify-center font-mono text-[11px] font-semibold text-ink-soft">
          {p.monogram}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-ink">{p.name}</div>
          <div className="truncate font-mono text-[11px] text-ink-faint">{p.resources} {p.resources === 1 ? "recurso" : "recursos"}</div>
        </div>
        <StatusPill status={p.status} />
      </div>
      <Sparkline data={p.spark} status={p.status} />
      <div className="flex items-baseline justify-between gap-3">
        <span className={`min-w-0 truncate text-xs ${problem ? "text-ink" : "text-ink-soft"}`} title={p.headline}>
          {p.headline}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-ink-faint">{p.region}</span>
      </div>
      {p.note ? <div className="-mt-1.5 font-mono text-[10px] leading-snug text-ink-faint">{p.note}</div> : null}
    </a>
  );
}
