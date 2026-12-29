"use client";

import { CircleCheck, ExternalLink, Gauge, PauseCircle, TerminalSquare } from "lucide-react";
import { relativeTime, type AiInfo } from "@/lib/api";
import { clientName } from "./shared";

/**
 * Conta → Claude, "pela assinatura": whether Claude Code/Desktop is connected, what it saved this month, and
 * the plain truth about cost: it comes out of the plan's usage limit, which Aero cannot see.
 */
export function SubscriptionCard({ info }: { info: AiInfo }) {
  const sub = info.subscription;
  const connected = sub.tokens > 0;
  return (
    <section className={`glass flex flex-col gap-3 p-5 sm:p-6 ${connected ? "" : "border-ember/30"}`} aria-labelledby="sub-title">
      <div className="flex flex-wrap items-center gap-3">
        <span className="tile flex size-10 shrink-0 items-center justify-center">
          <TerminalSquare className="size-5 text-ember" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h2 id="sub-title" className="text-[15px] font-semibold text-ink">
            {connected ? (sub.lastUsedAt ? "Claude Code conectado" : "Token criado, falta o primeiro uso") : "Conecte o Claude Code ou o Claude Desktop"}
          </h2>
          <p className="text-[12px] leading-relaxed text-ink-soft">
            {connected
              ? sub.lastUsedAt
                ? `Último uso ${relativeTime(sub.lastUsedAt)}${sub.lastClient ? ` no ${clientName(sub.lastClient)}` : ""}.`
                : "Cole o comando do token no terminal e pergunte algo ao Claude sobre os seus sites."
              : "Crie um token abaixo e cole o comando pronto. O Claude passa a ler os seus sites com as suas permissões."}
          </p>
        </div>
        {connected ? (
          <span className="w-full font-mono text-[11px] text-ink-faint sm:w-auto">
            {sub.diagnosesThisMonth} {sub.diagnosesThisMonth === 1 ? "diagnóstico salvo" : "diagnósticos salvos"} este mês
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 rounded-[10px] border border-warn/30 bg-warn/[0.05] px-3 py-2.5">
        <p className="flex items-start gap-2 text-[12px] leading-relaxed text-ink">
          <Gauge className="mt-0.5 size-4 shrink-0 text-warn" />
          <span>
            <b>Sai do limite do seu plano.</b> Cada pergunta ao Aero pelo Claude Code usa o mesmo limite das suas conversas no Claude; um diagnóstico pesa como uma conversa comprida. Não há cobrança
            extra nem chave de API.
          </span>
        </p>
        <p className="pl-6 text-[12px] leading-relaxed text-ink-soft">
          O Aero não consegue ver quanto do limite sobra.{" "}
          <a href="https://claude.ai/settings/usage" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-ink underline-offset-2 hover:underline">
            Ver o uso na claude.ai <ExternalLink className="size-3" />
          </a>
        </p>
        <p className="flex items-start gap-2 pl-6 text-[12px] leading-relaxed text-ink-soft">
          Se o limite acabar, o Claude Code avisa e espera renovar. O Aero nunca passa a usar uma chave de API no lugar.
        </p>
      </div>

      <ul className="flex flex-col gap-1.5 text-[12px] leading-snug text-ink-soft">
        <li className="flex items-start gap-2">
          <CircleCheck className="mt-px size-3.5 shrink-0 text-ok" />
          <span>
            Num incidente, o botão <b className="text-ink">Diagnosticar no Claude Code</b> dá o comando pronto; quando o Claude termina, o diagnóstico aparece na página do incidente para todo mundo do
            site.
          </span>
        </li>
        <li className="flex items-start gap-2">
          <PauseCircle className="mt-px size-3.5 shrink-0 text-ink-faint" />
          <span>Diagnóstico automático pela assinatura chega quando o Aero estiver no ar: uma tarefa na nuvem da Anthropic roda o diagnóstico no seu plano, no máximo de hora em hora.</span>
        </li>
      </ul>
    </section>
  );
}
