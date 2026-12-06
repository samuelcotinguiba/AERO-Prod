import { Activity, ChevronLeft, ChevronRight, CircleCheck, FileBarChart, Siren, SquareKanban, Wrench } from "lucide-react";
import Link from "next/link";
import { AppShell, PageHeader } from "@/components/app-shell";
import { PrintButton } from "@/components/print-button";
import { GeneralReportView } from "@/components/report/general-report";
import { Block, Num, day, minutesPt, pctTxt } from "@/components/report/parts";
import { SiteSwitcher } from "@/components/site-switcher";
import { Severity } from "@/components/status";
import { getAccess } from "@/lib/access";
import { getGeneralReport, getReport, type GeneralReport, type SiteReport } from "@/lib/report-server";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { getUptime } from "@/lib/uptime-server";

/**
 * Monthly report. With "Todos os sites" (no ?site=, more than one site) it is the general report: every
 * site side by side, traffic, costs and providers. With a site, that site's month. Both print as a clean PDF.
 */
export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const [access, uptime] = await Promise.all([getAccess(), getUptime()]);
  const sites = access?.sites ?? [];
  const requested = typeof params.site === "string" ? params.site : null;
  const general = !sites.some((s) => s.siteId === requested) && sites.length > 1;
  const site = general ? null : (sites.find((s) => s.siteId === requested) ?? sites[0] ?? null);
  const month = typeof params.mes === "string" ? params.mes : undefined;
  const g: GeneralReport | { error: string } | null = general ? await getGeneralReport(month) : null;
  const one: SiteReport | { error: string } | null = site ? await getReport(site.siteId, month) : null;
  const r = general ? g : one;
  const link = (m: string) => (general ? `/relatorio?mes=${m}` : `/relatorio?site=${site?.siteId ?? ""}&mes=${m}`);

  return (
    <AppShell active="incidents" transitionKey={`rep-${general ? "all" : (site?.siteId ?? "none")}-${month ?? "now"}`}>
      <PageHeader
        eyebrow={general ? `Todos os sites · relatório geral` : site ? `${site.name} · relatório mensal` : "Relatório mensal"}
        title={r && !("error" in r) ? `Relatório de ${r.label}` : "Relatório mensal"}
      >
        {sites.length ? (
          <div className="no-print">
            <SiteSwitcher sites={sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={site?.siteId ?? null} />
          </div>
        ) : null}
        {r && !("error" in r) ? (
          <div className="no-print flex items-center gap-1">
            <Link href={link(r.prev)} aria-label="Mês anterior" className="btn btn-ghost size-9 px-0">
              <ChevronLeft className="size-4" />
            </Link>
            {r.next ? (
              <Link href={link(r.next)} aria-label="Próximo mês" className="btn btn-ghost size-9 px-0">
                <ChevronRight className="size-4" />
              </Link>
            ) : null}
            <PrintButton />
          </div>
        ) : null}
      </PageHeader>

      {!sites.length ? (
        <section className="glass p-8 text-center text-[13px] text-ink-soft">Crie um site para ter relatórios.</section>
      ) : !r ? (
        <section className="glass p-8 text-center text-[13px] text-ink-soft">Não consegui montar o relatório agora. Tente de novo em instantes.</section>
      ) : "error" in r ? (
        <section className="glass p-8 text-center text-[13px] text-ink-soft">{r.error}</section>
      ) : !("site" in r) ? (
        <>
          <p className="px-1 text-[12px] text-ink-faint">
            Todos os sites · {r.label}
            {r.partial ? ` · parcial, até ${day(r.until)}` : ""} · comparado com {r.prevLabel}
          </p>
          <GeneralReportView r={r} month={r.month} />
        </>
      ) : (
        <>
          <p className="px-1 text-[12px] text-ink-faint">
            {r.site.name} · {r.label}
            {r.partial ? ` · parcial, até ${day(r.until)}` : ""}
          </p>

          <div className="grid gap-4 lg:grid-cols-2">
            {r.uptime ? (
              <Block icon={Activity} title="Disponibilidade">
                {r.uptime.endpoints.length ? (
                  <>
                    <div className="grid grid-cols-2 gap-4">
                      <Num label="No ar" value={pctTxt(r.uptime.overall.pct)} hint={`${r.uptime.endpoints.length} ${r.uptime.endpoints.length === 1 ? "endereço" : "endereços"} no Uptime HTTP`} />
                      <Num label="Fora do ar (aprox.)" value={r.uptime.overall.pct === null ? "—" : minutesPt(r.uptime.overall.downMinutes)} hint="pelas checagens" />
                    </div>
                    <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
                      {r.uptime.endpoints.map((e) => (
                        <li key={e.name} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                          <span className="min-w-0 truncate text-ink">{e.name}</span>
                          <span className="shrink-0 font-mono text-[11px] text-ink-soft">
                            {pctTxt(e.pct)} · fora {e.down}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="text-[13px] text-ink-soft">Este site não tem endereços no Uptime HTTP, então não há medição de disponibilidade.</p>
                )}
              </Block>
            ) : null}

            {r.incidents ? (
              <Block icon={Siren} title="Incidentes">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Num label="Total" value={String(r.incidents.total)} hint={`${r.incidents.critical} ${r.incidents.critical === 1 ? "crítico" : "críticos"} · ${r.incidents.warning} de atenção`} />
                  <Num label="Ainda abertos" value={String(r.incidents.open)} />
                  <Num label="Tempo médio" value={r.incidents.mttr ?? "—"} hint="até resolver" />
                  <Num label="Mais longo" value={r.incidents.longest ?? "—"} />
                </div>
                {r.incidents.list.length ? (
                  <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
                    {r.incidents.list.map((i) => (
                      <li key={i.id}>
                        <Link href={`/incidentes/${i.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-raised/60">
                          <Severity severity={i.severity} />
                          <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{i.title}</span>
                          {/* Phones: the date goes on its own line so the title isn't squeezed. */}
                          <span className="w-full font-mono text-[10px] text-ink-faint sm:w-auto">
                            {day(i.openedAt)} · {i.duration ? `durou ${i.duration}` : "aberto"}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="flex items-center gap-2 text-[13px] text-ink-soft">
                    <CircleCheck className="size-4 text-ok" /> Nenhum incidente neste mês.
                  </p>
                )}
              </Block>
            ) : null}

            {r.cards ? (
              <Block icon={SquareKanban} title="Quadro">
                <div className="grid grid-cols-3 gap-4">
                  <Num label="Criados" value={String(r.cards.created)} />
                  <Num label="Concluídos" value={String(r.cards.completed)} />
                  <Num label="Atrasados agora" value={String(r.cards.overdue)} />
                </div>
              </Block>
            ) : null}

            {r.maintenance ? (
              <Block icon={Wrench} title="Manutenção">
                <div className="grid grid-cols-2 gap-4">
                  <Num label="Janelas" value={String(r.maintenance.windows)} />
                  <Num label="Horas" value={r.maintenance.hours.toLocaleString("pt-BR")} hint="alertas silenciados" />
                </div>
              </Block>
            ) : null}
          </div>

          <p className="flex items-center gap-1.5 px-1 font-mono text-[10px] text-ink-faint">
            <FileBarChart className="size-3" /> Gerado pelo Aero · {day(new Date().toISOString())}
          </p>
        </>
      )}
    </AppShell>
  );
}
