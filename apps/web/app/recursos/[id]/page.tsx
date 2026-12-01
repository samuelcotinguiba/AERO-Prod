import { ArrowLeft, ExternalLink, History, Plug, Activity, CircleCheck } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { IncidentChart } from "@/components/incidents/incident-chart";
import { NotificationBell } from "@/components/notification-bell";
import { Severity, StatusPill } from "@/components/status";
import { PROVIDER_NAME } from "@/lib/incidents-server";
import { getResource } from "@/lib/resources-server";

const tz = "America/Sao_Paulo";
const at = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: tz });
const STATE = { open: "aberto", acknowledged: "visto", resolved: "resolvido" } as const;

export default async function ResourcePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await getResource(id);
  // Not found and "not yours" look the same: no leaking which ids exist.
  if (!r) notFound();
  const open = r.incidents?.filter((i) => i.status !== "resolved") ?? [];

  return (
    <AppShell active="resources" transitionKey={`res-${r.id}`}>
      <div className="relative z-30 flex items-center justify-between gap-3">
        <Link href="/recursos" className="inline-flex w-fit items-center gap-1.5 text-[12px] font-medium text-ink-soft hover:text-ink">
          <ArrowLeft className="size-3.5" /> Recursos
        </Link>
        <NotificationBell />
      </div>

      <section className={`glass flex flex-col gap-3 p-4 sm:p-5 ${open.length ? "border-ember/30" : ""}`} aria-labelledby="res-title">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">
              {PROVIDER_NAME[r.provider] ?? r.provider}
              {r.provider === "http" ? "" : ` · ${r.kindLabel}`}
              {r.region && r.region !== "global" ? ` · ${r.region}` : ""}
            </p>
            <h1 id="res-title" className="truncate text-[20px] font-semibold tracking-tight text-ink">
              {r.name}
            </h1>
            {r.detail ? <p className="mt-0.5 text-[13px] text-ink-soft">{r.detail}</p> : null}
          </div>
          <StatusPill status={r.missing ? "unknown" : r.status} />
        </header>
        {r.missing ? <p className="rounded-[10px] border border-warn/30 px-3 py-2 text-[12px] text-ink-soft">Não foi encontrado no provedor na última coleta (foi apagado?). Quem gerencia a integração pode removê-lo em Integrações.</p> : null}
        <p className="font-mono text-[11px] text-ink-faint">
          {r.integration} · {r.lastCheckAt ? `checado ${at(r.lastCheckAt)}` : `visto ${at(r.lastSeenAt)}`} · em {r.sites.map((s) => s.name).join(", ")}
        </p>
        {open.length ? (
          <Link href={`/incidentes/${open[0]!.id}`} className="flex items-center gap-2 rounded-[10px] border border-ember/40 bg-ember/[0.06] px-3 py-2 text-[13px] text-ink hover:bg-ember/[0.1]">
            <Activity className="size-4 shrink-0 text-ember" />
            <span className="min-w-0 flex-1 truncate">
              {open.length === 1 ? "Incidente aberto" : `${open.length} incidentes abertos`}: {open[0]!.title}
            </span>
            <span className="font-mono text-[10px] text-ink-faint">há {open[0]!.duration}</span>
          </Link>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {r.links.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="btn btn-ghost h-8 px-3 text-[11px]">
              <ExternalLink className="size-3.5" /> {l.label}
            </a>
          ))}
          {r.manageHref ? (
            <Link href={r.manageHref} className="btn btn-ghost h-8 px-3 text-[11px]">
              <Plug className="size-3.5" /> Gerenciar integração
            </Link>
          ) : null}
        </div>
      </section>

      {r.charts.length ? (
        <div className={`grid gap-4 ${r.charts.length > 1 ? "lg:grid-cols-2" : ""}`}>
          {r.charts.map((c) => (
            <IncidentChart key={c.metric} id={`chart-${c.metric.replace(/\W/g, "-")}`} chart={c} />
          ))}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="glass flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="facts-title">
          <h2 id="facts-title" className="text-[15px] font-semibold text-ink">
            Detalhes
          </h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            {r.facts.map((f) => (
              <div key={f.label} className="contents">
                <dt className="text-ink-faint">{f.label}</dt>
                <dd className="min-w-0 break-words text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="glass flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="ev-title">
          <h2 id="ev-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <History className="size-4 text-ink-soft" /> Mudanças de estado · 7 dias
          </h2>
          {r.events.length ? (
            <ol className="flex flex-col gap-2">
              {r.events.map((e, n) => (
                <li key={`${e.ts}-${n}`} className="flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="min-w-0 text-ink">{e.text}</span>
                  <span className="shrink-0 font-mono text-[10px] text-ink-faint">{at(e.ts)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[13px] text-ink-soft">Nenhuma mudança de estado na última semana.</p>
          )}
        </section>
      </div>

      {r.incidents ? (
        <section className="glass flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="inc-title">
          <h2 id="inc-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Activity className="size-4 text-ember" /> Incidentes · 30 dias
          </h2>
          {r.incidents.length ? (
            <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
              {r.incidents.map((i) => (
                <li key={i.id}>
                  <Link href={`/incidentes/${i.id}`} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 hover:bg-raised/60 ${i.status === "resolved" ? "opacity-70" : ""}`}>
                    <Severity severity={i.severity} />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{i.title}</span>
                    <span className="font-mono text-[10px] text-ink-faint">
                      {at(i.openedAt)} · {STATE[i.status]} · {i.status === "resolved" ? `durou ${i.duration}` : `há ${i.duration}`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-[13px] text-ink-soft">
              <CircleCheck className="size-4 text-ok" /> Nenhum incidente nos últimos 30 dias.
            </p>
          )}
        </section>
      ) : null}
    </AppShell>
  );
}
