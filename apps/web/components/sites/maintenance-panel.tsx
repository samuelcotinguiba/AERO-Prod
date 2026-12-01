"use client";

import { CalendarClock, LoaderCircle, Wrench, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FormError } from "@/components/auth/fields";
import { ApiError, api } from "@/lib/api";

interface MaintenanceWindow {
  id: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
  by: string | null;
  state: "active" | "scheduled" | "done";
}
interface MaintenanceView {
  canManage: boolean;
  quick: number[];
  windows: MaintenanceWindow[];
}

const tz = "America/Sao_Paulo";
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: tz });
const hm = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
const dur = (m: number) => (m < 60 ? `${m} min` : `${m / 60} h`);
/** "2026-12-01T22:00" in the browser's local time, for datetime-local inputs. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/**
 * Alertas → Manutenção: while a window is on, this site's rules don't open incidents (or push).
 * If something is still broken when it ends, the incident opens right away.
 */
export function MaintenancePanel({ siteId, siteName }: { siteId: string; siteName: string }) {
  const [data, setData] = useState<MaintenanceView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [plan, setPlan] = useState(false);
  const [start, setStart] = useState(() => localInput(new Date(Date.now() + 60 * 60_000)));
  const [end, setEnd] = useState(() => localInput(new Date(Date.now() + 2 * 60 * 60_000)));
  const base = `/api/sites/${siteId}/maintenance`;

  const load = useCallback(
    () =>
      api<MaintenanceView>(base)
        .then(setData)
        .catch(() => setError("Não consegui carregar as manutenções. Rode npm run db:migrate se acabou de atualizar.")),
    [base],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError(e instanceof ApiError && e.message && e.message !== e.code ? e.message : "Não deu certo. Tente de novo.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  const active = data?.windows.find((w) => w.state === "active") ?? null;
  const upcoming = data?.windows.filter((w) => w.state === "scheduled") ?? [];
  const past = data?.windows.filter((w) => w.state === "done") ?? [];

  return (
    <section className={`glass flex flex-col gap-4 p-5 sm:p-6 ${active ? "border-warn/40" : ""}`} aria-labelledby="mnt-title">
      <header className="flex items-start gap-3">
        <span className="tile flex size-10 shrink-0 items-center justify-center">
          <Wrench className={`size-5 ${active ? "text-warn" : "text-ember"}`} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="mnt-title" className="text-[15px] font-semibold text-ink">
            Manutenção
          </h2>
          <p className="text-[12px] leading-relaxed text-ink-soft">
            Vai mexer em {siteName}? Marque uma janela: os alertas não tocam nesse período. Se algo continuar quebrado quando ela acabar, o incidente abre na hora.
          </p>
        </div>
      </header>

      <FormError message={error} />

      {!data ? (
        error ? null : <div className="h-20 animate-pulse rounded-[10px] bg-raised/40" />
      ) : (
        <>
          {active ? (
            <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-warn/40 bg-warn/[0.07] px-3 py-2.5" role="status">
              <Wrench className="size-4 shrink-0 text-warn" />
              <span className="min-w-0 flex-1 text-[13px] text-ink">
                <b>Em manutenção até {hm(active.endsAt)}</b> · alertas silenciados
                {active.reason ? <span className="block truncate text-[12px] text-ink-soft">{active.reason}</span> : null}
              </span>
              {data.canManage ? (
                <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" disabled={!!busy} onClick={() => run(`end-${active.id}`, () => api(`${base}/${active.id}`, { method: "DELETE" }))}>
                  {busy === `end-${active.id}` ? <LoaderCircle className="size-3.5 animate-spin" /> : null} Encerrar agora
                </button>
              ) : null}
            </div>
          ) : null}

          {data.canManage ? (
            <div className="flex flex-col gap-3">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={140}
                placeholder="Motivo (opcional): atualizar o checkout, trocar o banco…"
                aria-label="Motivo da manutenção"
                className="well h-10 px-3 text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-medium text-ink-soft">{active ? "Estender: nova janela a partir de agora" : "Começar agora por"}</span>
                {data.quick.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="btn btn-ghost h-8 px-3 text-[12px]"
                    disabled={!!busy}
                    onClick={async () => {
                      if (await run(`q-${m}`, () => api(base, { method: "POST", json: { minutes: m, reason: reason || undefined } }))) setReason("");
                    }}
                  >
                    {busy === `q-${m}` ? <LoaderCircle className="size-3.5 animate-spin" /> : null} {dur(m)}
                  </button>
                ))}
                <button type="button" className="btn btn-ghost h-8 px-3 text-[12px]" onClick={() => setPlan((p) => !p)} aria-expanded={plan}>
                  <CalendarClock className="size-3.5" /> Agendar
                </button>
              </div>
              {plan ? (
                <div className="well flex flex-wrap items-end gap-3 p-3">
                  <label className="flex flex-col gap-1 text-[12px] text-ink-soft">
                    Início
                    <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-[8px] border border-line bg-bg px-2 py-1.5 text-[13px] text-ink [color-scheme:dark]" />
                  </label>
                  <label className="flex flex-col gap-1 text-[12px] text-ink-soft">
                    Fim
                    <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-[8px] border border-line bg-bg px-2 py-1.5 text-[13px] text-ink [color-scheme:dark]" />
                  </label>
                  <button
                    type="button"
                    className="btn btn-ember h-9 px-4 text-xs"
                    disabled={!!busy}
                    onClick={async () => {
                      const ok = await run("plan", () =>
                        api(base, { method: "POST", json: { startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), reason: reason || undefined } }),
                      );
                      if (ok) {
                        setPlan(false);
                        setReason("");
                      }
                    }}
                  >
                    {busy === "plan" ? <LoaderCircle className="size-3.5 animate-spin" /> : null} Agendar janela
                  </button>
                </div>
              ) : null}
            </div>
          ) : !active ? (
            <p className="text-[12px] text-ink-faint">Só quem gerencia os incidentes deste site pode marcar manutenção.</p>
          ) : null}

          {upcoming.length || past.length ? (
            <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
              {[...upcoming, ...past].map((w) => (
                <li key={w.id} className={`flex items-center gap-3 px-3 py-2 ${w.state === "done" ? "opacity-60" : ""}`}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] text-ink">
                      {when(w.startsAt)} → {hm(w.endsAt)}
                      <span className="ml-2 font-mono text-[10px] text-ink-faint">{w.state === "scheduled" ? "agendada" : "concluída"}</span>
                    </span>
                    {w.reason || w.by ? (
                      <span className="block truncate text-[11px] text-ink-faint">
                        {w.reason ?? ""}
                        {w.reason && w.by ? " · " : ""}
                        {w.by ? `por ${w.by}` : ""}
                      </span>
                    ) : null}
                  </span>
                  {w.state === "scheduled" && data.canManage ? (
                    <button type="button" aria-label="Cancelar janela" className="btn btn-ghost size-8 px-0" disabled={!!busy} onClick={() => run(`c-${w.id}`, () => api(`${base}/${w.id}`, { method: "DELETE" }))}>
                      {busy === `c-${w.id}` ? <LoaderCircle className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
