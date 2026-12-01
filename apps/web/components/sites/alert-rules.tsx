"use client";

import { BellRing, Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Switch } from "@/components/integrations/connect-sheet";
import { api, type AlertRuleView, type SiteAlertRules } from "@/lib/api";

const SEVERITY = [
  { value: "warning", label: "Atenção" },
  { value: "critical", label: "Crítico" },
] as const;

const METRIC_UNIT: Record<string, string> = { "cpu.percent": "%", "lambda.errors": "erros" };
const METRIC_LABEL: Record<string, string> = { "cpu.percent": "a CPU", "lambda.errors": "o número de erros de uma função (a cada 5 min)" };

/** One plain sentence: when this rule fires. */
function describe(r: AlertRuleView) {
  const wait = r.forSec ? ` por ${Math.round(r.forSec / 60)} min` : "";
  if (r.type === "state") return r.status === "down" ? `Quando um recurso deste site para de responder${wait || " (2 checagens seguidas)"}.` : `Quando responde devagar ou com erro${wait}.`;
  if (r.type === "threshold") return `Quando ${METRIC_LABEL[r.metric ?? ""] ?? r.metric} fica ${r.op === "<" ? "abaixo de" : "acima de"} ${r.value} ${METRIC_UNIT[r.metric ?? ""] ?? ""}${wait}.`;
  return `Quando um recurso fica ${Math.round(r.forSec / 60)} min sem enviar dados.`;
}

const inputCls = "w-16 rounded-[6px] border border-line bg-bg px-1.5 py-1 text-[12px] text-ink [color-scheme:dark] disabled:opacity-50";

function RuleRow({ rule, siteId, canEdit }: { rule: AlertRuleView; siteId: string; canEdit: boolean }) {
  const [r, setR] = useState(rule);
  const [value, setValue] = useState(String(rule.value ?? ""));
  const [minutes, setMinutes] = useState(String(Math.round(rule.forSec / 60)));
  const [state, setState] = useState<"idle" | "saved" | "error">("idle");

  async function save(patch: Partial<{ enabled: boolean; severity: string; value: number; forSec: number }>) {
    setState("idle");
    try {
      const next = await api<AlertRuleView>(`/api/sites/${siteId}/alert-rules/${r.id}`, { method: "PATCH", json: patch });
      setR(next);
      setValue(String(next.value ?? ""));
      setMinutes(String(Math.round(next.forSec / 60)));
      setState("saved");
      setTimeout(() => setState("idle"), 1600);
    } catch {
      setState("error");
    }
  }

  const numberChanged = (raw: string, current: number, apply: (n: number) => void) => {
    const n = Number(raw);
    if (raw !== "" && Number.isFinite(n) && n >= 0 && n !== current) apply(n);
  };

  return (
    <li className={`flex flex-col gap-3 py-4 first:pt-1 last:pb-1 ${r.enabled ? "" : "opacity-60"}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-ink">{r.name}</h3>
            {state === "saved" ? (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ok" role="status">
                <Check className="size-3.5" /> salvo
              </span>
            ) : state === "error" ? (
              <span className="font-mono text-[11px] text-ember" role="status">
                não salvou
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">{describe(r)}</p>
        </div>
        <Switch on={r.enabled} onChange={(v) => save({ enabled: v })} label={`Alerta ${r.name}`} disabled={!canEdit} />
      </div>
      {canEdit && r.enabled ? (
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-ink-soft">
          <div className="segmented w-fit" role="group" aria-label={`Gravidade de ${r.name}`}>
            {SEVERITY.map((s) => (
              <button key={s.value} type="button" aria-pressed={r.severity === s.value} onClick={() => r.severity !== s.value && save({ severity: s.value })}>
                {s.label}
              </button>
            ))}
          </div>
          {r.type === "threshold" ? (
            <label className="flex items-center gap-1.5">
              limite
              <input
                type="number"
                min={0}
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onBlur={() => numberChanged(value, r.value ?? 0, (n) => save({ value: n }))}
                className={inputCls}
              />
              {METRIC_UNIT[r.metric ?? ""] ?? ""}
            </label>
          ) : null}
          {r.key !== "down" ? (
            <label className="flex items-center gap-1.5">
              esperar
              <input
                type="number"
                min={0}
                max={1440}
                inputMode="numeric"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
                onBlur={() => numberChanged(minutes, Math.round(r.forSec / 60), (n) => save({ forSec: Math.round(n) * 60 }))}
                className={inputCls}
              />
              min
            </label>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The site's alert rules: everyone with incidents.view sees them; integrations.manage can change them. */
export function AlertRules({ siteId }: { siteId: string }) {
  const [data, setData] = useState<SiteAlertRules | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<SiteAlertRules>(`/api/sites/${siteId}/alert-rules`)
      .then(setData)
      .catch(() => setError(true));
  }, [siteId]);
  if (error) return null;

  return (
    <section className="glass p-4 sm:p-5" aria-labelledby="alerts-title">
      <div className="mb-1 flex items-center gap-2 px-1">
        <BellRing className="size-4 text-ember" />
        <h2 id="alerts-title" className="text-[15px] font-semibold text-ink">
          Alertas
        </h2>
      </div>
      <p className="mb-3 px-1 text-[12px] leading-relaxed text-ink-soft">
        Quando uma regra dispara, abre um incidente e avisa no celular quem tem acesso a este site (cada um escolhe a gravidade em Conta → Notificações). Recursos que dormem nunca disparam.
        {data && !data.canEdit ? " Só quem gerencia as integrações do site pode mudar as regras." : ""}
      </p>
      {data ? (
        <ul className="divide-y divide-line px-1">
          {data.rules.map((r) => (
            <RuleRow key={r.id} rule={r} siteId={siteId} canEdit={data.canEdit} />
          ))}
        </ul>
      ) : (
        <div className="h-40 animate-pulse rounded-[10px] bg-raised/40" />
      )}
    </section>
  );
}
