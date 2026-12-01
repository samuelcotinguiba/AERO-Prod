"use client";

import { AnimatePresence, motion } from "motion/react";
import { Check, ShieldCheck, Sparkles, X } from "lucide-react";
import { useState } from "react";
import type { diagnosis as Diagnosis } from "@/lib/mock";

type Decision = "pending" | "approved" | "rejected";

/**
 * Claude's diagnosis for an incident plus a proposed action.
 * Nothing runs until a human approves (phase 5 wires this to ai_actions).
 */
export function ClaudePanel({ d, canApprove = true }: { d: typeof Diagnosis; canApprove?: boolean }) {
  const [decision, setDecision] = useState<Decision>("pending");

  return (
    <section className="glass flex flex-col gap-4 p-5" aria-labelledby="claude-title">
      <header className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-gradient-to-b from-[#ffa286] to-ember text-[#1d0a04] shadow-[inset_0_1px_0_rgb(255_255_255/0.45),0_6px_16px_-6px_rgb(255_120_79/0.6)]">
          <Sparkles className="size-4" strokeWidth={2.25} />
        </span>
        <div className="min-w-0">
          <p className="eyebrow">Diagnóstico · Claude · {d.incidentId}</p>
          <h2 id="claude-title" className="mt-1 text-[15px] font-semibold text-ink">
            {d.title}
          </h2>
          <p className="font-mono text-[11px] text-ink-faint">{d.resource}</p>
        </div>
      </header>

      <p className="text-[13px] leading-relaxed text-ink-soft">{d.summary}</p>

      <ol className="flex flex-col gap-2.5 text-[13px] text-ink">
        {d.steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <span className="mt-px font-mono text-[11px] text-primary">{String(i + 1).padStart(2, "0")}</span>
            <span className="leading-snug">{s}</span>
          </li>
        ))}
      </ol>

      <div className="well mt-auto p-4">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-faint">
          <ShieldCheck className="size-3.5 text-primary" /> Ação proposta · só executa com sua aprovação
        </div>
        <div className="mt-2 text-sm font-semibold text-ink">{d.proposedAction.label}</div>
        <div className="mt-0.5 font-mono text-[11px] text-ink-soft">
          risco {d.proposedAction.risk} · {d.proposedAction.estCost}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {!canApprove ? (
            <motion.p key="no-approve" className="mt-4 text-[12px] leading-relaxed text-ink-faint">
              Só quem pode aprovar ações deste site (um Dono) executa esta sugestão. Você recebe a notificação quando for aprovada.
            </motion.p>
          ) : decision === "pending" ? (
            <motion.div
              key="buttons"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="mt-4 flex flex-wrap gap-2"
            >
              <button type="button" className="btn btn-ember" onClick={() => setDecision("approved")}>
                <Check className="size-4" strokeWidth={2.5} /> Aprovar e executar
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setDecision("rejected")}>
                <X className="size-4" /> Recusar
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="result"
              role="status"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              className="mt-4 flex items-center justify-between gap-2 text-[13px] font-medium"
            >
              <span className={decision === "approved" ? "text-primary" : "text-ink-soft"}>
                {decision === "approved" ? "Aprovada · enviada para execução (demo)" : "Recusada · nada foi alterado"}
              </span>
              <button type="button" className="font-mono text-[11px] text-ink-soft underline underline-offset-2 hover:text-ink" onClick={() => setDecision("pending")}>
                desfazer
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
