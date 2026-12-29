"use client";

import { BadgeDollarSign, Check, CircleAlert, ExternalLink, KeyRound, LoaderCircle, Search, ShieldCheck, Sparkles, Trash2, Zap } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { BUDGET_LIMITS, EFFORTS, MAX_SEARCHES, MODELS, budgetState, diagnosesFor, estimateAutoMonth, estimateDiagnosis, usd, type Effort } from "@aero/ai";
import { AppShell, PageHeader } from "@/components/app-shell";
import { McpTokens } from "@/components/claude/mcp-tokens";
import { ModeChooser } from "@/components/claude/mode-chooser";
import { SubscriptionCard } from "@/components/claude/subscription-card";
import { FormError } from "@/components/auth/fields";
import { ApiError, api, relativeTime, type AiInfo, type AiMode } from "@/lib/api";

type Settings = AiInfo["settings"];

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: readonly {
    value: T;
    label: string;
    disabled?: boolean;
    title?: string;
  }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className={`segmented w-fit flex-wrap ${disabled ? "pointer-events-none opacity-40" : ""}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          disabled={o.disabled}
          title={o.title}
          className={o.disabled ? "cursor-not-allowed opacity-40" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** In "Os dois", a quiet label above each way's cards. */
function Way({ icon: Icon, children }: { icon: typeof Sparkles; children: React.ReactNode }) {
  return (
    <h2 className="eyebrow mt-2 flex items-center gap-1.5 px-1">
      <Icon className="size-3.5" /> {children}
    </h2>
  );
}

function Card({ icon: Icon, title, children, id }: { icon: typeof Sparkles; title: string; children: React.ReactNode; id: string }) {
  return (
    <section className="glass flex flex-col gap-3 p-5 sm:p-6" aria-labelledby={id}>
      <h2 id={id} className="flex items-center gap-2 text-[15px] font-semibold text-ink">
        <Icon className="size-4 text-ember" /> {title}
      </h2>
      {children}
    </section>
  );
}

export default function ClaudePage() {
  const [info, setInfo] = useState<AiInfo | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [busy, setBusy] = useState<"key" | "remove" | null>(null);
  const [budget, setBudget] = useState("");
  const [modeBusy, setModeBusy] = useState(false);

  useEffect(() => {
    api<AiInfo>("/api/me/ai")
      .then((d) => {
        setInfo(d);
        setS(d.settings);
        setBudget(String(d.settings.monthlyBudgetUsd));
      })
      .catch(() => setError("Não foi possível carregar as configurações do Claude."));
  }, []);

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(null), 2500);
    return () => clearTimeout(t);
  }, [saved]);

  // Every change saves at once (like Notificações), and the estimates follow live.
  async function patch(p: Partial<Settings>) {
    if (!s) return;
    const prev = s;
    setS({ ...s, ...p });
    setError(null);
    try {
      await api("/api/me/ai", { method: "PUT", json: p });
      setSaved("Salvo");
    } catch (e) {
      setS(prev);
      setError(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível salvar. Tente de novo.");
    }
  }

  async function chooseMode(mode: AiMode) {
    setModeBusy(true);
    setError(null);
    try {
      await api("/api/me/ai", { method: "PUT", json: { mode } });
      setInfo((i) => (i ? { ...i, mode } : i));
      setSaved(mode === "subscription" ? "Só pela assinatura" : mode === "api" ? "Só pela chave de API" : "Os dois");
    } catch (e) {
      setError(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível salvar a escolha. Tente de novo.");
    } finally {
      setModeBusy(false);
    }
  }

  async function saveKey() {
    setBusy("key");
    setError(null);
    try {
      const r = await api<{ hint: string; savedAt: string }>("/api/me/ai/key", {
        method: "PUT",
        json: { apiKey: keyInput },
      });
      setInfo((i) => (i ? { ...i, key: { saved: true, hint: r.hint, savedAt: r.savedAt } } : i));
      setKeyInput("");
      setSaved("Chave guardada");
    } catch (e) {
      setError(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível guardar a chave.");
    } finally {
      setBusy(null);
    }
  }

  async function removeKey() {
    if (
      !confirm(info?.mode === "subscription" ? "Apagar a chave de API guardada? Ela já está desligada." : "Apagar a sua chave do Claude do Aero? O diagnóstico fica desligado até você colocar outra.")
    )
      return;
    setBusy("remove");
    try {
      await api("/api/me/ai/key", { method: "DELETE" });
      setInfo((i) => (i ? { ...i, key: { saved: false, hint: null, savedAt: null } } : i));
      setSaved("Chave apagada");
    } catch {
      setError("Não foi possível apagar a chave agora.");
    } finally {
      setBusy(null);
    }
  }

  const per = useMemo(
    () =>
      s
        ? estimateDiagnosis({
            model: s.model,
            effort: s.effort as Effort,
            webSearch: s.webSearch,
            maxSearches: s.maxSearches,
          })
        : 0,
    [s],
  );
  const spent = info?.month.spentUsd ?? 0;
  const cap = s?.monthlyBudgetUsd ?? 5;
  const state = budgetState(spent, cap);
  const auto = estimateAutoMonth(info?.criticalLast30d ?? 0, per);
  const mode = info?.mode ?? null;
  const viaSub = mode === "subscription" || mode === "both";
  const viaApi = mode === "api" || mode === "both";

  return (
    <AppShell active="claude">
      <PageHeader eyebrow="Sua conta · diagnóstico" title="Claude">
        {saved ? (
          <span className="inline-flex items-center gap-1.5 text-[12px] text-ok" role="status">
            <Check className="size-3.5" /> {saved}
          </span>
        ) : null}
      </PageHeader>
      <FormError message={error} />

      {!info || !s ? (
        <div className="glass h-64 animate-pulse" />
      ) : (
        <>
          <ModeChooser mode={mode} onChange={chooseMode} busy={modeBusy} />
          {!info.canAsk ? <p className="px-1 text-[12px] text-warn">Em nenhum dos seus sites você tem a permissão “Pedir diagnóstico ao Claude”. Peça ao dono do site.</p> : null}

          {viaSub ? (
            <>
              {mode === "both" ? <Way icon={Sparkles}>Pela assinatura · limite do plano</Way> : null}
              <SubscriptionCard info={info} />
              <McpTokens />
              {mode === "subscription" && info.key.saved ? (
                <p className="flex flex-wrap items-center gap-2 px-1 text-[11px] text-ink-faint">
                  Há uma chave de API guardada ({info.key.hint}), desligada enquanto você usa só a assinatura.
                  <button type="button" className="font-medium text-ink-soft underline underline-offset-2 hover:text-ink" disabled={!!busy} onClick={removeKey}>
                    Apagar a chave
                  </button>
                </p>
              ) : null}
            </>
          ) : null}

          {viaApi ? (
            <>
              {mode === "both" ? <Way icon={KeyRound}>Pela chave de API · pago por uso</Way> : null}
              {/* Status */}
              <section className={`glass flex flex-col gap-2 p-5 sm:p-6 ${info.key.saved ? "" : "border-ember/30"}`} aria-labelledby="st-title">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="tile flex size-10 shrink-0 items-center justify-center">
                    <Sparkles className="size-5 text-ember" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 id="st-title" className="text-[15px] font-semibold text-ink">
                      {info.key.saved ? "Pronto para diagnosticar" : "Coloque a sua chave para ligar o Claude"}
                    </h2>
                    <p className="text-[12px] leading-relaxed text-ink-soft">
                      O Claude lê o resumo do incidente, consulta a documentação oficial do provedor e sugere a causa e os próximos passos. Ele usa a <b className="text-ink">sua</b> chave: você paga e
                      controla o seu uso. Num site compartilhado, cada pessoa usa a própria chave.
                    </p>
                  </div>
                </div>
                <p className="rounded-[10px] border border-line px-3 py-2 text-[12px] text-ink-soft">
                  O botão <b className="text-ink">Diagnosticar com Claude</b> fica na página de cada incidente. Depois de guardar a chave, é só abrir um incidente e pedir.
                </p>
              </section>

              <div className="grid gap-4 lg:grid-cols-2">
                {/* Key */}
                <Card icon={KeyRound} title="Chave de API" id="key-title">
                  {info.key.saved ? (
                    <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line px-3 py-2.5">
                      <ShieldCheck className="size-4 text-ok" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-mono text-[13px] text-ink">{info.key.hint}</span>
                        <span className="block text-[11px] text-ink-faint">guardada cifrada {info.key.savedAt ? relativeTime(info.key.savedAt) : ""} · nunca aparece de novo</span>
                      </span>
                      <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" disabled={!!busy} onClick={removeKey}>
                        {busy === "remove" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Apagar
                      </button>
                    </div>
                  ) : null}
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (keyInput.trim()) saveKey();
                    }}
                  >
                    <label className="text-[12px] font-medium text-ink-soft" htmlFor="ai-key">
                      {info.key.saved ? "Trocar a chave" : "Cole a chave (começa com sk-ant-)"}
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="ai-key"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={keyInput}
                        onChange={(e) => setKeyInput(e.target.value)}
                        placeholder="sk-ant-…"
                        className="well h-10 min-w-0 flex-1 px-3 font-mono text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
                      />
                      <button type="submit" className="btn btn-ember h-10 px-4 text-xs" disabled={!keyInput.trim() || !!busy}>
                        {busy === "key" ? <LoaderCircle className="size-3.5 animate-spin" /> : null} Guardar
                      </button>
                    </div>
                  </form>
                  <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-ink-soft">
                    <li>
                      Abra{" "}
                      <a
                        href="https://console.anthropic.com/settings/keys"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-ink underline-offset-2 hover:underline"
                      >
                        console.anthropic.com → API Keys <ExternalLink className="size-3" />
                      </a>{" "}
                      e crie uma chave com o nome “Aero”.
                    </li>
                    <li>Em Billing, coloque créditos (a partir de US$ 5). Quando acabam, as chamadas param: sem cobrança surpresa.</li>
                    <li>A chave é cobrada à parte, por uso: não sai do limite do seu plano do Claude (Pro, Max…).</li>
                  </ol>
                  <p className="text-[11px] text-ink-faint">A chave fica cifrada no banco, presa à sua conta, e não volta para a tela. O Aero só lê; nunca executa nada sem a sua aprovação.</p>
                </Card>

                {/* Spend */}
                <Card icon={BadgeDollarSign} title="Gasto do mês" id="spend-title">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[24px] font-semibold tracking-tight text-ink">{usd(spent)}</span>
                    <span className="font-mono text-[12px] text-ink-faint">
                      de {usd(cap)} · {info.month.calls} {info.month.calls === 1 ? "diagnóstico" : "diagnósticos"}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-raised" role="meter" aria-valuemin={0} aria-valuemax={cap} aria-valuenow={spent} aria-label="Gasto do mês em relação ao teto">
                    <div
                      className={`h-full rounded-full ${state === "over" ? "bg-danger" : state === "warn" ? "bg-warn" : "bg-primary"}`}
                      style={{
                        width: `${Math.min(100, (spent / cap) * 100)}%`,
                      }}
                    />
                  </div>
                  {state !== "ok" ? (
                    <p className={`flex items-center gap-1.5 text-[12px] ${state === "over" ? "text-danger" : "text-warn"}`}>
                      <CircleAlert className="size-3.5" /> {state === "over" ? "Teto atingido: o Aero não chama o Claude até o mês virar ou você subir o teto." : "Passou de 80% do teto."}
                    </p>
                  ) : null}
                  <label className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-soft" htmlFor="ai-budget">
                    Teto por mês (US$)
                    <input
                      id="ai-budget"
                      type="number"
                      inputMode="decimal"
                      min={BUDGET_LIMITS.min}
                      max={BUDGET_LIMITS.max}
                      step="1"
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      onBlur={() => {
                        const v = Number(budget);
                        if (Number.isFinite(v) && v !== s.monthlyBudgetUsd) patch({ monthlyBudgetUsd: v });
                      }}
                      className="w-24 rounded-[8px] border border-line bg-bg px-2 py-1.5 font-mono text-[13px] text-ink [color-scheme:dark]"
                    />
                    <span className="text-ink-faint">o Aero para de chamar o Claude ao atingir e avisa em 80%</span>
                  </label>
                  <p className="text-[12px] text-ink-soft">
                    Com as escolhas abaixo, cada diagnóstico sai por cerca de <b className="text-ink">{usd(per)}</b>: o teto cobre uns <b className="text-ink">{diagnosesFor(cap, per)}</b> por mês.
                  </p>
                </Card>
              </div>

              {/* Model */}
              <Card icon={Sparkles} title="Modelo" id="model-title">
                <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Modelo">
                  {MODELS.map((m) => {
                    const on = s.model === m.id;
                    const cost = estimateDiagnosis({
                      model: m.id,
                      effort: s.effort as Effort,
                      webSearch: s.webSearch,
                      maxSearches: s.maxSearches,
                    });
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => !on && patch({ model: m.id })}
                        className={`flex flex-col gap-1 rounded-[12px] border p-3 text-left transition-colors ${on ? "border-ember/60 bg-ember/[0.06]" : "border-line hover:border-secondary/40"}`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[14px] font-semibold text-ink">{m.name}</span>
                          {on ? <Check className="size-4 text-ember" /> : null}
                        </span>
                        <span className="text-[12px] leading-snug text-ink-soft">{m.hint}</span>
                        <span className="font-mono text-[11px] text-ink-faint">
                          ~{usd(cost)} por diagnóstico · US$ {m.input.toLocaleString("pt-BR")} / {m.output.toLocaleString("pt-BR")} por milhão de tokens
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Card>

              <div className="grid gap-4 lg:grid-cols-2">
                {/* Effort + search */}
                <Card icon={Search} title="Como ele analisa" id="how-title">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-medium text-ink-soft">Profundidade</span>
                    <Segmented
                      label="Profundidade"
                      value={s.effort as Effort}
                      options={EFFORTS.map((e) => ({
                        value: e.id,
                        label: e.name,
                      }))}
                      onChange={(v) => patch({ effort: v })}
                    />
                    <p className="text-[11px] text-ink-faint">{EFFORTS.find((e) => e.id === s.effort)?.hint}</p>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-medium text-ink-soft">Busca na documentação oficial</span>
                    <Segmented
                      label="Buscas por diagnóstico"
                      value={s.webSearch ? s.maxSearches : 0}
                      options={Array.from({ length: MAX_SEARCHES + 1 }, (_, n) => ({
                        value: n,
                        label: n === 0 ? "Desligada" : `até ${n}`,
                      }))}
                      onChange={(n) => patch(n === 0 ? { webSearch: false } : { webSearch: true, maxSearches: n })}
                    />
                    <p className="text-[11px] leading-relaxed text-ink-faint">
                      Só em sites oficiais (AWS, Azure, Cloudflare, Supabase, MongoDB, Render e as status pages). Cada busca custa US$ 0,01. Fatos sobre o provedor sempre vêm com o link da fonte; sem
                      fonte, o Claude diz que não confirmou.
                    </p>
                  </div>
                </Card>

                {/* Automatic */}
                <Card icon={Zap} title="Diagnóstico automático" id="auto-title">
                  <Segmented
                    label="Diagnóstico automático"
                    value={s.autoDiagnose as string}
                    options={[
                      { value: "off", label: "Só quando eu pedir" },
                      {
                        value: "critical",
                        label: mode === "both" ? "Críticos, pela chave" : "Incidentes críticos",
                      },
                      ...(mode === "both"
                        ? [
                            {
                              value: "subscription",
                              label: "Pela assinatura · em breve",
                              disabled: true,
                              title: "Chega quando o Aero estiver no ar",
                            },
                          ]
                        : []),
                    ]}
                    onChange={(v) => v !== "subscription" && patch({ autoDiagnose: v as Settings["autoDiagnose"] })}
                  />
                  <p className="text-[12px] leading-relaxed text-ink-soft">
                    {s.autoDiagnose === "off"
                      ? "Desligado: o Claude só roda quando você pede, no incidente."
                      : "Ligado: se um incidente crítico ficar aberto por mais de 1 minuto num site seu, o Claude já diagnostica com a sua chave. Um diagnóstico por incidente; se o mesmo problema foi diagnosticado nas últimas 6 horas, a resposta é reaproveitada sem custo. Num site compartilhado, paga só uma pessoa: o dono da conta primeiro."}
                  </p>
                  <div className="rounded-[10px] border border-line px-3 py-2.5">
                    <p className="text-[12px] text-ink-soft">
                      Estimativa se ligar: <b className="text-ink">{usd(auto)}</b> por mês
                    </p>
                    <p className="text-[11px] text-ink-faint">
                      {info.criticalLast30d} {info.criticalLast30d === 1 ? "incidente crítico" : "incidentes críticos"} nos seus sites nos últimos 30 dias × {usd(per)} cada. Sempre dentro do teto.
                    </p>
                  </div>
                </Card>
              </div>

              <p className="px-1 text-[11px] text-ink-faint">
                Estimativas com os preços oficiais de 30/11/2026, para um incidente típico. Quando os diagnósticos começarem, o gasto real de cada um aparece aqui, lido da própria resposta da API.
              </p>
            </>
          ) : null}
        </>
      )}
    </AppShell>
  );
}
