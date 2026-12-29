"use client";

import { Check, CircleCheck, Clock, LoaderCircle, Play, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { ApiError, api } from "@/lib/api";
import type { IncidentAction } from "@/lib/incidents-server";

const tz = "America/Sao_Paulo";
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: tz });

/**
 * What Claude suggested doing (Parte 6c). Ember = needs you: a pending suggestion shows Aprovar / Recusar to
 * people with "Aprovar ações"; approving asks once more, showing exactly what will happen. The API checks the
 * permission again and only marks it approved; the worker runs it and this list shows the result.
 */
export function ActionProposals({ actions, canApprove, onChange }: { actions: IncidentAction[]; canApprove: boolean; onChange: (a: IncidentAction) => void }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  if (!actions.length) return null;

  async function decide(a: IncidentAction, decision: "approve" | "reject") {
    setBusy(`${decision}-${a.id}`);
    setError(null);
    try {
      const r = await api<{ action: IncidentAction }>(`/api/me/actions/${a.id}/${decision}`, { method: "POST" });
      onChange(r.action);
      setConfirming(null);
    } catch (e) {
      setError({ id: a.id, message: e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível agora. Tente de novo." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="eyebrow">O Claude sugere</span>
      <ul className="flex flex-col gap-2">
        {actions.map((a) => {
          const pending = a.open;
          const sure = confirming === a.id;
          return (
            <li key={a.id} className={`flex flex-col gap-2 rounded-[12px] border px-3 py-2.5 ${pending ? "border-ember/40 bg-ember/[0.06]" : "border-line"}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-[13px] font-medium text-ink">
                  {a.label} · <span className="font-mono text-[12px]">{a.resource}</span>
                </span>
                <StatusLine a={a} />
              </div>
              <p className="text-[12px] leading-snug text-ink-soft">{a.rationale}</p>

              {a.status === "succeeded" && a.message ? <p className="text-[12px] leading-snug text-ok">{a.message}</p> : null}
              {a.status === "failed" && a.error ? (
                <p role="alert" className="flex items-start gap-1.5 text-[12px] leading-snug text-warn">
                  <TriangleAlert className="mt-px size-3.5 shrink-0" /> {a.error}
                </p>
              ) : null}

              {pending && canApprove ? (
                sure ? (
                  <div className="flex flex-col gap-2 rounded-[10px] border border-ember/30 bg-bg/40 px-3 py-2">
                    <p className="text-[12px] leading-snug text-ink">{a.effect}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="btn btn-ember h-9 px-3 text-xs" disabled={!!busy} onClick={() => decide(a, "approve")}>
                        {busy === `approve-${a.id}` ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Sim, executar agora
                      </button>
                      <button type="button" className="btn btn-ghost h-9 px-3 text-xs" disabled={!!busy} onClick={() => setConfirming(null)}>
                        Voltar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="btn btn-ember h-9 px-3 text-xs" disabled={!!busy} onClick={() => setConfirming(a.id)}>
                      <Check className="size-3.5" /> Aprovar
                    </button>
                    <button type="button" className="btn btn-ghost h-9 px-3 text-xs" disabled={!!busy} onClick={() => decide(a, "reject")}>
                      {busy === `reject-${a.id}` ? <LoaderCircle className="size-3.5 animate-spin" /> : <X className="size-3.5" />} Recusar
                    </button>
                  </div>
                )
              ) : pending ? (
                <p className="text-[11px] text-ink-faint">Esperando alguém com permissão para aprovar ações neste site.</p>
              ) : null}

              {error?.id === a.id ? (
                <p role="alert" className="text-[12px] text-warn">
                  {error.message}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function StatusLine({ a }: { a: IncidentAction }) {
  const who = a.decidedBy ? ` por ${a.decidedBy}` : "";
  if (a.open)
    return (
      <span className="flex items-center gap-1 font-mono text-[11px] text-ember">
        <Clock className="size-3" /> aguardando{a.expiresAt ? ` até ${hhmm(a.expiresAt)}` : ""}
      </span>
    );
  if (a.status === "approved" || a.status === "running")
    return (
      <span role="status" className="flex items-center gap-1 font-mono text-[11px] text-primary">
        <LoaderCircle className="size-3 animate-spin" /> {a.status === "running" ? "executando" : "aprovada"}
        {who}
      </span>
    );
  if (a.status === "succeeded")
    return (
      <span className="flex items-center gap-1 font-mono text-[11px] text-ok">
        <CircleCheck className="size-3" /> feita{who}
      </span>
    );
  const label = a.status === "proposed" ? "expirou sem resposta" : a.statusLabel;
  return (
    <span className={`font-mono text-[11px] ${a.status === "failed" ? "text-warn" : "text-ink-faint"}`}>
      {label}
      {a.status === "rejected" ? who : ""}
    </span>
  );
}
