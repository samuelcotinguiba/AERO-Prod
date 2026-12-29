import { Activity, ArrowRight, Boxes, CircleCheck, Coins, Gauge, LayoutList, Moon, Plug, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { StatusPill } from "@/components/status";
import type { GeneralReport } from "@/lib/report-server";
import { Block, Delta, Num, day, intTxt, money, pctTxt } from "./parts";

const pp = (cur: number | null, prev: number | null) => (cur === null || prev === null ? null : Math.round((cur - prev) * 100) / 100);
const hourBr = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** Small list of names ("—" when empty). */
function Names({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <span className="text-[12px] text-ink-faint">{empty}</span>;
  return <span className="text-[12px] text-ink">{items.slice(0, 6).join(", ") + (items.length > 6 ? ` e mais ${items.length - 6}` : "")}</span>;
}

/**
 * General report (/relatorio with "Todos os sites"): summary with the previous month, sites side by side,
 * traffic and performance, costs (cloud + own Claude spend) and providers/resources. Every block comes
 * already cut by permission from the API; a missing block means "you can't see this".
 */
export function GeneralReportView({ r, month }: { r: GeneralReport; month: string }) {
  const s = r.summary;
  const prevLabel = r.prevLabel;
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Summary */}
        <Block icon={LayoutList} title={`Resumo de ${s.sites} ${s.sites === 1 ? "site" : "sites"}`} wide>
          <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
            {s.uptime ? (
              <Num label="No ar" value={pctTxt(s.uptime.cur)} hint={s.uptime.downtime ? `fora ${s.uptime.downtime} (aprox.)` : "sem Uptime HTTP"}>
                <Delta change={pp(s.uptime.cur, s.uptime.prev)} better="up" prevLabel={prevLabel} unit=" p.p." />
              </Num>
            ) : null}
            {s.incidents ? (
              <Num label="Incidentes" value={String(s.incidents.cur ?? 0)} hint={`${s.incidents.critical} ${s.incidents.critical === 1 ? "crítico" : "críticos"} · ${s.incidents.open} ${s.incidents.open === 1 ? "aberto" : "abertos"}`}>
                <Delta change={s.incidents.change} better="down" prevLabel={prevLabel} />
              </Num>
            ) : null}
            {s.mttr ? (
              <Num label="Tempo médio" value={s.mttr.text ?? "—"} hint="até resolver">
                <Delta change={s.mttr.change} better="down" prevLabel={prevLabel} />
              </Num>
            ) : null}
            {s.cardsDone ? (
              <Num label="Cartões concluídos" value={String(s.cardsDone.cur ?? 0)}>
                <Delta change={s.cardsDone.change} better="up" prevLabel={prevLabel} />
              </Num>
            ) : null}
          </div>
        </Block>

        {/* Sites side by side */}
        <Block icon={Boxes} title="Comparação entre sites" wide>
          <p className="text-[12px] text-ink-faint">Do que mais precisa de atenção para o que menos: menor disponibilidade primeiro, depois mais incidentes. Toque num site para abrir o relatório dele.</p>
          {/* Phones: one card per site. */}
          <ul className="flex flex-col gap-2 sm:hidden">
            {r.sites.map((x) => (
              <li key={x.id}>
                <Link href={`/relatorio?site=${x.id}&mes=${month}`} className="well flex flex-col gap-2 rounded-[12px] p-3">
                  <span className="flex items-center justify-between gap-2 text-[14px] font-medium text-ink">
                    {x.name} <ArrowRight className="size-3.5 text-ink-faint" />
                  </span>
                  <span className="grid grid-cols-3 gap-2 font-mono text-[11px] text-ink-soft">
                    <span>
                      <span className="block text-ink-faint">no ar</span>
                      {x.allowed.uptime ? pctTxt(x.uptimePct) : "sem acesso"}
                    </span>
                    <span>
                      <span className="block text-ink-faint">incidentes</span>
                      {x.allowed.incidents ? `${x.incidents ?? 0}${x.critical ? ` · ${x.critical} crít.` : ""}` : "sem acesso"}
                    </span>
                    <span>
                      <span className="block text-ink-faint">cartões</span>
                      {x.allowed.board ? `${x.cardsDone ?? 0} feitos` : "sem acesso"}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {/* Larger screens: a table. */}
          <div className="hidden overflow-x-auto rounded-[10px] border border-line sm:block">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead className="border-b border-line text-[11px] text-ink-faint">
                <tr>
                  <th className="px-3 py-2 font-medium">Site</th>
                  <th className="px-3 py-2 font-medium">No ar</th>
                  <th className="px-3 py-2 font-medium">Incidentes</th>
                  <th className="px-3 py-2 font-medium">Tempo médio</th>
                  <th className="px-3 py-2 font-medium">Cartões</th>
                  <th className="px-3 py-2 font-medium">Manutenção</th>
                  <th className="px-3 py-2 font-medium">Requisições</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {r.sites.map((x) => (
                  <tr key={x.id} className="hover:bg-raised/60">
                    <td className="px-3 py-2">
                      <Link href={`/relatorio?site=${x.id}&mes=${month}`} className="font-medium text-ink hover:underline">
                        {x.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2 font-mono text-[12px] text-ink-soft">{x.allowed.uptime ? pctTxt(x.uptimePct) : "—"}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-ink-soft">
                      {x.allowed.incidents ? (
                        <>
                          {x.incidents ?? 0}
                          {x.critical ? <span className="text-danger"> · {x.critical} crít.</span> : null}
                          {x.prevIncidents !== null ? <span className="text-ink-faint"> (antes {x.prevIncidents})</span> : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[12px] text-ink-soft">{x.allowed.incidents ? (x.mttr ?? "—") : "—"}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-ink-soft">{x.allowed.board ? `${x.cardsDone ?? 0} feitos · ${x.cardsCreated ?? 0} novos` : "—"}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-ink-soft">{x.maintenanceHours !== null ? `${x.maintenanceHours.toLocaleString("pt-BR")} h` : "—"}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-ink-soft">{intTxt(x.requests)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-ink-faint">"—" quando não há medição ou você não tem acesso àquele dado no site.</p>
        </Block>

        {/* Traffic and performance */}
        {r.traffic ? (
          <Block icon={Activity} title="Tráfego e desempenho">
            <div className="grid grid-cols-2 gap-4">
              <Num label="Requisições" value={intTxt(r.traffic.requests.cur)} hint={r.traffic.requests.cur === null ? "nenhum provedor informou requisições" : undefined}>
                <Delta change={r.traffic.requests.change} better="none" prevLabel={prevLabel} />
              </Num>
              {r.traffic.latency ? (
                <Num label="Latência média" value={r.traffic.latency.avgMs.cur === null ? "—" : `${r.traffic.latency.avgMs.cur} ms`} hint={r.traffic.latency.worstP95Ms !== null ? `pior hora (p95): ${r.traffic.latency.worstP95Ms} ms` : undefined}>
                  <Delta change={r.traffic.latency.avgMs.change} better="down" prevLabel={prevLabel} />
                </Num>
              ) : (
                <Num label="Latência" value="—" hint="precisa de endereços no Uptime HTTP" />
              )}
            </div>
            {r.traffic.peak ? (
              <p className="text-[12px] text-ink-soft">
                Pico do mês: <b className="text-ink">{intTxt(r.traffic.peak.requests)}</b> requisições na hora de {hourBr(r.traffic.peak.at)}.
              </p>
            ) : null}
            {r.traffic.byProvider.length ? (
              <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
                {r.traffic.byProvider.map((p) => (
                  <li key={p.name} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-[13px]">
                    <span className="text-ink">{p.name}</span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-[12px] text-ink-soft">{intTxt(p.cur)}</span>
                      <Delta change={p.change} better="none" prevLabel={prevLabel} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-[11px] text-ink-faint">Só números somados por hora. O Aero não guarda IP nem dado de quem visita os sites.</p>
          </Block>
        ) : null}

        {/* Costs */}
        <Block icon={Coins} title="Custos">
          {r.costs.cloud.length ? (
            <ul className="flex flex-col gap-3">
              {r.costs.cloud.map((c) => (
                <li key={c.name} className="flex flex-col gap-1.5">
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-[13px] text-ink">
                      {c.provider} · {c.name}
                    </span>
                    <span className="text-[18px] font-semibold text-ink">
                      {c.cur === null ? "—" : money(c.cur, c.currency)}
                      {c.approx ? <span className="ml-1 text-[11px] font-normal text-ink-faint">aprox.</span> : null}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-x-3 font-mono text-[11px] text-ink-faint">
                    {c.forecast !== null ? <span>previsão do mês: {money(c.forecast, c.currency)}</span> : null}
                    <Delta change={c.change} better="down" prevLabel={prevLabel} />
                  </span>
                  {c.services.length ? <span className="text-[11px] text-ink-soft">{c.services.map((x) => `${x.name} ${money(x.amount, c.currency)}`).join(" · ")}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-ink-soft">{r.costs.cloudAllowed ? "Nenhuma conta de nuvem com custo neste mês (o Aero lê o custo da AWS e do Azure)." : "Você não vê custos de nuvem nestes sites."}</p>
          )}
          <div className="flex flex-col gap-1 rounded-[10px] border border-line px-3 py-2.5">
            <span className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13px] text-ink">Claude (sua chave)</span>
              <span className="text-[18px] font-semibold text-ink">{money(r.costs.claude.cur ?? 0)}</span>
            </span>
            <span className="text-[11px] text-ink-faint">
              {r.costs.claude.diagnoses} {r.costs.claude.diagnoses === 1 ? "diagnóstico pedido" : "diagnósticos pedidos"} · {r.costs.claude.auto} {r.costs.claude.auto === 1 ? "automático" : "automáticos"}
              {r.costs.claude.byModel.length ? ` · ${r.costs.claude.byModel.map((m) => `${m.model} ${money(m.cost)}`).join(" · ")}` : ""}
            </span>
            <Delta change={r.costs.claude.change} better="down" prevLabel={prevLabel} />
          </div>
        </Block>

        {/* Providers and resources */}
        <Block icon={Plug} title="Provedores e recursos" wide>
          {r.providers.integrations.length ? (
            <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
              {r.providers.integrations.map((i) => (
                <li key={i.id} className="flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <span className="min-w-0 text-[13px] text-ink">
                    {i.provider}
                    {i.name !== i.provider ? <span className="text-ink-soft"> · {i.name}</span> : null}
                    <span className="text-ink-faint"> · {i.resources} {i.resources === 1 ? "recurso" : "recursos"}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-3">
                    {i.sync ? (
                      <span className={`font-mono text-[11px] ${i.sync.failed ? "text-warn" : "text-ink-faint"}`}>
                        {intTxt(i.sync.ok)} coletas ok{i.sync.failed ? ` · ${intTxt(i.sync.failed)} com falha` : ""}
                      </span>
                    ) : null}
                    <StatusPill status={i.status} />
                  </span>
                  {i.lastError ? <span className="text-[11px] text-warn sm:basis-full">{i.lastError}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-ink-soft">Nenhuma integração ligada a estes sites.</p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <span className="eyebrow">Novos no mês</span>
              <Names items={r.providers.resources.new} empty="nenhum" />
            </div>
            <div className="flex flex-col gap-1">
              <span className="eyebrow">Sumiram do provedor</span>
              <Names items={r.providers.resources.missing} empty="nenhum" />
            </div>
            <div className="flex flex-col gap-1">
              <span className="eyebrow">Removidos no mês</span>
              <Names items={r.providers.resources.removed} empty="nenhum" />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="eyebrow">Recursos instáveis no mês</span>
            {r.providers.unstable.length ? (
              <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
                {r.providers.unstable.map((u) => (
                  <li key={u.id}>
                    <Link href={`/recursos/${u.id}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-[13px] hover:bg-raised/60">
                      <span className="min-w-0 truncate text-ink">
                        {u.name} <span className="text-ink-faint">· {u.provider}</span>
                      </span>
                      <span className="flex items-center gap-3 font-mono text-[11px] text-ink-soft">
                        {u.down ? (
                          <span className="inline-flex items-center gap-1">
                            <TriangleAlert className="size-3 text-danger" /> caiu {u.down}×
                          </span>
                        ) : null}
                        {u.degraded ? (
                          <span className="inline-flex items-center gap-1">
                            <Gauge className="size-3 text-warn" /> lento {u.degraded}×
                          </span>
                        ) : null}
                        {u.sleeping ? (
                          <span className="inline-flex items-center gap-1">
                            <Moon className="size-3 text-dim" /> dormiu {u.sleeping}×
                          </span>
                        ) : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-[13px] text-ink-soft">
                <CircleCheck className="size-4 text-ok" /> Nenhum recurso caiu, ficou lento ou dormiu neste mês.
              </p>
            )}
          </div>
        </Block>
      </div>
      <p className="px-1 font-mono text-[10px] text-ink-faint">Gerado pelo Aero · {day(new Date().toISOString())}</p>
    </>
  );
}
