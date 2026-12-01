"use client";

import { AlertTriangle, CalendarCheck, CalendarDays, CalendarX, Check, ExternalLink, KeyRound, LoaderCircle, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { AccountTabs } from "@/components/account-tabs";
import { AppShell, PageHeader } from "@/components/app-shell";
import { FormError } from "@/components/auth/fields";
import Link from "next/link";
import { ApiError, api, relativeTime, type CalendarInfo } from "@/lib/api";

type Link = NonNullable<CalendarInfo["link"]>;

const INCIDENTS = [
  { value: "off", label: "Desligado" },
  { value: "critical", label: "Só críticos" },
  { value: "warning", label: "Atenção+" },
] as const;
const CARDS = [
  { value: "off", label: "Desligado" },
  { value: "mine", label: "Os meus" },
  { value: "all", label: "Todos do quadro" },
] as const;

/** What ?erro= from the Google round trip means, in plain words. */
const ERRORS: Record<string, string> = {
  cancelado: "Você cancelou na tela do Google. Nada foi conectado.",
  permissao: "A permissão de agenda ficou desmarcada na tela do Google. Conecte de novo e deixe a caixa da agenda marcada.",
  sessao: "A conexão expirou ou começou em outra aba. Tente de novo por aqui.",
  google: "O Google recusou a conexão. Tente de novo em instantes.",
  "nao-configurado": "O Google Agenda ainda não foi configurado neste servidor.",
};

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented w-fit flex-wrap" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Card({ icon: Icon, title, children, id, className = "" }: { icon: typeof CalendarDays; title: string; children: React.ReactNode; id: string; className?: string }) {
  return (
    <section className={`glass flex flex-col gap-3 p-5 sm:p-6 ${className}`} aria-labelledby={id}>
      <h2 id={id} className="flex items-center gap-2 text-[15px] font-semibold text-ink">
        <Icon className="size-4 text-ember" /> {title}
      </h2>
      {children}
    </section>
  );
}

/** How the events look in the calendar (same texts the worker writes). */
function Preview() {
  const rows = [
    { mark: "🔴", text: "Serviço fora do ar · Loja do João", when: "12:10 – 13:00 · ocupado", note: "aberto: o bloco cresce até resolver" },
    { mark: "✓", text: "Serviço fora do ar · Loja do João (resolvido)", when: "12:10 – 12:52 · livre", note: "resolvido: fica como histórico" },
    { mark: "📌", text: "Renovar domínio · Loja do João", when: "dia inteiro · lembrete 9h da véspera", note: "concluído ou sem prazo: sai da agenda" },
  ];
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.text} className="well flex items-start gap-3 px-3 py-2.5">
          <span className="w-5 shrink-0 text-center text-[14px] leading-5" aria-hidden>
            {r.mark}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-ink">{r.text}</span>
            <span className="block font-mono text-[10px] text-ink-faint">
              {r.when} · {r.note}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

const dayPt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
const whenPt = (w: string) => (w.length === 10 ? `${dayPt(w)} · dia inteiro` : new Date(w).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }));

