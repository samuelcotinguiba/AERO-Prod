import type { HealthStatus } from "@aero/connectors";
import { CircleAlert, CircleCheck, CircleHelp, CircleX, Info, Moon, TriangleAlert, type LucideIcon } from "lucide-react";

/** Status is never color-alone: every state has a color, an icon and a label. */
export const statusMeta: Record<HealthStatus, { label: string; text: string; bg: string; hex: string; icon: LucideIcon }> = {
  healthy: { label: "Saudável", text: "text-ok", bg: "bg-ok", hex: "#38eac1", icon: CircleCheck },
  sleeping: { label: "Dormindo", text: "text-dim", bg: "bg-dim", hex: "#4a7366", icon: Moon },
  degraded: { label: "Atenção", text: "text-warn", bg: "bg-warn", hex: "#eec25e", icon: TriangleAlert },
  down: { label: "Fora do ar", text: "text-danger", bg: "bg-danger", hex: "#ff784f", icon: CircleX },
  unknown: { label: "Sem dados", text: "text-muted", bg: "bg-muted", hex: "#7d8b87", icon: CircleHelp },
};

export function StatusDot({ status, className = "" }: { status: HealthStatus; className?: string }) {
  const m = statusMeta[status];
  return (
    <span
      aria-hidden
      className={`${m.text} ${status === "degraded" || status === "down" ? "pulse-dot" : ""} inline-block size-1.5 shrink-0 rounded-full ${m.bg} ${className}`}
    />
  );
}

/** Colored icon carries the state; the label stays in text ink. */
export function StatusPill({ status }: { status: HealthStatus }) {
  const m = statusMeta[status];
  const Icon = m.icon;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft">
      <Icon className={`size-3.5 ${m.text}`} strokeWidth={2.25} aria-hidden />
      {m.label}
    </span>
  );
}

const sevMeta = {
  critical: { label: "Crítico", icon: CircleAlert, cls: "text-danger" },
  warning: { label: "Atenção", icon: TriangleAlert, cls: "text-warn" },
  info: { label: "Info", icon: Info, cls: "text-ink-faint" },
} as const;

export function Severity({ severity }: { severity: keyof typeof sevMeta }) {
  const m = sevMeta[severity];
  const Icon = m.icon;
  return (
    <span className="inline-flex w-20 shrink-0 items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-ink-soft">
      <Icon className={`size-3.5 ${m.cls}`} strokeWidth={2.25} aria-hidden />
      {m.label}
    </span>
  );
}
