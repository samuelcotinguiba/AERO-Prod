"use client";

import { ArrowLeft, ArrowRight, CircleCheck, CircleDot, ExternalLink, Eye, History, LoaderCircle, Repeat, Sparkles, SquareKanban, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { NotificationBell } from "@/components/notification-bell";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ThreadPanel } from "@/components/comments/thread-panel";
import { Severity, StatusPill } from "@/components/status";
import { ApiError, api } from "@/lib/api";
import type { IncidentDetail } from "@/lib/incidents-server";
import { IncidentChart } from "./incident-chart";

const PROVIDER: Record<string, string> = { aws: "AWS", cloudflare: "Cloudflare", supabase: "Supabase", http: "Uptime HTTP", render: "Render", azure: "Azure", "mongodb-atlas": "MongoDB Atlas" };
const STATE: Record<IncidentDetail["status"], { label: string; icon: LucideIcon; cls: string }> = {
  open: { label: "Aberto", icon: CircleDot, cls: "text-ember" },
  acknowledged: { label: "Visto", icon: Eye, cls: "text-ink-soft" },
  resolved: { label: "Resolvido", icon: CircleCheck, cls: "text-ok" },
};
const DOT: Record<IncidentDetail["timeline"][number]["kind"], string> = {
  opened: "bg-ember",
  acknowledged: "bg-secondary",
  resolved: "bg-ok",
  reopened: "bg-ember",
  card: "bg-primary/70",
  state: "bg-ink-faint",
};
const tz = "America/Sao_Paulo";
const at = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: tz });

