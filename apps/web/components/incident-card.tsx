import { ArrowRight, CircleCheck, CircleDot, Eye, Sparkles, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { Incident } from "@/lib/mock";
import { Severity } from "./status";

const stateMeta: Record<Incident["status"], { label: string; icon: LucideIcon; cls: string }> = {
  open: { label: "Aberto", icon: CircleDot, cls: "text-ember" },
  acknowledged: { label: "Visto", icon: Eye, cls: "text-ink-soft" },
  resolved: { label: "Resolvido", icon: CircleCheck, cls: "text-ok" },
};

const edge: Partial<Record<Incident["severity"], string>> = {
  critical: "bg-ember",
  warning: "bg-warn",
};

/**
 * One incident as a readable box, top to bottom:
 * severity + state → title → what happened → where & since when → next step.
 */
export function IncidentCard({ i, canAsk = true }: { i: Incident; canAsk?: boolean }) {
  const resolved = i.status === "resolved";
  const state = stateMeta[i.status];
  const StateIcon = state.icon;
  const loud = !resolved && i.severity === "critical";

  return (
    <article
      className={`well relative flex flex-col gap-3 p-4 transition-colors ${loud ? "border-ember/30 bg-ember/[0.05]" : ""} ${
        resolved ? "opacity-60" : "hover:border-secondary/40"
      }`}
      aria-labelledby={`${i.id}-title`}
    >
      {!resolved && edge[i.severity] ? (
        <span aria-hidden className={`absolute inset-y-4 -left-px w-[2px] rounded-full ${edge[i.severity]}`} />
      ) : null}

      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Severity severity={i.severity} />
          <span className="font-mono text-[10px] text-ink-faint">{i.id}</span>
        </div>
        <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${i.status === "open" && !loud ? "text-ink-soft" : state.cls}`}>
          <StateIcon className="size-3.5" strokeWidth={2.25} aria-hidden />
          {state.label}
        </span>
      </header>

      <div>
        <h3 id={`${i.id}-title`} className="text-[14px] font-semibold leading-snug text-ink">
          {i.href ? (
            // The whole box is clickable through the title's link (stretched), still one link for screen readers.
            <Link href={i.href} className="after:absolute after:inset-0 after:rounded-[inherit] hover:underline focus-visible:outline-none">
              {i.title}
            </Link>
          ) : (
            i.title
          )}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{i.detail}</p>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line pt-3">
        <div className="min-w-0 font-mono text-[11px] leading-relaxed text-ink-faint">
          {i.site ? <span className="text-ink-soft">{i.site} · </span> : null}
          <span className="text-ink-soft">{i.provider}</span> · {i.resource}
          <br />
          desde {i.startedAt} · {i.duration}
        </div>
        {i.href ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-ink-soft" aria-hidden>
            {i.hasDiagnosis ? <Sparkles className="size-3.5 text-ember" /> : null} Ver detalhes <ArrowRight className="size-3.5" />
          </span>
        ) : resolved || !canAsk ? null : i.hasDiagnosis ? (
          <a href="#" className="inline-flex items-center gap-1.5 text-xs font-medium text-ink hover:underline">
            <Sparkles className="size-3.5 text-ember" aria-hidden /> Ver diagnóstico
            <ArrowRight className="size-3.5" aria-hidden />
          </a>
        ) : (
          <button type="button" className="btn btn-ghost h-8 px-3 text-xs">
            <Sparkles className="size-3.5 text-ember" aria-hidden /> Pedir diagnóstico
          </button>
        )}
      </footer>
    </article>
  );
}
