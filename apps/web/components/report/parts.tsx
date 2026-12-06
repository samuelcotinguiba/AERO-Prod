import type { Activity } from "lucide-react";

/** Pieces shared by the site report and the general report (/relatorio). */

export const tz = "America/Sao_Paulo";
export const day = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: tz });
/** "2 d 7 h", "1 h 25 min", "3 min" (same wording as the API). */
export const minutesPt = (min: number) => {
  if (min < 60) return `${min} min`;
  if (min < 1440) return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
};
export const pctTxt = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
export const intTxt = (v: number | null) => (v === null ? "—" : v.toLocaleString("pt-BR"));
export const money = (v: number, currency = "USD") => {
  const digits = v > 0 && v < 0.01 ? 3 : 2;
  return `${currency === "USD" ? "US$" : currency} ${v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

export function Block({ icon: Icon, title, children, wide = false }: { icon: typeof Activity; title: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <section className={`glass report-block flex min-w-0 flex-col gap-3 p-5 sm:p-6 ${wide ? "lg:col-span-2" : ""}`}>
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
        <Icon className="size-4 text-ember" /> {title}
      </h2>
      {children}
    </section>
  );
}

export function Num({ label, value, hint, children }: { label: string; value: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="eyebrow">{label}</span>
      <span className="text-[24px] font-semibold leading-none tracking-tight text-ink">{value}</span>
      {children}
      {hint ? <span className="text-[11px] text-ink-faint">{hint}</span> : null}
    </div>
  );
}

/**
 * "↑ 12% vs novembro": mint when it got better, amber when worse, faint when flat. `better` says which
 * direction is good (more availability is good; more incidents is not). Never color alone: arrow + text.
 */
export function Delta({ change, better, prevLabel, unit = "%" }: { change: number | null; better: "up" | "down" | "none"; prevLabel: string; unit?: string }) {
  if (change === null) return <span className="text-[11px] text-ink-faint">sem comparação com {prevLabel}</span>;
  const flat = Math.abs(change) < 0.05;
  const good = better === "none" || flat ? null : (change > 0) === (better === "up");
  const cls = good === null ? "text-ink-faint" : good ? "text-ok" : "text-warn";
  const arrow = flat ? "=" : change > 0 ? "↑" : "↓";
  return (
    <span className={`font-mono text-[11px] ${cls}`}>
      {arrow} {flat ? "igual" : `${Math.abs(change).toLocaleString("pt-BR")}${unit}`} vs {prevLabel}
    </span>
  );
}
