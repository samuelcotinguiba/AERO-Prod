import { AlertOctagon, Boxes, ChevronRight, CircleCheck, X } from "lucide-react";
import Link from "next/link";
import { AppShell, PageHeader } from "@/components/app-shell";
import { LinkTabs } from "@/components/link-tabs";
import { PersonaSwitcher, SiteSwitcher } from "@/components/site-switcher";
import { StatusDot, StatusPill } from "@/components/status";
import { DEMO_PERSONAS, getAccess, isDemo } from "@/lib/access";
import { PROVIDER_NAME } from "@/lib/incidents-server";
import { getResources, type ResourceRow } from "@/lib/resources-server";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { getUptime } from "@/lib/uptime-server";

const PROBLEM = new Set(["down", "degraded"]);

export default async function ResourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined);
  const persona = one("como");
  const onlyProblems = one("estado") === "problemas";
  const provider = one("provedor") ?? null;

  const [access, uptime] = await Promise.all([getAccess(persona), getUptime()]);
  const sites = access?.sites ?? [];
  const selected = sites.find((s) => s.siteId === one("site"))?.siteId ?? null;
  const everything = (await getResources(selected ?? undefined)) ?? [];
  // ?provedor=aws (from a provider card on the overview): only that provider's resources.
  const all = provider ? everything.filter((r) => r.provider === provider) : everything;
  const problems = all.filter((r) => PROBLEM.has(r.status) || r.openIncidents > 0);
  const list = onlyProblems ? problems : all;

  // Grouped by provider, in a stable order; problems first inside each group (the API already sorts).
  const groups = new Map<string, ResourceRow[]>();
  for (const r of list) groups.set(r.provider, [...(groups.get(r.provider) ?? []), r]);
  const order = ["http", "aws", "oracle", "cloudflare", "supabase", "render", "azure", "mongodb-atlas"];
  const sorted = [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));

  const href = (estado: string | null, prov: string | null = provider) => {
    const q = new URLSearchParams();
    if (selected) q.set("site", selected);
    if (prov) q.set("provedor", prov);
    if (estado) q.set("estado", estado);
    if (persona) q.set("como", persona);
    const s = q.toString();
    return `/recursos${s ? `?${s}` : ""}`;
  };
  const siteName = selected ? sites.find((s) => s.siteId === selected)?.name : null;

  return (
    <AppShell active="resources" transitionKey={`res-${selected ?? "all"}-${onlyProblems}-${provider ?? "all"}`}>
      <div className="relative z-30">
        <PageHeader eyebrow={siteName ? `${siteName} · recursos` : "Todos os sites · recursos"} title="Recursos">
          {isDemo() ? <PersonaSwitcher personas={DEMO_PERSONAS} current={persona ?? "voce"} /> : null}
          {sites.length ? <SiteSwitcher sites={sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={selected} /> : null}
        </PageHeader>
      </div>

      <section className="flex flex-wrap items-center gap-3" aria-label="Filtros">
        <LinkTabs
          label="Estado"
          items={[
            { href: href(null), label: `Todos · ${all.length}`, on: !onlyProblems },
            { href: href("problemas"), label: `Com problema · ${problems.length}`, on: onlyProblems },
          ]}
        />
        {provider ? (
          <Link href={href(onlyProblems ? "problemas" : null, null)} className="inline-flex items-center gap-1.5 rounded-full border border-ember/40 bg-ember/[0.06] px-3 py-1 text-[12px] text-ink hover:bg-ember/[0.1]">
            Só {PROVIDER_NAME[provider] ?? provider} <X className="size-3.5 text-ink-soft" aria-label="Mostrar todos os provedores" />
          </Link>
        ) : (
          <p className="text-[12px] text-ink-faint">Tudo o que o Aero acompanha nas suas integrações e no Uptime HTTP.</p>
        )}
      </section>

      {isDemo() ? (
        <Empty title="Disponível com dados reais" text="No modo demonstração não há recursos reais para listar." />
      ) : !all.length ? (
        <Empty
          title="Nenhum recurso ainda"
          text="Conecte uma nuvem ou adicione um endereço no Uptime HTTP em Integrações. Os recursos aparecem aqui assim que entram num site."
          link={{ href: "/integracoes", label: "Ir para Integrações" }}
        />
      ) : !list.length ? (
        <Empty ok title="Nenhum recurso com problema" text="Tudo no ar ou dormindo de propósito." />
      ) : (
        sorted.map(([provider, rows]) => (
          <section key={provider} className="glass p-3 sm:p-4" aria-labelledby={`p-${provider}`}>
            <h2 id={`p-${provider}`} className="mb-2 flex items-center gap-2 px-1 text-[14px] font-semibold text-ink">
              {PROVIDER_NAME[provider] ?? provider} <span className="font-mono text-[11px] font-normal text-ink-faint">{rows.length}</span>
            </h2>
            <ul className="flex flex-col divide-y divide-line">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link href={`/recursos/${r.id}`} className={`group flex items-center gap-3 rounded-[10px] px-2 py-2.5 hover:bg-raised/60 ${r.missing ? "opacity-60" : ""}`}>
                    <StatusDot status={r.status} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-ink">{r.name}</span>
                        {r.openIncidents ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ember/40 px-1.5 py-px font-mono text-[10px] text-ember">
                            <AlertOctagon className="size-3" /> {r.openIncidents}
                          </span>
                        ) : null}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-ink-faint">
                        {r.kindLabel}
                        {r.region && r.region !== "global" ? ` · ${r.region}` : ""}
                        {r.missing ? " · não encontrado no provedor" : r.detail ? ` · ${r.detail}` : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <StatusPill status={r.missing ? "unknown" : r.status} />
                      {!selected ? <span className="hidden max-w-40 truncate text-[10px] text-ink-faint sm:block">{r.sites.map((s) => s.name).join(", ")}</span> : null}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </AppShell>
  );
}

function Empty({ title, text, ok, link }: { title: string; text: string; ok?: boolean; link?: { href: string; label: string } }) {
  return (
    <section className="glass flex flex-col items-center gap-3 p-10 text-center">
      <span className="tile flex size-12 items-center justify-center">{ok ? <CircleCheck className="size-6 text-ok" /> : <Boxes className="size-6 text-primary" />}</span>
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      <p className="max-w-sm text-[13px] text-ink-soft">{text}</p>
      {link ? (
        <Link href={link.href} className="btn btn-ghost mt-2">
          {link.label}
        </Link>
      ) : null}
    </section>
  );
}
