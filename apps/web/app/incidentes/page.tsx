import { Activity, Bell, CircleCheck, FileBarChart } from "lucide-react";
import Link from "next/link";
import { AppShell, PageHeader } from "@/components/app-shell";
import { IncidentCard } from "@/components/incident-card";
import { LinkTabs } from "@/components/link-tabs";
import { PersonaSwitcher, SiteSwitcher } from "@/components/site-switcher";
import { DEMO_PERSONAS, getAccess, isDemo } from "@/lib/access";
import { getIncidents } from "@/lib/incidents-server";
import { incidents as mockIncidents } from "@/lib/mock";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { getUptime } from "@/lib/uptime-server";

const STATES = { abertos: "open", resolvidos: "resolved", todos: "all" } as const;
const PERIODS = [1, 7, 30, 90] as const;

export default async function IncidentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined);
  const persona = one("como");
  const estado = (one("estado") ?? "todos") as keyof typeof STATES;
  const status = STATES[estado] ?? "all";
  const days = PERIODS.find((p) => String(p) === one("dias")) ?? 7;

  const [access, uptime] = await Promise.all([getAccess(persona), getUptime()]);
  const sites = (access?.sites ?? []).filter((s) => s.permissions.includes("incidents.view"));
  const selected = sites.find((s) => s.siteId === one("site"))?.siteId ?? null;
  const real = await getIncidents({ status, days, site: selected ?? undefined });
  // Demo mode: the sample incidents (no detail pages).
  const list = (real ?? (isDemo() ? mockIncidents : []))
    .filter((i) => sites.some((s) => s.siteId === i.siteId) && (!selected || i.siteId === selected))
    .filter((i) => (status === "open" ? i.status !== "resolved" : status === "resolved" ? i.status === "resolved" : true));
  const open = list.filter((i) => i.status !== "resolved");
  const done = list.filter((i) => i.status === "resolved");

  const href = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams();
    const merged = { site: selected, estado: estado === "todos" ? null : estado, dias: days === 7 ? null : String(days), como: persona ?? null, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
    const s = q.toString();
    return `/incidentes${s ? `?${s}` : ""}`;
  };
  const siteName = (id: string) => sites.find((s) => s.siteId === id)?.name;

  return (
    <AppShell active="incidents" transitionKey={`inc-${selected ?? "all"}-${estado}-${days}`}>
      <div className="relative z-30">
        <PageHeader eyebrow={selected ? `${siteName(selected)} · incidentes` : "Todos os sites · incidentes"} title="Incidentes">
          {isDemo() ? <PersonaSwitcher personas={DEMO_PERSONAS} current={persona ?? "voce"} /> : null}
          {sites.length ? <SiteSwitcher sites={sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={selected} /> : null}
        </PageHeader>
      </div>

      <section className="flex flex-wrap items-center gap-2" aria-label="Filtros">
        <LinkTabs
          label="Estado"
          items={(Object.keys(STATES) as (keyof typeof STATES)[]).map((k) => ({ href: href({ estado: k === "todos" ? null : k }), label: k[0]!.toUpperCase() + k.slice(1), on: k === estado }))}
        />
        {status !== "open" ? (
          <LinkTabs label="Período" items={PERIODS.map((p) => ({ href: href({ dias: p === 7 ? null : String(p) }), label: p === 1 ? "24 h" : `${p} dias`, on: p === days }))} />
        ) : null}
        <span className="ml-auto flex items-center gap-3">
          <Link href={selected ? `/relatorio?site=${selected}` : "/relatorio"} className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-soft hover:text-ink">
            <FileBarChart className="size-3.5" /> Relatório do mês
          </Link>
          <Link href={selected ? `/alertas?site=${selected}` : "/alertas"} className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-soft hover:text-ink">
            <Bell className="size-3.5" /> Regras de alerta
          </Link>
        </span>
      </section>

      {!sites.length ? (
        <Empty title="Nenhum site com incidentes para você" text="Você ainda não tem acesso para ver incidentes em nenhum site." />
      ) : !list.length ? (
        <Empty
          ok
          title={status === "open" ? "Nenhum incidente aberto" : "Nada por aqui"}
          text={status === "open" ? "Tudo tranquilo nos sites que você acompanha." : `Nenhum incidente ${status === "resolved" ? "resolvido " : ""}${days === 1 ? "nas últimas 24 h" : `nos últimos ${days} dias`}.`}
        />
      ) : (
        <>
          {open.length ? (
            <section className="glass p-4 sm:p-5" aria-labelledby="open-title">
              <h2 id="open-title" className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-ink">
                <Activity className="size-4 text-ember" /> Abertos <span className="font-mono text-[12px] text-ink-faint">{open.length}</span>
              </h2>
              <div className="grid gap-3 md:grid-cols-2">
                {open.map((i) => (
                  <IncidentCard key={i.id} i={{ ...i, site: selected ? undefined : (i.site ?? siteName(i.siteId)) }} />
                ))}
              </div>
            </section>
          ) : null}
          {done.length ? (
            <section className="glass p-4 sm:p-5" aria-labelledby="done-title">
              <h2 id="done-title" className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-ink">
                <CircleCheck className="size-4 text-ok" /> Resolvidos <span className="font-mono text-[12px] text-ink-faint">{done.length}</span>
              </h2>
              <div className="grid gap-3 md:grid-cols-2">
                {done.map((i) => (
                  <IncidentCard key={i.id} i={{ ...i, site: selected ? undefined : (i.site ?? siteName(i.siteId)) }} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </AppShell>
  );
}

function Empty({ title, text, ok }: { title: string; text: string; ok?: boolean }) {
  return (
    <section className="glass flex flex-col items-center gap-3 p-10 text-center">
      <span className="tile flex size-12 items-center justify-center">{ok ? <CircleCheck className="size-6 text-ok" /> : <Activity className="size-6 text-primary" />}</span>
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      <p className="max-w-sm text-[13px] text-ink-soft">{text}</p>
    </section>
  );
}
