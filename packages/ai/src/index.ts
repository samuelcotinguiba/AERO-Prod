/**
 * Claude in Aero — choices, prices and estimates (pure, tested). The API shows them on Conta → Claude;
 * the worker will use the same numbers to record what each diagnosis cost and to enforce the monthly cap.
 *
 * Prices: platform.claude.com/docs/en/about-claude/pricing (checked 30/11/2026), US$ per million tokens.
 */

export const MODELS = [
  {
    id: "claude-opus-5-5",
    name: "Opus 5.5",
    hint: "O mais capaz. Melhor para causas difíceis.",
    input: 4,
    output: 20,
    cacheRead: 0.2,
    cacheWrite: 5,
  },
  {
    id: "claude-sonnet-5-5",
    name: "Sonnet 5.5",
    hint: "Rápido e bom no dia a dia, pela metade do preço.",
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
  {
    id: "claude-haiku-5-5",
    name: "Haiku 5.5",
    hint: "O mais barato. Análise mais rasa.",
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
  },
] as const;
export type ModelId = (typeof MODELS)[number]["id"];
export const MODEL_IDS = MODELS.map((m) => m.id) as [ModelId, ...ModelId[]];
export const DEFAULT_MODEL: ModelId = "claude-opus-5-5";

export const EFFORTS = [
  { id: "low", name: "Rápida", hint: "Resposta curta, pensa menos." },
  { id: "medium", name: "Equilibrada", hint: "O padrão: bom resultado sem gastar à toa." },
  { id: "high", name: "Profunda", hint: "Pensa mais. Mais caro e mais lento." },
] as const;
export type Effort = (typeof EFFORTS)[number]["id"];
export const EFFORT_IDS = EFFORTS.map((e) => e.id) as [Effort, ...Effort[]];

/**
 * How a person uses Claude in Aero (Conta → Claude). "subscription": Claude Code/Desktop reads Aero through the
 * MCP tokens and spends the person's plan limit, no key; "api": Aero calls Claude with the person's key and pays
 * per use; "both". Null = not chosen yet: nothing is blocked.
 */
export const AI_MODES = ["subscription", "api", "both"] as const;
export type AiMode = (typeof AI_MODES)[number];
/** Aero may call Claude with this person's key (diagnose button, automatic diagnosis). */
export const usesApi = (mode: string | null | undefined) => mode !== "subscription";
/** This person's Claude Code/Desktop tokens may read Aero. */
export const usesSubscription = (mode: string | null | undefined) => mode !== "api";

export const AUTO_MODES = ["off", "critical"] as const;
export type AutoMode = (typeof AUTO_MODES)[number];

/** Web search on Claude's API: US$ 10 per 1,000 searches. */
export const WEB_SEARCH_USD = 0.01;
export const MAX_SEARCHES = 3;
export const BUDGET_LIMITS = { min: 1, max: 500 } as const;
/** The panel warns when the month's spend passes this share of the cap. */
export const WARN_AT = 0.8;

/** Official sources only (docs/claude-integration.md §3). */
export const ALLOWED_DOMAINS = [
  "docs.aws.amazon.com",
  "aws.amazon.com",
  "health.aws.amazon.com",
  "learn.microsoft.com",
  "azure.status.microsoft",
  "developers.cloudflare.com",
  "www.cloudflarestatus.com",
  "supabase.com",
  "status.supabase.com",
  "www.mongodb.com",
  "status.mongodb.com",
  "render.com",
  "status.render.com",
  "docs.oracle.com",
  "ocistatus.oraclecloud.com",
] as const;

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  webSearches?: number;
}

const model = (id: string) => MODELS.find((m) => m.id === id) ?? MODELS[0];

/** What a call cost, from the usage the API reported. */
export function costOf(modelId: string, u: Usage): number {
  const m = model(modelId);
  const usd =
    (u.inputTokens * m.input + u.outputTokens * m.output + (u.cacheReadTokens ?? 0) * m.cacheRead + (u.cacheWriteTokens ?? 0) * m.cacheWrite) / 1_000_000 +
    (u.webSearches ?? 0) * WEB_SEARCH_USD;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

/**
 * A typical diagnosis, as tokens: Aero sends a ready summary (~2k) + instructions and tool definitions
 * (~4k, cached after the first call), each search brings ~3k of official docs, and the answer (with the
 * model's thinking) grows with the effort. Real numbers replace this once diagnoses run (ai_usage).
 */
export const PROFILE = {
  summary: 2_000,
  instructions: 4_000,
  perSearch: 3_000,
  output: { low: 1_200, medium: 2_500, high: 5_000 } satisfies Record<Effort, number>,
  /** On average a diagnosis uses this share of the allowed searches. */
  searchUse: 0.75,
};

export interface EstimateInput {
  model: string;
  effort: Effort;
  webSearch: boolean;
  maxSearches: number;
}

/** Estimated cost of one diagnosis, in US$. */
export function estimateDiagnosis(s: EstimateInput): number {
  const searches = s.webSearch ? Math.min(MAX_SEARCHES, Math.max(0, s.maxSearches)) * PROFILE.searchUse : 0;
  return costOf(s.model, {
    inputTokens: PROFILE.summary + PROFILE.instructions + searches * PROFILE.perSearch,
    outputTokens: PROFILE.output[s.effort] ?? PROFILE.output.medium,
    webSearches: searches,
  });
}

/** How many diagnoses fit in a budget (rounded down). */
export const diagnosesFor = (budgetUsd: number, perDiagnosis: number) => (perDiagnosis > 0 ? Math.floor(budgetUsd / perDiagnosis) : 0);

/** Estimated month with automatic diagnosis: last 30 days of critical incidents × one diagnosis each. */
export function estimateAutoMonth(criticalLast30d: number, perDiagnosis: number): number {
  return Math.round(criticalLast30d * perDiagnosis * 100) / 100;
}

/** May Aero call Claude now for this person? */
export function budgetState(spentUsd: number, budgetUsd: number): "ok" | "warn" | "over" {
  if (spentUsd >= budgetUsd) return "over";
  return spentUsd >= budgetUsd * WARN_AT ? "warn" : "ok";
}

/** Shape check of an Anthropic API key (no network). The real test happens on the first call. */
export function checkApiKey(raw: unknown): { ok: true; key: string; hint: string } | { ok: false; error: string } {
  const key = String(raw ?? "").trim();
  if (!key) return { ok: false, error: "Cole a chave de API do Claude." };
  if (/^sk-ant-admin/i.test(key)) return { ok: false, error: "Essa é uma chave de administrador (Admin API). Crie uma chave comum em console.anthropic.com → API Keys." };
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) return { ok: false, error: "A chave do Claude começa com sk-ant-. Copie de novo do console.anthropic.com, sem espaços." };
  return { ok: true, key, hint: `sk-ant-…${key.slice(-4)}` };
}

/** "US$ 0,12" (cents) or "US$ 0,004" (below a cent, so it never reads as free). */
export function usd(v: number): string {
  const digits = v > 0 && v < 0.01 ? 3 : 2;
  return `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
