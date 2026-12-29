import { ArrowDownRight, ChevronRight, Globe, Lock, Moon, Plus, Wrench } from "lucide-react";
import Link from "next/link";
import type { Permission } from "@aero/permissions";
import { AppShell } from "@/components/app-shell";
import { HeroBubbles } from "@/components/bubbles";
import { ClaudePanel } from "@/components/claude-panel";
import { HealthOrb } from "@/components/health-orb";
import { IncidentCard } from "@/components/incident-card";
import { NotificationBell } from "@/components/notification-bell";
import { ProviderCard } from "@/components/provider-card";
import { SearchBox } from "@/components/search-box";
import { PersonaSwitcher, SiteSwitcher } from "@/components/site-switcher";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { StatusDot } from "@/components/status";
import { TrafficPanel } from "@/components/traffic-chart";
import { DEMO_PERSONAS, getAccess, isDemo, type SiteAccess } from "@/lib/access";
import { kpis, latencySloMs, mockFor, traffic } from "@/lib/mock";
import { uptimeKpis, uptimeProvider } from "@/lib/uptime";
import { getUptime } from "@/lib/uptime-server";
import { cloudCost, cloudProviderCards, fmtMoney } from "@/lib/integrations";
import { getCloudOverview } from "@/lib/integrations-server";
import { getActiveMaintenance, getIncidents } from "@/lib/incidents-server";

/** Stat in the hero band: label (mono eyebrow) → value (proportional sans) → context line. */
function Stat({ label, value, unit, prefix, context, tone }: { label: string; value: string; unit?: string; prefix?: string; context: React.ReactNode; tone?: "danger" }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-1">
      <span className="eyebrow">{label}</span>
      <span className="whitespace-nowrap text-[28px] font-semibold leading-none tracking-tight text-ink">
        {prefix ? <span className="mr-1 text-base font-medium text-ink-soft">{prefix}</span> : null}
        {value}
        {unit ? <span className="ml-0.5 text-base font-medium text-ink-soft">{unit}</span> : null}
      </span>
      <span className={`flex items-center gap-1.5 text-xs ${tone === "danger" ? "text-ink" : "text-ink-soft"}`}>{context}</span>
    </div>
  );
}

const rank = { down: 4, degraded: 3, unknown: 2, sleeping: 1, healthy: 0 } as const;

