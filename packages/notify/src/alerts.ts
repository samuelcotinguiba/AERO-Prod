/**
 * Alert rules, as pure functions. The worker feeds them rows; the decisions live here (and are tested).
 *
 *  - Every site gets the DEFAULT_RULES (one row each, editable: on/off, severity, limit, wait).
 *  - `breaches` says whether a resource is in the bad condition right now.
 *  - `step` turns "condition now" + what the engine remembered into: open, resolve or nothing.
 *    A rule that waits (forSec) only opens after the condition held that long; an incident someone
 *    resolved by hand is not reopened until the condition clears first.
 *  - Sleeping resources (free plans that sleep) never alert.
 */
import type { Severity } from "./index";

export type RuleType = "state" | "threshold" | "absence";
export type Health = "healthy" | "sleeping" | "degraded" | "down" | "unknown";

export interface StateConfig {
  /** Alert when the resource is in this state (down and degraded are separate rules). */
  status: "down" | "degraded";
  forSec: number;
}
export interface ThresholdConfig {
  metric: string;
  op: ">" | "<";
  value: number;
  /** Every sample in this window must cross the limit (0 = the latest sample is enough). */
  forSec: number;
}
export interface AbsenceConfig {
  maxSilenceSec: number;
}
export type RuleConfig = StateConfig | ThresholdConfig | AbsenceConfig;

export interface Rule {
  id: string;
  key: string | null;
  name: string;
  type: RuleType;
  config: RuleConfig;
  scope: { kinds?: string[]; excludeKinds?: string[] } | null;
  severity: Severity;
  enabled: boolean;
}

export interface WatchedResource {
  id: string;
  name: string;
  kind: string;
  status: Health;
  lastSeenAt: Date | null;
  /** Gone from the provider (missingSince): no longer watched. */
  missing?: boolean;
  lastError?: string | null;
}

export interface Sample {
  ts: Date;
  value: number;
}

/* ───────────── defaults ───────────── */

export interface DefaultRule {
  key: string;
  name: string;
  type: RuleType;
  config: RuleConfig;
  scope: Rule["scope"];
  severity: Severity;
}

export const DEFAULT_RULES: readonly DefaultRule[] = [
  { key: "down", name: "Fora do ar", type: "state", config: { status: "down", forSec: 0 }, scope: null, severity: "critical" },
  { key: "degraded", name: "Lento ou com erro", type: "state", config: { status: "degraded", forSec: 300 }, scope: null, severity: "warning" },
  { key: "cpu", name: "CPU alta", type: "threshold", config: { metric: "cpu.percent", op: ">", value: 85, forSec: 600 }, scope: null, severity: "warning" },
  { key: "lambda_errors", name: "Erros na função", type: "threshold", config: { metric: "lambda.errors", op: ">", value: 5, forSec: 0 }, scope: { kinds: ["lambda.function"] }, severity: "warning" },
];

/* ───────────── evaluation ───────────── */

/** Cloud metrics arrive in batches every ~10 min, a few minutes late: older than this = no data. */
export const FRESH_MS = 30 * 60_000;

export function inScope(rule: Pick<Rule, "scope">, r: Pick<WatchedResource, "kind">): boolean {
  const s = rule.scope;
  if (s?.kinds?.length && !s.kinds.includes(r.kind)) return false;
  if (s?.excludeKinds?.includes(r.kind)) return false;
  return true;
}

export const metricOf = (rule: Rule): string | null => (rule.type === "threshold" ? (rule.config as ThresholdConfig).metric : null);

/** Whether the resource is in the rule's bad condition now. `samples`: this rule's metric, any order. */
export function breaches(rule: Rule, r: WatchedResource, now: Date, samples: readonly Sample[] = []): boolean {
  if (!rule.enabled || r.missing || r.status === "sleeping" || !inScope(rule, r)) return false;
  // Exact match: a resource that is down alerts once ("Fora do ar"), not also as "lento".
  if (rule.type === "state") return r.status === (rule.config as StateConfig).status;
  if (rule.type === "absence") return !!r.lastSeenAt && now.getTime() - r.lastSeenAt.getTime() > (rule.config as AbsenceConfig).maxSilenceSec * 1000;

  const c = rule.config as ThresholdConfig;
  if (!samples.length) return false;
  const sorted = [...samples].sort((a, b) => b.ts.getTime() - a.ts.getTime());
  const latest = sorted[0]!;
  if (now.getTime() - latest.ts.getTime() > FRESH_MS) return false;
  const cross = (v: number) => (c.op === ">" ? v > c.value : v < c.value);
  if (c.forSec <= 0) return cross(latest.value);
  // The window ends at the latest sample (metrics arrive late); it must be covered by data, all crossing.
  const start = latest.ts.getTime() - c.forSec * 1000;
  const inWindow = sorted.filter((s) => s.ts.getTime() >= start);
  const covered = sorted.some((s) => s.ts.getTime() <= start + 5 * 60_000);
  return covered && inWindow.length >= 2 && inWindow.every((s) => cross(s.value));
}

/** How long the condition must hold before opening (threshold rules already look at a window). */
export const waitSec = (rule: Rule) => (rule.type === "state" ? (rule.config as StateConfig).forSec : 0);

export interface Memory {
  since: Date;
  fired: boolean;
  /** The incident it opened, if still live (open or acknowledged). */
  liveIncident: boolean;
}

export type Step = { do: "none" } | { do: "track"; since: Date } | { do: "open" } | { do: "resolve" } | { do: "forget" };