/** What the Aero wrote, and the cards with a due date that stayed out (with why): no guessing. */
function AgendaNow({ agenda }: { agenda: NonNullable<CalendarInfo["agenda"]> }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card icon={CalendarCheck} title={`Na sua agenda agora · ${agenda.events.length}`} id="now-title">
        {agenda.events.length ? (
          <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
            {agenda.events.map((e) => (
              <li key={`${e.kind}-${e.label}-${e.when}`}>
                <Link href={e.href} className="flex items-center gap-3 px-3 py-2.5 hover:bg-raised/60">
                  <span className="w-5 shrink-0 text-center text-[13px]" aria-hidden>
                    {e.kind === "card" ? "📌" : e.final ? "✓" : "🔴"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-ink">{e.label}</span>
                    <span className="block font-mono text-[10px] text-ink-faint">
                      {e.kind === "card" ? "prazo" : e.final ? "incidente resolvido" : "incidente aberto"} · {whenPt(e.when)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-ink-soft">Nada ainda. Aparece aqui assim que um incidente abrir ou um cartão seu ganhar prazo.</p>
        )}
      </Card>
      <Card icon={CalendarX} title={`Cartões com prazo fora da agenda · ${agenda.leftOut.length}`} id="out-title">
        {agenda.leftOut.length ? (
          <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
            {agenda.leftOut.map((c) => (
              <li key={`${c.label}-${c.when}`} className="flex items-center gap-3 px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{c.label}</span>
                  <span className="block font-mono text-[10px] text-ink-faint">prazo {dayPt(c.when)}</span>
                </span>
                <span className={`shrink-0 text-right text-[11px] ${c.reason.startsWith("a caminho") ? "text-ok" : "text-ink-soft"}`}>{c.reason}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-ink-soft">Todos os cartões com prazo que você vê já estão na agenda.</p>
        )}
      </Card>
    </div>
  );
}

function SetupSteps({ origin }: { origin: string }) {
  const redirect = `${origin}/api/calendar/google/callback`;
  return (
    <Card icon={KeyRound} title="Falta configurar no servidor (uma vez, grátis)" id="setup-title" className="border-warn/30">
      <p className="text-[13px] leading-relaxed text-ink-soft">
        A API do Google Agenda não é paga. O dono do Aero cria um “ID do cliente OAuth” no Google Cloud (sem cartão) e coloca no <code className="font-mono text-ink">.env</code>. Depois, cada pessoa
        conecta a própria conta Google aqui.
      </p>
      <ol className="list-decimal space-y-1.5 pl-5 text-[12px] leading-relaxed text-ink-soft">
        <li>
          <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-ink underline-offset-2 hover:underline">
            console.cloud.google.com <ExternalLink className="size-3" />
          </a>
          : crie um projeto “Aero”.
        </li>
        <li>
          Em <b className="text-ink">APIs e serviços → Biblioteca</b>, ative a <b className="text-ink">Google Calendar API</b>.
        </li>
        <li>
          Em <b className="text-ink">Google Auth Platform</b> (tela de consentimento): tipo <b className="text-ink">Externo</b>, nome “Aero”. Em Acesso a dados, adicione o escopo{" "}
          <code className="font-mono text-ink">…/auth/calendar.app.created</code>. Em Público, coloque o seu e-mail como usuário de teste.
        </li>
        <li>
          Em <b className="text-ink">Clientes → Criar cliente</b>: tipo “Aplicativo da Web”. Em URIs de redirecionamento, adicione:
          <code className="well mt-1 block break-all px-2 py-1 font-mono text-[11px] text-ink">{redirect}</code>
          <code className="well mt-1 block break-all px-2 py-1 font-mono text-[11px] text-ink">{`${origin}/api/auth/callback/google`}</code>
          <span className="text-ink-faint">(o segundo liga também o “Entrar com Google”).</span>
        </li>
        <li>
          Copie o ID e a chave secreta para <code className="font-mono text-ink">GOOGLE_CLIENT_ID</code> e <code className="font-mono text-ink">GOOGLE_CLIENT_SECRET</code> no{" "}
          <code className="font-mono text-ink">.env</code> e reinicie (<code className="font-mono text-ink">npm run dev</code>).
        </li>
      </ol>
      <p className="rounded-[10px] border border-line px-3 py-2 text-[12px] text-ink-soft">
        Enquanto o app estiver em <b className="text-ink">“Teste”</b> no Google, a permissão vence a cada 7 dias e é preciso reconectar. Para não vencer, publique o app (“Em produção”); sem a
        verificação do Google, aparece um aviso de “app não verificado” na hora de conectar, mas funciona.
      </p>
    </Card>
  );
}

export default function CalendarPage() {
  const [info, setInfo] = useState<CalendarInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<"sync" | "off" | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [dropCalendar, setDropCalendar] = useState(false);
  const [origin, setOrigin] = useState("");

  const load = () =>
    api<CalendarInfo>("/api/me/calendar")
      .then(setInfo)
      .catch(() => setError("Não consegui carregar. A API e o banco estão rodando? (rode npm run db:migrate se acabou de atualizar)"));

  useEffect(() => {
    setOrigin(window.location.origin);
    const q = new URLSearchParams(window.location.search);
    const err = q.get("erro");
    if (err) setError(ERRORS[err] ?? "Não foi possível conectar.");
    if (q.get("conectado")) setNotice('Conectado. O calendário “Aero” aparece na sua agenda em até 1 minuto.');
    if (err || q.get("conectado")) window.history.replaceState(null, "", "/conta/agenda");
    void load();
  }, []);

  async function patch(next: Partial<Pick<Link, "incidents" | "cards" | "siteIds">>) {
    if (!info?.link) return;
    const before = info;
    setInfo({ ...info, link: { ...info.link, ...next } });
    setSaved(false);
    try {
      await api("/api/me/calendar", { method: "PUT", json: next });
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
    } catch (e) {
      setInfo(before);
      setError(e instanceof ApiError && e.message ? e.message : "Não foi possível salvar. Tente de novo.");
    }
  }

  async function syncNow() {
    setBusy("sync");
    setError(null);
    try {
      await api("/api/me/calendar/sync", { method: "POST" });
      setNotice("Pedido feito: a agenda é atualizada em até 30 segundos.");
      await load();
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : "Não foi possível sincronizar.");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setBusy("off");
    try {
      const r = await api<{ calendarDeleted?: boolean }>(`/api/me/calendar${dropCalendar ? "?apagarCalendario=1" : ""}`, { method: "DELETE" });
      setNotice(r.calendarDeleted ? "Desconectado e calendário “Aero” apagado." : "Desconectado. O calendário “Aero” continua na sua agenda; apague-o pelo Google quando quiser.");
      setConfirmOff(false);
      await load();
    } catch {
      setError("Não foi possível desconectar. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  const link = info?.link ?? null;
  const visibleSites = info?.sites ?? [];
  const chosen = link?.siteIds ?? null;

  return (
    <AppShell active="account">
      <PageHeader eyebrow="Conta" title="Google Agenda">
        <AccountTabs active="agenda" />
      </PageHeader>
      <FormError message={error} />
      {notice ? (
        <p role="status" className="glass flex items-center gap-2 px-4 py-3 text-[13px] text-ink">
          <Check className="size-4 shrink-0 text-ok" /> {notice}
        </p>
      ) : null}

      {!info ? (
        error ? null : <div className="glass h-64 animate-pulse" />
      ) : !info.configured ? (
        <SetupSteps origin={origin} />
      ) : !link ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card icon={CalendarDays} title="Leve o que é urgente para a sua agenda" id="connect-title">
            <p className="text-[13px] leading-relaxed text-ink-soft">
              O Aero cria um calendário próprio chamado <b className="text-ink">“Aero”</b> na sua conta Google e coloca nele os incidentes abertos e os prazos dos cartões. Quando o incidente
              resolve, o bloco fecha sozinho.
            </p>
            <ul className="flex flex-col gap-1.5 text-[12px] text-ink-soft">
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" /> Ele só enxerga o calendário que ele mesmo criou: não lê nem muda os seus outros eventos.
              </li>
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" /> Grátis: usa a API do Google Agenda, sem custo.
              </li>
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" /> Dá para desconectar a qualquer momento, aqui ou em myaccount.google.com.
              </li>
            </ul>
            <a href="/api/me/calendar/connect" className="btn btn-ember mt-1 h-10 w-fit px-4 text-xs">
              <CalendarDays className="size-4" /> Conectar Google Agenda
            </a>
          </Card>
          <Card icon={CalendarDays} title="Como fica na agenda" id="preview-title">
            <Preview />
          </Card>
        </div>
      ) : (
        <>
          <section className={`glass flex flex-col gap-3 p-5 sm:p-6 ${link.status !== "ok" ? "border-ember/40" : ""}`} aria-labelledby="st-title">
            <div className="flex flex-wrap items-center gap-3">
              <span className="tile flex size-10 shrink-0 items-center justify-center">
                <CalendarDays className="size-5 text-ember" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="st-title" className="text-[15px] font-semibold text-ink">
                  {link.status === "ok" ? "Conectado" : link.status === "revoked" ? "Precisa conectar de novo" : "Sincronização parada"}
                </h2>
                <p className="break-words font-mono text-[11px] text-ink-faint">
                  {link.accountEmail ?? "conta Google"} · {link.events} {link.events === 1 ? "evento" : "eventos"} · {link.lastSyncAt ? `sincronizado ${relativeTime(link.lastSyncAt)}` : "sincronizando…"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {link.status === "revoked" ? (
                  <a href="/api/me/calendar/connect" className="btn btn-ember h-8 px-3 text-[11px]">
                    <CalendarDays className="size-3.5" /> Conectar de novo
                  </a>
                ) : (
                  <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" disabled={!!busy} onClick={syncNow}>
                    {busy === "sync" ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                    {link.status === "error" && !link.hasCalendar ? "Criar de novo" : "Sincronizar agora"}
                  </button>
                )}
                <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" disabled={!!busy} onClick={() => setConfirmOff((v) => !v)} aria-expanded={confirmOff}>
                  <Unplug className="size-3.5" /> Desconectar
                </button>
              </div>
            </div>
            {link.lastError ? (
              <p className="flex items-start gap-2 rounded-[10px] border border-ember/40 bg-ember/[0.06] px-3 py-2 text-[12px] text-ink">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-ember" /> {link.lastError}
              </p>
            ) : null}
            {confirmOff ? (
              <div className="well flex flex-col gap-3 p-3">
                <p className="text-[12px] text-ink-soft">O Aero para de escrever na sua agenda e devolve o acesso ao Google.</p>
                <label className="flex items-center gap-2 text-[12px] text-ink">
                  <input type="checkbox" checked={dropCalendar} onChange={(e) => setDropCalendar(e.target.checked)} className="size-4 accent-[#FF784F]" />
                  Apagar também o calendário “Aero” e os eventos dele
                </label>
                <div className="flex gap-2">
                  <button type="button" className="btn btn-ember h-8 px-3 text-[11px]" disabled={!!busy} onClick={disconnect}>
                    {busy === "off" ? <LoaderCircle className="size-3.5 animate-spin" /> : null} Desconectar
                  </button>
                  <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" onClick={() => setConfirmOff(false)}>
                    Cancelar
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card icon={CalendarDays} title="O que vai para a agenda" id="what-title">
              {saved ? (
                <span className="-mt-1 inline-flex items-center gap-1 font-mono text-[11px] text-ok" role="status">
                  <Check className="size-3.5" /> salvo
                </span>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-ink-soft">Incidentes abertos</span>
                <Segmented label="Incidentes" value={link.incidents} options={INCIDENTS} onChange={(v) => patch({ incidents: v })} />
                <span className="text-[11px] text-ink-faint">“Atenção+” inclui atenção e críticos. Viram um bloco “ocupado” desde quando abriram; ao resolver, o bloco fecha e fica como histórico. Sem alarme: o push já avisa.</span>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-ink-soft">Cartões com prazo</span>
                <Segmented label="Cartões" value={link.cards} options={CARDS} onChange={(v) => patch({ cards: v })} />
                <span className="text-[11px] text-ink-faint">“Os meus”: atribuídos a você ou ainda sem responsável. Evento de dia inteiro na data do prazo, com lembrete às 9h da véspera. Concluído ou arquivado: sai da agenda.</span>
              </div>
            </Card>

            <Card icon={CalendarDays} title="De quais sites" id="sites-title">
              <label className="flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={chosen === null}
                  onChange={(e) => patch({ siteIds: e.target.checked ? null : visibleSites.map((s) => s.id) })}
                  className="size-4 accent-[#FF784F]"
                />
                Todos os sites que eu vejo (inclui os novos)
              </label>
              <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
                {visibleSites.map((s) => {
                  const on = chosen === null || chosen.includes(s.id);
                  return (
                    <li key={s.id}>
                      <label className={`flex items-center gap-3 px-3 py-2.5 text-[13px] ${chosen === null ? "opacity-60" : ""}`}>
                        <input
                          type="checkbox"
                          disabled={chosen === null}
                          checked={on}
                          onChange={(e) => patch({ siteIds: e.target.checked ? [...(chosen ?? []), s.id] : (chosen ?? []).filter((id) => id !== s.id) })}
                          className="size-4 accent-[#FF784F]"
                        />
                        <span className="min-w-0 flex-1 truncate text-ink">{s.name}</span>
                        <span className="font-mono text-[10px] text-ink-faint">{[s.incidents ? "incidentes" : null, s.board ? "quadro" : null].filter(Boolean).join(" · ")}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <span className="text-[11px] text-ink-faint">Só entra o que você pode ver em cada site. Se perder o acesso, os eventos daquele site saem da agenda.</span>
            </Card>
          </div>

          {info.agenda ? <AgendaNow agenda={info.agenda} /> : null}

          <Card icon={CalendarDays} title="Como fica na agenda" id="preview-title">
            <Preview />
          </Card>
        </>
      )}
    </AppShell>
  );
}