function EmptyState({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return (
    <section className="glass flex flex-col items-center gap-3 p-10 text-center">
      <span className="tile flex size-12 items-center justify-center">
        <Globe className="size-6 text-primary" />
      </span>
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      <p className="max-w-sm text-[13px] text-ink-soft">{text}</p>
      {action}
    </section>
  );
}

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const persona = typeof params.como === "string" ? params.como : undefined;
  // Everything starts at once: the data calls don't wait for the access call (each is checked by the API anyway).
  const data = Promise.all([getUptime(), getCloudOverview(), getIncidents(), getActiveMaintenance()]);
  const access = await getAccess(persona);

  if (!access) {
    return (
      <AppShell active="overview">
        <EmptyState
          title="Não consegui carregar seu acesso"
          text="A API ou o banco podem estar fora do ar. Tente de novo em instantes."
          action={
            <Link href="/entrar" className="btn btn-ghost mt-2">
              Entrar de novo
            </Link>
          }
        />
      </AppShell>
    );
  }

  const ownsAny = access.sites.some((s) => s.isOrgOwner);
  if (!access.sites.length) {
    return (
      <AppShell active="overview">
        <EmptyState
          title="Nenhum site por aqui ainda"
          text="Crie um site para agrupar seus recursos — ou, se alguém te convidou, aceite o convite pelo link do e-mail."
          action={
            <Link href="/sites" className="btn btn-ember mt-2">
              <Plus className="size-4" /> Criar site
            </Link>
          }
        />
      </AppShell>
    );
  }

  // Scope: one chosen site, or every site the person can see.
  const requested = typeof params.site === "string" ? params.site : null;
  const selected = requested && access.sites.some((s) => s.siteId === requested) ? requested : null;
  const scope: SiteAccess[] = selected ? access.sites.filter((s) => s.siteId === selected) : access.sites;
  const scopeIds = new Set(scope.map((s) => s.siteId));
  const [uptime, cloud, realIncidents, maintenance] = await data;
  // Each connected cloud replaces its sample card everywhere; the rest stays sample data for now.
  const realProviders = new Set<string>(cloud?.providers.map((p) => p.provider) ?? []);
  // Sample data only in demo mode: with real data, what isn't connected simply isn't shown.
  const demo = isDemo();
  const sample = mockFor(demo ? access.sites : [], { realUptime: !!uptime, realProviders });
  const { providers: allProviders, incidents: allIncidents, siteCosts, diagnosis } = sample;
  const allows = (siteId: string, p: Permission) => scope.find((s) => s.siteId === siteId)?.permissions.includes(p) ?? false;

  // Real uptime (phase 2): endpoints of the sites in scope → one "Uptime HTTP" card + orb/p95 numbers.
  const endpoints = (uptime ?? []).filter((u) => scopeIds.has(u.siteId)).flatMap((u) => u.endpoints);
  const realHttp = uptimeProvider(endpoints, scope[0]!.siteId);
  const live = uptimeKpis(endpoints);
  const realCloud = cloudProviderCards(cloud?.providers ?? [], scopeIds, scope[0]!.siteId);
  const providers = [...allProviders.filter((p) => scopeIds.has(p.siteId)), ...realCloud, ...(realHttp ? [realHttp] : [])];
  // Real incidents from the alert engine; sample ones only in demo mode.
  const incidents = (realIncidents ?? (demo ? allIncidents : [])).filter((i) => scopeIds.has(i.siteId) && allows(i.siteId, "incidents.view"));
  const issues = providers.filter((p) => p.status === "degraded" || p.status === "down");
  const sleeping = providers.filter((p) => p.status === "sleeping");
  const open = incidents.filter((i) => i.status !== "resolved");
  const critical = open.filter((i) => i.severity === "critical").length;
  // Share of resources without problems now (the sphere's % when there is no Uptime HTTP).
  const resTotal = providers.reduce((a, p) => a + p.resources, 0);
  const resourcesOkPct = resTotal ? Math.round(((resTotal - Math.min(resTotal, providers.reduce((a, p) => a + p.issues, 0))) / resTotal) * 100) : null;

  // Costs: only from sites where the person holds costs.view. Real cost (AWS, Azure) replaces the sample.
  const costAllowed = new Set(scope.filter((s) => s.permissions.includes("costs.view")).map((s) => s.siteId));
  const real = cloud?.costs.length ? cloudCost(cloud.costs, costAllowed) : null;
  // Accounts billed in another currency are shown apart: adding reais to dollars would be wrong.
  const otherCosts = (real?.others ?? []).map((o) => ` · + ${fmtMoney(o.amount, o.currency)}`).join("");
  const costSites = cloud?.costs.length ? [] : scope.filter((s) => costAllowed.has(s.siteId) && siteCosts[s.siteId]);
  const cost = costSites.reduce((a, s) => ({ amount: a.amount + siteCosts[s.siteId]!.amount, budget: a.budget + siteCosts[s.siteId]!.budget }), { amount: 0, budget: 0 });
  const costPartial = costSites.length > 0 && costSites.length < scope.length;
  const budgetPct = cost.budget ? Math.round((cost.amount / cost.budget) * 100) : 0;

  const canConnect = scope.some((s) => s.permissions.includes("integrations.manage"));
  // The sample diagnosis is demo-only; the real one lives on each incident (Parte 6).
  const showClaude = demo && scopeIds.has(diagnosis.siteId) && allows(diagnosis.siteId, "claude.ask");
  const siteQ = selected ? `site=${selected}` : "";
  const scopeName = selected ? scope[0]!.name : access.sites.length === 1 ? access.sites[0]!.name : "Todos os sites";

  return (
    <AppShell active="overview" transitionKey={`${selected ?? "all"}-${persona ?? "voce"}`}>
      {/* Page header — z-30 keeps its menus above the animated cards below */}
      <header className="relative z-30 flex flex-wrap items-center gap-3 px-1 pt-1">
        <div className="mr-auto min-w-0">
          <p className="eyebrow">{scopeName} · tempo real</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink">Visão geral</h1>
        </div>
        {isDemo() ? <PersonaSwitcher personas={DEMO_PERSONAS} current={persona ?? "voce"} /> : null}
        <SiteSwitcher sites={access.sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={selected} />
        <SearchBox />
        <NotificationBell incidents={incidents} allHref={`/incidentes${siteQ ? `?${siteQ}` : ""}`} />
        <Link
          href="/conta/seguranca"
          aria-label="Sua conta"
          className="flex size-9 items-center justify-center rounded-full bg-gradient-to-b from-primary to-secondary text-xs font-bold text-bg shadow-[inset_0_1px_0_rgb(255_255_255/0.5)]"
        >
          {access.name.slice(0, 2).toUpperCase()}
        </Link>
      </header>

      {/* Hero band */}
      <section className="glass overflow-hidden p-5 sm:p-6" aria-labelledby="health-title">
        <HeroBubbles />
        <div className="relative flex flex-col gap-6 xl:flex-row xl:items-center xl:gap-8">
          <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
            <HealthOrb uptime={live.uptime ?? (demo ? kpis.uptime : null)} resourcesOk={resourcesOkPct} segments={providers.map((p) => ({ name: p.name, status: p.status }))} />
            <div className="min-w-0">
              <p className="eyebrow">Estado geral</p>
              <h2 id="health-title" className="mt-1.5 text-2xl font-semibold leading-tight tracking-tight text-ink">
                {!providers.length ? "Nada conectado ainda" : issues.length === 0 ? "Tudo operando" : `${issues.length} ${issues.length === 1 ? "provedor pede" : "provedores pedem"} atenção`}
              </h2>
              <ul className="mt-3 flex flex-col gap-1.5">
                {issues.map((p) => (
                  <li key={p.id}>
                    <Link href={`/recursos?estado=problemas${siteQ ? `&${siteQ}` : ""}`} className="group inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-ink-soft hover:text-ink">
                      <StatusDot status={p.status} />
                      <span className="font-medium text-ink">{p.name}</span>
                      <span>{p.headline}</span>
                      <ChevronRight className="size-3.5 text-ink-faint transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </li>
                ))}
                {maintenance
                  .filter((m) => scopeIds.has(m.siteId))
                  .map((m) => (
                    <li key={`mnt-${m.siteId}`}>
                      <Link href={`/alertas?site=${m.siteId}`} className="inline-flex items-center gap-2 text-[13px] text-warn hover:text-ink">
                        <Wrench className="size-3.5" aria-hidden />
                        <span>
                          {m.site} em manutenção até {new Date(m.endsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })} · alertas silenciados
                        </span>
                      </Link>
                    </li>
                  ))}
                {sleeping.map((p) => (
                  <li key={p.id} className="inline-flex items-center gap-2 text-[13px] text-ink-faint">
                    <Moon className="size-3 text-dim" aria-hidden />
                    <span>{p.name} dormindo · plano free, sem alerta</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid flex-1 grid-cols-2 gap-x-6 gap-y-5 border-line pt-5 max-xl:border-t sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 xl:border-l xl:pl-8 xl:pt-0">
            <Stat label="Recursos" value={String(providers.reduce((a, p) => a + p.resources, 0))} context={`em ${providers.length} provedores`} />
            <Stat
              label="Incidentes"
              value={String(open.length)}
              tone={critical ? "danger" : undefined}
              context={
                critical ? (
                  <>
                    <span className="size-1.5 rounded-full bg-danger" aria-hidden /> {critical} {critical === 1 ? "crítico" : "críticos"}
                  </>
                ) : (
                  "nenhum crítico"
                )
              }
            />
            {real ? (
              <Stat
                label={`Custo · ${new Date().toLocaleString("pt-BR", { month: "short" }).replace(".", "")}`}
                prefix={real.currency === "USD" ? "US$" : real.currency}
                value={real.amount.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                context={real.forecast !== null ? `previsão ${fmtMoney(real.forecast, real.currency)}${real.accounts > 1 ? ` · ${real.accounts} contas` : ""}${otherCosts}` : `mês até agora${otherCosts}`}
              />
            ) : demo && costSites.length ? (
              <Stat
                label="Custo · nov"
                prefix="US$"
                value={cost.amount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                context={
                  <span className="flex w-full items-center gap-2">
                    <span className="h-1 flex-1 overflow-hidden rounded-full bg-line" aria-hidden>
                      <span className="block h-full rounded-full bg-secondary" style={{ width: `${Math.min(budgetPct, 100)}%` }} />
                    </span>
                    <span className="font-mono text-[11px]">{costPartial ? `${costSites.length}/${scope.length} sites` : `${budgetPct}%`}</span>
                  </span>
                }
              />
            ) : (
              <Stat
                label={`Custo · ${new Date().toLocaleString("pt-BR", { month: "short" }).replace(".", "")}`}
                value="—"
                context={
                  costAllowed.size ? (
                    "nenhuma conta com custo neste escopo"
                  ) : (
                    <>
                      <Lock className="size-3 text-ink-faint" aria-hidden /> sem acesso a custos
                    </>
                  )
                }
              />
            )}
            <Stat
              label="Latência p95"
              value={live.p95 !== null ? String(live.p95) : demo ? String(kpis.p95Latency) : "—"}
              unit={live.p95 !== null || demo ? " ms" : undefined}
              context={
                live.p95 !== null ? (
                  `pior endereço · 24 h`
                ) : demo ? (
                  <>
                    <ArrowDownRight className="size-3.5 text-ok" aria-hidden /> 12% vs ontem
                  </>
                ) : (
                  "sem endereço no Uptime HTTP"
                )
              }
            />
          </div>
        </div>
      </section>

      {/* Providers */}
      <section aria-labelledby="prov-title">
        <div className="mb-3 flex items-end justify-between px-1">
          <div>
            <p className="eyebrow">Integrações</p>
            <h2 id="prov-title" className="mt-1 text-[15px] font-semibold text-ink">
              Provedores
            </h2>
          </div>
          {canConnect ? (
            <Link href={selected ? `/integracoes?site=${selected}` : "/integracoes"} className="btn btn-iris">
              <Plus className="size-4" strokeWidth={2.5} /> Conectar
            </Link>
          ) : null}
        </div>
        <div className="stack-grid grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[...providers]
            .sort((a, b) => rank[b.status] - rank[a.status])
            .map((p) => (
              <ProviderCard key={p.key ?? p.id} p={p} />
            ))}
        </div>
      </section>

      {/* Traffic + Claude */}
      <section className={`grid gap-4 ${showClaude ? "xl:grid-cols-[1.45fr_1fr]" : ""}`}>
        <TrafficPanel demo={demo ? { data: traffic, slo: latencySloMs } : undefined} siteId={selected} />
        {showClaude ? <ClaudePanel d={diagnosis} canApprove={allows(diagnosis.siteId, "claude.approve")} /> : null}
      </section>

      {/* Incidents */}
      <section id="incidentes" className="glass scroll-mt-4 p-4 sm:p-5" aria-labelledby="inc-title">
        <div className="mb-4 flex items-end justify-between gap-3 px-1">
          <div>
            <p className="eyebrow">Últimas 24 h</p>
            <h2 id="inc-title" className="mt-1 text-[15px] font-semibold text-ink">
              Incidentes
              <span className="ml-2 align-middle font-mono text-[11px] font-normal text-ink-faint">
                {open.length} {open.length === 1 ? "aberto" : "abertos"} · {incidents.length - open.length} {incidents.length - open.length === 1 ? "resolvido" : "resolvidos"}
              </span>
            </h2>
          </div>
          <Link href={`/incidentes${siteQ ? `?${siteQ}` : ""}`} className="shrink-0 font-mono text-[11px] text-ink-soft hover:text-ink">
            ver todos →
          </Link>
        </div>
        {incidents.length ? (
          <div className="stack-grid grid grid-cols-1 gap-3 lg:grid-cols-2">
            {incidents.map((i) => (
              <IncidentCard key={i.id} i={i} canAsk={allows(i.siteId, "claude.ask")} />
            ))}
          </div>
        ) : (
          <p className="px-1 py-3 text-[13px] text-ink-soft">Nenhum incidente nas últimas 24 h.</p>
        )}
      </section>

      {!ownsAny ? <p className="px-1 font-mono text-[11px] text-ink-faint">Você vê só os sites para os quais foi convidado. Para mudar seu acesso, fale com o dono do site.</p> : null}
    </AppShell>
  );
}
