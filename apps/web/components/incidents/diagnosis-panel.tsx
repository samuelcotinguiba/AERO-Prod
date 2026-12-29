"use client";

import { ArrowRight, ChevronDown, CircleAlert, CircleCheck, ExternalLink, Gauge, HelpCircle, LoaderCircle, RotateCw, Sparkles, TerminalSquare, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { CopyBox, clientName } from "@/components/claude/shared";
import type { IncidentAction, IncidentDetail, IncidentDiagnosis } from "@/lib/incidents-server";
import { ActionProposals } from "./action-proposals";

const CONFIDENCE: Record<"low" | "medium" | "high", { label: string; cls: string }> = {
  low: { label: "confiança baixa", cls: "text-warn" },
  medium: { label: "confiança média", cls: "text-ink-soft" },
  high: { label: "confiança alta", cls: "text-ok" },
};
const MODEL: Record<string, string> = {
  "claude-opus-5-5": "Opus 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
  "claude-haiku-5-5": "Haiku 5.5",
};
const KIND: Record<"metric" | "event" | "doc", string> = {
  metric: "métrica",
  event: "evento",
  doc: "documentação",
};
const tz = "America/Sao_Paulo";
const at = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });
const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: v > 0 && v < 0.01 ? 3 : 2, maximumFractionDigits: v > 0 && v < 0.01 ? 3 : 2 })}`;
const host = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname.length > 1 ? u.pathname : ""}`;
  } catch {
    return url;
  }
};

/**
 * Claude's diagnosis on the incident page (Parte 6a). Asking queues it on the API; while it is queued or
 * running the panel polls every 3 s. Sources the backend could not verify are shown as such, in amber.
 * Automatic diagnoses (Parte 6b) say so, and a reused answer links to the incident it came from.
 * Parte 6c: actions Claude proposed show below, with Aprovar / Recusar; the panel also polls while one runs.
 * Two ways to ask, by the person's choice in Conta → Claude: "Diagnosticar com Claude" (API key, Aero calls
 * Claude) and/or "Pela assinatura" (a ready command for Claude Code; Claude saves with submit_diagnosis and the
 * panel polls until the new diagnosis arrives). "Só assinatura" hides everything about the API, and vice versa.
 */
