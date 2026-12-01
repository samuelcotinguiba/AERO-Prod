import { Bell, BellRing, CalendarDays, ChevronRight } from "lucide-react";
import Link from "next/link";
import { AppShell, PageHeader } from "@/components/app-shell";
import { PushDevice } from "@/components/notifications/push-device";
import { AlertRules } from "@/components/sites/alert-rules";
import { MaintenancePanel } from "@/components/sites/maintenance-panel";
import { PersonaSwitcher, SiteSwitcher } from "@/components/site-switcher";
import { DEMO_PERSONAS, getAccess, isDemo } from "@/lib/access";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { getUptime } from "@/lib/uptime-server";

/** Alerts: the site's rules (what opens an incident) + how this person gets told (push on this device, preferences). */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const persona = typeof params.como === "string" ? params.como : undefined;
  const [access, uptime] = await Promise.all([getAccess(persona), getUptime()]);
  // Rules are visible to whoever sees the site's incidents (editing is checked by the API).
  const sites = (access?.sites ?? []).filter((s) => s.permissions.includes("incidents.view"));
  const requested = typeof params.site === "string" ? params.site : null;
  const site = sites.find((s) => s.siteId === requested) ?? sites[0] ?? null;

  return (
    <AppShell active="alerts" transitionKey={`alerts-${site?.siteId ?? "none"}-${persona ?? "voce"}`}>
      <div className="relative z-30">
        <PageHeader eyebrow={site ? `${site.name} · alertas` : "Alertas"} title="Alertas">
          {isDemo() ? <PersonaSwitcher personas={DEMO_PERSONAS} current={persona ?? "voce"} /> : null}
          {sites.length ? (
            <SiteSwitcher allowAll={false} sites={sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={site?.siteId ?? null} />
          ) : null}
        </PageHeader>
      </div>

      {site ? (
        <>
          <MaintenancePanel key={`mnt-${site.siteId}`} siteId={site.siteId} siteName={site.name} />
          <AlertRules key={site.siteId} siteId={site.siteId} />
          <div className="grid gap-4 lg:grid-cols-2">
            <PushDevice className="" />
            <Link href="/conta/notificacoes" className="glass group flex items-center gap-3 p-4 sm:p-5 hover:border-secondary/40">
              <span className="tile flex size-10 shrink-0 items-center justify-center">
                <BellRing className="size-5 text-ember" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink">Seus avisos por site</span>
                <span className="block text-[12px] leading-relaxed text-ink-soft">
                  Escolha de quais sites você recebe push, a gravidade mínima (tudo, atenção ou só crítico) e o resumo por e-mail.
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" />
            </Link>
            <Link href="/conta/agenda" className="glass group flex items-center gap-3 p-4 sm:p-5 hover:border-secondary/40 lg:col-span-2">
              <span className="tile flex size-10 shrink-0 items-center justify-center">
                <CalendarDays className="size-5 text-ember" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink">Google Agenda</span>
                <span className="block text-[12px] leading-relaxed text-ink-soft">Incidentes abertos e prazos dos cartões num calendário “Aero” só seu. O bloco fecha sozinho quando o incidente resolve.</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </>
      ) : (
        <section className="glass flex flex-col items-center gap-3 p-10 text-center">
          <span className="tile flex size-12 items-center justify-center">
            <Bell className="size-6 text-primary" />
          </span>
          <h2 className="text-[15px] font-semibold text-ink">Nenhum site com alertas para você</h2>
          <p className="max-w-sm text-[13px] text-ink-soft">Os alertas ficam dentro de um site. Crie um site ou peça acesso para ver incidentes.</p>
          <Link href="/sites" className="btn btn-ghost mt-2">
            Ver sites
          </Link>
        </section>
      )}
    </AppShell>
  );
}