export function IncidentView({ d }: { d: IncidentDetail }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"acknowledged" | "resolved" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = STATE[d.status];
  const StateIcon = state.icon;
  const live = d.status !== "resolved";

  async function change(status: "acknowledged" | "resolved") {
    setBusy(status);
    setError(null);
    try {
      await api(`/api/me/incidents/${d.id}/status`, { method: "POST", json: { status } });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível agora. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="relative z-30 flex items-center justify-between gap-3">
        <Link href="/incidentes" className="inline-flex w-fit items-center gap-1.5 text-[12px] font-medium text-ink-soft hover:text-ink">
          <ArrowLeft className="size-3.5" /> Incidentes
        </Link>
        <NotificationBell />
      </div>

      {/* What happened */}
      <section className={`glass relative flex flex-col gap-4 p-4 sm:p-5 ${live && d.severity === "critical" ? "border-ember/30" : ""}`} aria-labelledby="inc-title">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Severity severity={d.severity} />
          <span className="font-mono text-[11px] text-ink-faint">{d.shortId}</span>
          <span className={`inline-flex items-center gap-1 text-[12px] font-medium ${state.cls}`}>
            <StateIcon className="size-3.5" strokeWidth={2.25} aria-hidden /> {state.label}
          </span>
          <span className="font-mono text-[11px] text-ink-faint">
            {d.site.name} · aberto {at(d.openedAt)} · {d.resolvedAt ? `durou ${d.duration}` : `há ${d.duration}`}
          </span>
        </header>
        <div>
          <h1 id="inc-title" className="text-[20px] font-semibold leading-snug tracking-tight text-ink">
            {d.title}
          </h1>
          <p className="mt-1.5 text-[14px] leading-relaxed text-ink-soft">{d.detail}</p>
          {d.rule ? (
            <p className="mt-2 text-[12px] text-ink-faint">
              Regra <span className="text-ink-soft">{d.rule.name}</span>: {d.rule.sentence}
            </p>
          ) : null}
        </div>

        {d.can.manage && live ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            {d.status === "open" ? (
              <button type="button" className="btn btn-ghost h-9 px-3.5 text-xs" disabled={!!busy} onClick={() => change("acknowledged")}>
                {busy === "acknowledged" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />} Marcar como visto
              </button>
            ) : null}
            <button type="button" className="btn btn-ember h-9 px-3.5 text-xs" disabled={!!busy} onClick={() => confirm("Marcar este incidente como resolvido? Se o problema continuar, ele não reabre sozinho até voltar ao normal e falhar de novo.") && change("resolved")}>
              {busy === "resolved" ? <LoaderCircle className="size-3.5 animate-spin" /> : <CircleCheck className="size-3.5" />} Resolver
            </button>
            <span className="text-[11px] text-ink-faint">Ele também se resolve sozinho quando o problema passa.</span>
          </div>
        ) : null}
        {!live && d.resource && (d.resource.status === "down" || d.resource.status === "degraded") ? (
          <p className="rounded-[10px] border border-warn/30 px-3 py-2 text-[12px] text-ink-soft" role="status">
            O recurso ainda está <b className="text-warn">{d.resource.status === "down" ? "fora do ar" : "lento ou com erro"}</b>. Este incidente foi resolvido à mão, então não reabre
            enquanto o problema continuar. Um novo incidente abre quando o recurso voltar ao normal e falhar de novo.
          </p>
        ) : null}
        {error ? (
          <p className="text-[12px] text-ember" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      {d.chart ? <IncidentChart chart={d.chart} openedAt={d.openedAt} resolvedAt={d.resolvedAt} /> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Resource */}
        {d.resource ? (
          <section className="glass flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="res-title">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="eyebrow">{PROVIDER[d.resource.provider] ?? d.resource.provider}</p>
                <h2 id="res-title" className="truncate text-[15px] font-semibold text-ink">
                  {d.resource.name}
                </h2>
              </div>
              <span className="flex items-center gap-2 text-[11px] text-ink-faint">
                agora <StatusPill status={d.resource.status} />
              </span>
            </header>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
              {d.resource.facts.map((f) => (
                <div key={f.label} className="contents">
                  <dt className="text-ink-faint">{f.label}</dt>
                  <dd className="min-w-0 break-words text-ink">{f.value}</dd>
                </div>
              ))}
            </dl>
            {d.resource.links.length ? (
              <div className="flex flex-wrap gap-2">
                {d.resource.links.map((l) => (
                  <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="btn btn-ghost h-8 px-3 text-[11px]">
                    <ExternalLink className="size-3.5" /> {l.label}
                  </a>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Timeline */}
        <section className="glass flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="tl-title">
          <h2 id="tl-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <History className="size-4 text-ink-soft" /> Linha do tempo
          </h2>
          {d.timeline.length ? (
            <ol className="relative flex flex-col gap-2.5 border-l border-line pl-4">
              {d.timeline.map((t, n) => (
                <li key={`${t.ts}-${n}`} className="relative">
                  <span aria-hidden className={`absolute -left-[21px] top-1.5 size-2 rounded-full ring-2 ring-surface ${DOT[t.kind]}`} />
                  <p className="text-[13px] text-ink">{t.text}</p>
                  <p className="font-mono text-[10px] text-ink-faint">{at(t.ts)}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[13px] text-ink-soft">Nada registrado ainda.</p>
          )}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Repeats + card */}
        <section className="glass flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="rep-title">
          <h2 id="rep-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Repeat className="size-4 text-ink-soft" /> Já aconteceu antes?
          </h2>
          {d.repeats.length ? (
            <>
              <p className="text-[13px] text-ink-soft">
                {d.repeats.length === 1 ? "Mais 1 vez" : `Mais ${d.repeats.length} vezes`} nos últimos 30 dias, com a mesma regra e o mesmo recurso.
              </p>
              <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
                {d.repeats.slice(0, 6).map((r) => (
                  <li key={r.id}>
                    <Link href={`/incidentes/${r.id}`} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px] hover:bg-raised/60">
                      <span className="font-mono text-ink-soft">{at(r.openedAt)}</span>
                      <span className="text-ink-faint">{r.duration ? `durou ${r.duration}` : "ainda aberto"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-[13px] text-ink-soft">Primeira vez nos últimos 30 dias.</p>
          )}
          {d.card ? (
            <Link href={`/quadro?site=${d.site.id}`} className="well flex items-center gap-3 px-3 py-2.5 hover:border-secondary/40">
              <SquareKanban className="size-4 shrink-0 text-ember" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink">
                  {d.card.key} · {d.card.title}
                </span>
                <span className="block font-mono text-[10px] text-ink-faint">no quadro · {d.card.column}</span>
              </span>
            </Link>
          ) : null}
        </section>

        {/* Claude (Parte 6) */}
        <section className="glass flex flex-col gap-2 p-4 sm:p-5" aria-labelledby="ai-title">
          <h2 id="ai-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Sparkles className="size-4 text-ember" /> Diagnóstico do Claude
          </h2>
          {d.diagnosis ? (
            <p className="whitespace-pre-line text-[13px] leading-relaxed text-ink-soft">{d.diagnosis}</p>
          ) : (
            <p className="text-[13px] text-ink-soft">Em breve: o Claude lê este resumo, consulta a documentação oficial do provedor e sugere a causa e os próximos passos, usando a chave de API da sua conta.</p>
          )}
          {d.can.ask ? (
            <Link href="/claude" className="inline-flex w-fit items-center gap-1 text-[12px] font-medium text-ink-soft hover:text-ink">
              Configurar a sua chave e o modelo <ArrowRight className="size-3.5" />
            </Link>
          ) : null}
        </section>
      </div>

      {/* Comments + history */}
      {d.can.comment || d.can.history ? (
        <section className="glass p-4 sm:p-5" aria-label="Comentários">
          <ThreadPanel siteId={d.site.id} targetType="incident" targetId={d.id} meId={d.meId} canSeeHistory={d.can.history} />
        </section>
      ) : null}
    </>
  );
}