/**
 * One rule × one resource × one tick:
 *  - condition starts → track (remember since when);
 *  - held long enough, not fired yet → open;
 *  - clears → resolve the live incident (or just forget, if someone already resolved it by hand).
 */
export function step(now: Date, breaching: boolean, mem: Memory | null, wait: number): Step {
  if (breaching) {
    if (!mem) return wait <= 0 ? { do: "open" } : { do: "track", since: now };
    if (!mem.fired && now.getTime() - mem.since.getTime() >= wait * 1000) return { do: "open" };
    return { do: "none" };
  }
  if (!mem) return { do: "none" };
  return mem.liveIncident ? { do: "resolve" } : { do: "forget" };
}

/* ───────────── wording ───────────── */

const fmt = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export function incidentTitle(rule: Rule, r: WatchedResource): string {
  if (rule.key === "down") return `${r.name} está fora do ar`;
  if (rule.key === "degraded") return `${r.name} está lento ou com erro`;
  if (rule.type === "threshold") {
    const c = rule.config as ThresholdConfig;
    return `${rule.name} em ${r.name} (${c.op === ">" ? "acima de" : "abaixo de"} ${fmt(c.value)})`;
  }
  if (rule.type === "absence") return `${r.name} parou de enviar dados`;
  return `${rule.name}: ${r.name}`;
}

export function incidentDetail(rule: Rule, r: WatchedResource, samples: readonly Sample[] = []): string {
  const why = r.lastError ? ` Último erro: ${r.lastError}.` : "";
  if (rule.type === "state") {
    const c = rule.config as StateConfig;
    const wait = c.forSec ? ` há mais de ${Math.round(c.forSec / 60)} min` : "";
    return `${r.status === "down" ? "Não responde" : "Respondendo devagar ou com erro"}${wait}.${why}`;
  }
  if (rule.type === "threshold") {
    const c = rule.config as ThresholdConfig;
    const last = [...samples].sort((a, b) => b.ts.getTime() - a.ts.getTime())[0];
    const span = c.forSec ? ` por ${Math.round(c.forSec / 60)} min` : "";
    return `${c.metric} ${c.op === ">" ? "acima de" : "abaixo de"} ${fmt(c.value)}${span}${last ? ` (último valor: ${fmt(last.value)})` : ""}.`;
  }
  const c = rule.config as AbsenceConfig;
  return `Nenhum dado novo há mais de ${Math.round(c.maxSilenceSec / 60)} min.`;
}

export const fingerprint = (ruleId: string, resourceId: string) => `${ruleId}:${resourceId}`;

/* ───────────── push text ───────────── */

const SEV_LABEL: Record<Severity, string> = { critical: "Crítico", warning: "Atenção", info: "Info" };

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  /** Same tag = the "resolved" push replaces the "opened" one on the phone. */
  tag: string;
  severity: Severity;
  resolved?: boolean;
}

export function pushFor(kind: "opened" | "resolved", inc: { id: string; title: string; severity: Severity }, siteName: string, _siteId: string): PushPayload {
  return {
    title: kind === "resolved" ? `Resolvido · ${siteName}` : `${SEV_LABEL[inc.severity]} · ${siteName}`,
    body: inc.title,
    // Straight to the incident's page (the site is implied by the incident).
    url: `/incidentes/${inc.id}`,
    tag: `incident-${inc.id}`,
    severity: inc.severity,
    resolved: kind === "resolved" || undefined,
  };
}

/** "Claude sugere": opens the incident page, where Aprovar / Recusar are (approving never happens from the push itself). */
export function pushForProposal(inc: { id: string; severity: Severity }, siteName: string, proposals: readonly { label: string; resourceName: string }[]): PushPayload {
  const first = proposals[0]!;
  return {
    title: `Claude sugere · ${siteName}`,
    body: `${first.label}: ${first.resourceName}${proposals.length > 1 ? ` (+${proposals.length - 1})` : ""}. Toque para ver e aprovar.`,
    url: `/incidentes/${inc.id}`,
    tag: `action-${inc.id}`,
    severity: inc.severity,
  };
}

/** "Your Claude token expires soon" (Parte 6d): once, EXPIRY days before; opens Conta → Claude. */
export function pushForTokenExpiry(token: { id: string; name: string; expiresAt: Date }, now: Date): PushPayload {
  const days = Math.max(0, Math.ceil((token.expiresAt.getTime() - now.getTime()) / 86_400_000));
  return {
    title: "Token do Claude vence em breve",
    body: `"${token.name}" para de funcionar ${days <= 1 ? "em menos de 1 dia" : `em ${days} dias`}. Crie outro em Conta → Claude e troque no Claude Code ou no Desktop.`,
    url: "/claude",
    tag: `mcp-token-${token.id}`,
    severity: "info",
  };
}

/** What a person may change on a rule (everything else stays as the default defines it). */
export interface RulePatch {
  enabled?: boolean;
  severity?: Severity;
  value?: number;
  forSec?: number;
}

export function applyRulePatch(rule: Pick<Rule, "type" | "config" | "severity" | "enabled">, patch: RulePatch): { config: RuleConfig; severity: Severity; enabled: boolean } {
  const config = { ...rule.config } as RuleConfig & Record<string, unknown>;
  if (patch.forSec !== undefined) {
    if (rule.type === "absence") (config as AbsenceConfig).maxSilenceSec = Math.max(60, patch.forSec);
    else (config as StateConfig | ThresholdConfig).forSec = Math.max(0, patch.forSec);
  }
  if (patch.value !== undefined && rule.type === "threshold") (config as ThresholdConfig).value = patch.value;
  return { config, severity: patch.severity ?? rule.severity, enabled: patch.enabled ?? rule.enabled };
}
