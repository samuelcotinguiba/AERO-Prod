import { Plug } from "lucide-react";
import Link from "next/link";
import { AppShell, PageHeader } from "@/components/app-shell";
import { CloudPanel } from "@/components/integrations/cloud-panel";
import { GithubPanel } from "@/components/integrations/github-panel";
import { UptimePanel } from "@/components/integrations/uptime-panel";
import { PersonaSwitcher, SiteSwitcher } from "@/components/site-switcher";
import { DEMO_PERSONAS, getAccess, isDemo } from "@/lib/access";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { getUptime } from "@/lib/uptime-server";

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const persona = typeof params.como === "string" ? params.como : undefined;
  const [access, uptime] = await Promise.all([getAccess(persona), getUptime()]);
  const sites = access?.sites ?? [];
  const requested = typeof params.site === "string" ? params.site : null;
  const site = sites.find((s) => s.siteId === requested) ?? sites[0] ?? null;

  return (
    <AppShell active="integrations" transitionKey={`${site?.siteId ?? "none"}-${persona ?? "voce"}`}>
      <div className="relative z-30">
        <PageHeader eyebrow={site ? `${site.name} · integrações` : "Integrações"} title="Integrações">
          {isDemo() ? <PersonaSwitcher personas={DEMO_PERSONAS} current={persona ?? "voce"} /> : null}
          {sites.length ? (
            <SiteSwitcher allowAll={false} sites={sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={site?.siteId ?? null} />
          ) : null}
        </PageHeader>
      </div>

      {site ? (
        <>
          <CloudPanel key={`cloud-${site.siteId}`} siteId={site.siteId} siteName={site.name} />
          <UptimePanel key={site.siteId} siteId={site.siteId} siteName={site.name} />
          <GithubPanel key={`gh-${site.siteId}`} siteId={site.siteId} />
        </>
      ) : (
        <section className="glass flex flex-col items-center gap-3 p-10 text-center">
          <span className="tile flex size-12 items-center justify-center">
            <Plug className="size-6 text-primary" />
          </span>
          <h2 className="text-[15px] font-semibold text-ink">Crie um site primeiro</h2>
          <p className="max-w-sm text-[13px] text-ink-soft">As integrações ficam dentro de um site, para você escolher quem vê cada coisa.</p>
          <Link href="/sites" className="btn btn-ghost mt-2">
            Ver sites
          </Link>
        </section>
      )}
    </AppShell>
  );
}