export function DiagnosisPanel({
  incidentId,
  initial,
  canAsk,
  initialActions = [],
  canApprove = false,
  claude = { mode: null, hasKey: false },
}: {
  incidentId: string;
  initial: IncidentDiagnosis | null;
  canAsk: boolean;
  initialActions?: IncidentAction[];
  canApprove?: boolean;
  claude?: IncidentDetail["claude"];
}) {
  // Not chosen yet = both ways offered (nothing is blocked until the person chooses).
  const viaApi = claude.mode !== "subscription";
  const viaSub = claude.mode !== "api";
  const [subOpen, setSubOpen] = useState(false);
  const [d, setD] = useState<IncidentDiagnosis | null>(initial);
  const [actions, setActions] = useState<IncidentAction[]>(initialActions);
  const acting = actions.some((a) => a.status === "approved" || a.status === "running");
  const [error, setError] = useState<{ message: string; code: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const live = d?.status === "queued" || d?.status === "running";

  // Waiting for Claude Code to save: look for a newer diagnosis every 4 s while the box is open.
  useEffect(() => {
    if (!subOpen) return;
    const since = d?.id ?? null;
    const t = setInterval(async () => {
      try {
        const r = await api<{
          diagnosis: IncidentDiagnosis | null;
          actions?: IncidentAction[];
        }>(`/api/me/incidents/${incidentId}/diagnosis`);
        if (r.diagnosis && r.diagnosis.id !== since) {
          setD(r.diagnosis);
          if (r.actions) setActions(r.actions);
          setSubOpen(false);
        }
      } catch {
        /* keep waiting */
      }
    }, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subOpen, incidentId]);

  useEffect(() => {
    if (!live && !acting) return;
    const t = setInterval(async () => {
      try {
        const r = await api<{
          diagnosis: IncidentDiagnosis | null;
          actions?: IncidentAction[];
        }>(`/api/me/incidents/${incidentId}/diagnosis`);
        setD(r.diagnosis);
        if (r.actions) setActions(r.actions);
      } catch {
        /* keep polling; a blip should not clear the panel */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [live, acting, incidentId]);

  async function ask() {
    setAsking(true);
    setError(null);
    try {
      const r = await api<{ diagnosis: IncidentDiagnosis }>(`/api/me/incidents/${incidentId}/diagnose`, { method: "POST" });
      setD(r.diagnosis);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? {
              message: e.message !== e.code ? e.message : "Não foi possível pedir agora.",
              code: e.code,
            }
          : { message: "Não foi possível pedir agora.", code: "" },
      );
    } finally {
      setAsking(false);
    }
  }

  const r = d?.status === "done" ? d.result : null;
  const conf = r ? CONFIDENCE[r.confidence] : null;

  return (
    <section className="glass flex min-w-0 flex-col gap-3 p-4 sm:p-5" aria-labelledby="ai-title" aria-busy={live}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ai-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <Sparkles className="size-4 text-ember" /> Diagnóstico do Claude
        </h2>
        {conf ? <span className={`font-mono text-[11px] ${conf.cls}`}>{conf.label}</span> : null}
      </div>

      {live ? (
        <p role="status" className="flex items-center gap-2 text-[13px] text-ink-soft">
          <LoaderCircle className="size-4 animate-spin text-primary" />
          {d!.status === "queued" ? (d!.kind === "auto" ? "Diagnóstico automático na fila…" : "Na fila…") : "O Claude está lendo o incidente e a documentação oficial…"}
        </p>
      ) : r ? (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] leading-relaxed text-ink">{r.summary}</p>
          {r.probableCause ? (
            <p className="text-[13px] leading-relaxed text-ink-soft">
              <span className="font-medium text-ink">Causa provável:</span> {r.probableCause}
            </p>
          ) : null}
          {r.confidenceLowered ? (
            <p className="flex items-start gap-1.5 text-[12px] leading-snug text-warn">
              <TriangleAlert className="mt-px size-3.5 shrink-0" /> Confiança rebaixada: há fonte que o Aero não conseguiu confirmar.
            </p>
          ) : null}

          {r.steps.length ? (
            <ol className="flex flex-col gap-2 text-[13px] text-ink">
              {r.steps.map((s, i) => (
                <li key={i} className="flex gap-3">
                  <span className="mt-px font-mono text-[11px] text-primary">{String(i + 1).padStart(2, "0")}</span>
                  <span className="leading-snug">{s}</span>
                </li>
              ))}
            </ol>
          ) : null}

          {r.evidence.length ? (
            <details className="well px-3 py-2 text-[12px]">
              <summary className="cursor-pointer font-medium text-ink-soft">Evidências ({r.evidence.length})</summary>
              <ul className="mt-2 flex flex-col gap-1.5">
                {r.evidence.map((e, i) => (
                  <li key={i} className="leading-snug text-ink-soft">
                    <span className="font-mono text-[10px] text-ink-faint">{KIND[e.kind]} · </span>
                    <span className="break-all font-mono text-[11px] text-ink">{e.kind === "doc" ? host(e.ref) : e.ref}</span>
                    {e.verified === false ? <span className="text-warn"> · não verificada</span> : null}
                    <span className="block">{e.note}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          {r.sources.length ? (
            <div className="flex flex-col gap-1">
              <span className="eyebrow">Fontes</span>
              <ul className="flex flex-col gap-1">
                {r.sources.map((s) => (
                  <li key={s.url} className="flex min-w-0 items-center gap-1.5 text-[12px]">
                    {s.verified ? <CircleCheck className="size-3.5 shrink-0 text-ok" aria-label="verificada" /> : <CircleAlert className="size-3.5 shrink-0 text-warn" aria-label="não verificada" />}
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-ink-soft underline-offset-2 hover:text-ink hover:underline">
                      {host(s.url)}
                    </a>
                    {!s.verified ? <span className="shrink-0 text-[11px] text-warn">não verificada</span> : <ExternalLink className="size-3 shrink-0 text-ink-faint" />}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {r.unknowns.length ? (
            <div className="flex flex-col gap-1">
              <span className="eyebrow">Não deu para afirmar</span>
              <ul className="flex flex-col gap-1">
                {r.unknowns.map((u, i) => (
                  <li key={i} className="flex gap-1.5 text-[12px] leading-snug text-ink-soft">
                    <HelpCircle className="mt-px size-3.5 shrink-0 text-ink-faint" /> {u}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : d?.status === "failed" ? (
        <p role="alert" className="flex items-start gap-1.5 text-[13px] leading-snug text-warn">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {d.error ?? "O diagnóstico não terminou."}
        </p>
      ) : (
        <p className="text-[13px] leading-relaxed text-ink-soft">
          O Claude lê o resumo deste incidente, consulta só a documentação oficial do provedor e sugere a causa e os próximos passos. Nada é alterado na sua infraestrutura sem você aprovar.{" "}
          {viaApi && viaSub
            ? "Pela chave de API (o Aero chama o Claude, pago por uso) ou pelo Claude Code (sai do limite do seu plano)."
            : viaApi
              ? "Usa a chave de API da sua conta."
              : "Pelo Claude Code, com o seu plano do Claude: sai do limite do plano, sem custo de API."}
        </p>
      )}

      {d && !live ? (
        <p className="break-words font-mono text-[10px] text-ink-faint">
          {d.kind === "mcp" ? (
            <>
              {clientName(d.model) ?? "Claude Code"} (assinatura) · feito por {d.mine ? "você" : d.requestedBy} · {at(d.finishedAt ?? d.createdAt)} · sem custo de API
            </>
          ) : (
            <>
              {MODEL[d.model ?? ""] ?? d.model ?? "Claude"} · {d.kind === "auto" ? "automático" : "pedido"} por {d.mine ? "você" : d.requestedBy} · {at(d.finishedAt ?? d.createdAt)}
              {d.costUsd !== null && d.costUsd > 0 ? ` · ${usd(d.costUsd)}` : ""}
            </>
          )}
        </p>
      ) : null}
      {!live ? <ActionProposals actions={actions} canApprove={canApprove} onChange={(a) => setActions((cur) => cur.map((x) => (x.id === a.id ? a : x)))} /> : null}

      {r?.reusedFrom ? (
        <p className="text-[12px] leading-snug text-ink-soft">
          O mesmo problema foi diagnosticado em {at(r.reusedFrom.at)}, então esta resposta foi reaproveitada, sem novo custo.{" "}
          <Link href={`/incidentes/${r.reusedFrom.incidentId}`} className="inline-flex items-center gap-1 font-medium text-ink underline underline-offset-2">
            Ver o incidente anterior <ArrowRight className="size-3" />
          </Link>
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-[12px] text-warn">
          {error.message}{" "}
          {error.code === "NO_KEY" || error.code === "OVER_BUDGET" || error.code === "SUBSCRIPTION_ONLY" ? (
            <Link href="/claude" className="inline-flex items-center gap-1 font-medium underline underline-offset-2">
              Conta → Claude <ArrowRight className="size-3" />
            </Link>
          ) : null}
        </p>
      ) : null}

      {canAsk && !live ? (
        <div className="flex flex-wrap items-center gap-3">
          {viaApi ? (
            <button type="button" onClick={ask} disabled={asking} className="btn btn-ghost">
              {asking ? <LoaderCircle className="size-4 animate-spin" /> : d ? <RotateCw className="size-4" /> : <Sparkles className="size-4 text-ember" />}
              {d ? "Diagnosticar de novo" : "Diagnosticar com Claude"}
            </button>
          ) : null}
          {viaSub ? (
            <button type="button" onClick={() => setSubOpen((o) => !o)} aria-expanded={subOpen} aria-controls="ai-sub" className="btn btn-ghost">
              <TerminalSquare className={`size-4 ${viaApi ? "" : "text-ember"}`} />
              {viaApi ? "Pela assinatura" : d ? "Diagnosticar de novo no Claude Code" : "Diagnosticar no Claude Code"}
              <ChevronDown className={`size-3.5 transition-transform ${subOpen ? "rotate-180" : ""}`} />
            </button>
          ) : null}
          <Link href="/claude" className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-soft hover:text-ink">
            {viaApi ? "Chave, modelo e teto" : "Como usar o Claude"} <ArrowRight className="size-3.5" />
          </Link>
        </div>
      ) : null}

      {canAsk && !live && viaSub && subOpen ? (
        <div id="ai-sub" className="well flex min-w-0 flex-col gap-3 p-3">
          <CopyBox label="No Claude Code, cole e envie:" value={`/mcp__aero__diagnosticar_incidente ${incidentId}`} />
          <p className="text-[12px] leading-snug text-ink-soft">
            No Claude Desktop: botão <span className="font-medium text-ink">+</span> → Aero → <span className="font-medium text-ink">Diagnosticar um incidente do Aero</span>, com este ID. O Claude
            salva o diagnóstico aqui no fim e esta página mostra sozinha.
          </p>
          <p className="flex items-start gap-1.5 text-[12px] leading-snug text-warn">
            <Gauge className="mt-px size-3.5 shrink-0" /> Sai do limite de uso do seu plano do Claude (Pro, Max…), não da chave de API. Um diagnóstico usa uma parte do limite, como uma conversa
            comprida.
          </p>
          <p role="status" className="flex items-center gap-2 font-mono text-[11px] text-ink-faint">
            <LoaderCircle className="size-3 animate-spin" /> esperando o Claude Code salvar…{" "}
            <Link href="/claude" className="font-sans font-medium text-ink-soft underline underline-offset-2 hover:text-ink">
              ainda não conectou?
            </Link>
          </p>
        </div>
      ) : null}
    </section>
  );
}
