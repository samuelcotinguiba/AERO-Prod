import { Activity, ChevronLeft, ChevronRight, CircleCheck, FileBarChart, Siren, SquareKanban, Wrench } from "lucide-react";
import Link from "next/link";
import { AppShell, PageHeader } from "@/components/app-shell";
import { PrintButton } from "@/components/print-button";
import { SiteSwitcher } from "@/components/site-switcher";
import { Severity } from "@/components/status";
import { getAccess } from "@/lib/access";
import { getReport } from "@/lib/report-server";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { getUptime } from "@/lib/uptime-server";

const tz = "America/Sao_Paulo";
const day = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: tz });
/** "2 d 7 h", "1 h 25 min", "3 min" (same wording as the API). */
const minutesPt = (min: number) => {
  if (min < 60) return `${min} min`;
  if (min < 1440) return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
};
const pctTxt = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);

function Block({ icon: Icon, title, children }: { icon: typeof Activity; title: string; children: React.ReactNode }) {
  return (
    <section className="glass report-block flex flex-col gap-3 p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
        <Icon className="size-4 text-ember" /> {title}
      </h2>
      {children}
    </section>
  );
}

function Num({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="eyebrow">{label}</span>
      <span className="text-[24px] font-semibold leading-none tracking-tight text-ink">{value}</span>
      {hint ? <span className="text-[11px] text-ink-faint">{hint}</span> : null}
    </div>
  );
}

/** Monthly report per site: availability, incidents, board and maintenance; prints as a clean PDF. */
export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const [access, uptime] = await Promise.all([getAccess(), getUptime()]);
  const sites = access?.sites ?? [];
  const requested = typeof params.site === "string" ? params.site : null;
  const site = sites.find((s) => s.siteId === requested) ?? sites[0] ?? null;
  const month = typeof params.mes === "string" ? params.mes : undefined;
  const r = site ? await getReport(site.siteId, month) : null;
  const link = (m: string) => `/relatorio?site=${site?.siteId ?? ""}&mes=${m}`;

  return (
    <AppShell active="incidents" transitionKey={`rep-${site?.siteId ?? "none"}-${month ?? "now"}`}>
      <PageHeader eyebrow={site ? `${site.name} · relatório mensal` : "Relatório mensal"} title={r && !("error" in r) ? `Relatório de ${r.label}` : "Relatório mensal"}>
        {sites.length ? (
          <div className="no-print">
            <SiteSwitcher allowAll={false} sites={sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={site?.siteId ?? null} />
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

      {!site ? (
        <section className="glass p-8 text-center text-[13px] text-ink-soft">Crie um site para ter relatórios.</section>
      ) : !r ? (
        <section className="glass p-8 text-center text-[13px] text-ink-soft">Não consegui montar o relatório agora. Tente de novo em instantes.</section>
      ) : "error" in r ? (
        <section className="glass p-8 text-center text-[13px] text-ink-soft">{r.error}</section>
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
