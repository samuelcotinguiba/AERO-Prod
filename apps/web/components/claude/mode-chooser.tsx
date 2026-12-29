"use client";

import { Check, ChevronDown, KeyRound, Layers, TerminalSquare } from "lucide-react";
import type { AiMode } from "@/lib/api";

const MODES: {
  id: AiMode;
  icon: typeof KeyRound;
  title: string;
  pay: string;
  text: string;
}[] = [
  {
    id: "subscription",
    icon: TerminalSquare,
    title: "Só pela assinatura",
    pay: "sai do limite do seu plano",
    text: "Você pergunta no Claude Code ou no Claude Desktop, com o seu plano do Claude (Pro, Max…). Sem chave e sem cobrança extra.",
  },
  {
    id: "api",
    icon: KeyRound,
    title: "Só pela chave de API",
    pay: "pago por uso, com teto",
    text: "O Aero chama o Claude: botão no incidente e diagnóstico automático dos críticos. Você coloca créditos na Anthropic.",
  },
  {
    id: "both",
    icon: Layers,
    title: "Os dois",
    pay: "plano + uso, separados",
    text: "Conversa pela assinatura e deixa o automático com a chave. Cada um mostra de onde saiu.",
  },
];

/** Who does what, by way of use (the comparison the owner asked for: what each one costs and does). */
const ROWS: { what: string; sub: string; api: string }[] = [
  {
    what: "Quem paga",
    sub: "O limite do seu plano do Claude, o mesmo das suas conversas",
    api: "Créditos na conta da Anthropic, por diagnóstico, com teto por mês",
  },
  {
    what: "Onde você pergunta",
    sub: "No Claude Code ou no Claude Desktop",
    api: "No botão “Diagnosticar com Claude”, na página do incidente",
  },
  {
    what: "Conversa livre",
    sub: "Sim: “o que mudou?”, “relatório do mês”, “por que não fui avisado?”",
    api: "Não: um diagnóstico por pedido",
  },
  {
    what: "Diagnóstico automático",
    sub: "Em breve, quando o Aero estiver no ar (tarefa na nuvem da Anthropic)",
    api: "Sim, nos incidentes críticos",
  },
  {
    what: "Quanto já usou",
    sub: "Só na claude.ai (Configurações → Uso): o Aero não consegue ver quanto sobra",
    api: "Aqui: gasto do mês, teto e aviso em 80%",
  },
  {
    what: "Quando acaba",
    sub: "Espera o limite renovar. O Aero nunca troca para a chave sozinho",
    api: "Para no teto que você escolheu, sem cobrança surpresa",
  },
  {
    what: "Salva no incidente",
    sub: "Sim, quando o Claude termina (submit_diagnosis)",
    api: "Sim",
  },
  {
    what: "Muda a infraestrutura",
    sub: "Nunca: no máximo sugere uma ação para alguém aprovar",
    api: "Nunca: no máximo sugere uma ação para alguém aprovar",
  },
];

/**
 * Conta → Claude, top: how this person uses Claude in Aero. The choice decides what the rest of the page shows
 * (only the chosen way's cards) and what the server allows (apps/api: /diagnose, the worker, /api/mcp).
 */
export function ModeChooser({ mode, onChange, busy }: { mode: AiMode | null; onChange: (m: AiMode) => void; busy: boolean }) {
  return (
    <section className={`glass flex flex-col gap-4 p-5 sm:p-6 ${mode ? "" : "border-ember/30"}`} aria-labelledby="mode-title">
      <div className="flex flex-col gap-1">
        <h2 id="mode-title" className="text-[15px] font-semibold text-ink">
          Como você usa o Claude
        </h2>
        <p className="text-[12px] leading-relaxed text-ink-soft">
          {mode
            ? "A página mostra só o que vale para a sua escolha. Dá para trocar quando quiser: nada é apagado."
            : "Escolha primeiro. Depois a página mostra só o que vale para o seu jeito, e o Aero bloqueia o outro caminho."}
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Como você usa o Claude">
        {MODES.map((m) => {
          const on = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy}
              onClick={() => !on && onChange(m.id)}
              className={`flex flex-col gap-1.5 rounded-[12px] border p-3 text-left transition-colors ${on ? "border-ember/60 bg-ember/[0.06]" : "border-line hover:border-secondary/40"}`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <m.icon className={`size-4 ${on ? "text-ember" : "text-ink-soft"}`} /> {m.title}
                </span>
                {on ? <Check className="size-4 text-ember" /> : null}
              </span>
              <span className="font-mono text-[11px] text-ink-faint">{m.pay}</span>
              <span className="text-[12px] leading-snug text-ink-soft">{m.text}</span>
            </button>
          );
        })}
      </div>

      <details className="group rounded-[10px] border border-line" open={!mode}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-[12px] font-medium text-ink-soft hover:text-ink">
          Quem faz cada coisa <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
        </summary>
        {/* Desktop: a table. Phone: one block per row, both answers stacked. */}
        <table className="hidden w-full border-t border-line text-left text-[12px] sm:table">
          <thead>
            <tr className="text-ink-faint">
              <th className="w-[22%] px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-wider"> </th>
              <th className="px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-wider">
                <span className="inline-flex items-center gap-1.5">
                  <TerminalSquare className="size-3.5" /> Assinatura
                </span>
              </th>
              <th className="px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-wider">
                <span className="inline-flex items-center gap-1.5">
                  <KeyRound className="size-3.5" /> Chave de API
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.what} className="border-t border-line/60 align-top">
                <th scope="row" className="px-3 py-2 font-medium text-ink">
                  {r.what}
                </th>
                <td className={`px-3 py-2 leading-snug ${mode === "api" ? "text-ink-faint" : "text-ink-soft"}`}>{r.sub}</td>
                <td className={`px-3 py-2 leading-snug ${mode === "subscription" ? "text-ink-faint" : "text-ink-soft"}`}>{r.api}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="flex flex-col border-t border-line sm:hidden">
          {ROWS.map((r) => (
            <div key={r.what} className="flex flex-col gap-1 border-t border-line/60 px-3 py-2.5 first:border-t-0">
              <dt className="text-[12px] font-medium text-ink">{r.what}</dt>
              <dd className="flex gap-2 text-[12px] leading-snug text-ink-soft">
                <TerminalSquare className="mt-0.5 size-3.5 shrink-0 text-ink-faint" aria-label="Assinatura" /> {r.sub}
              </dd>
              <dd className="flex gap-2 text-[12px] leading-snug text-ink-soft">
                <KeyRound className="mt-0.5 size-3.5 shrink-0 text-ink-faint" aria-label="Chave de API" /> {r.api}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}
