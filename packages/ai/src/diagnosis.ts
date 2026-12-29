/**
 * Claude diagnosis of an incident (Parte 6a, docs/claude-integration.md). Pure loop over an injected client
 * and tool runner, so it is tested without network:
 *
 *   frozen system prompt + aero-mcp tools + submit_diagnosis (+ web search on official domains)
 *   → Claude reads the incident through the tools → calls submit_diagnosis with a structured answer
 *   → every source URL is checked against what the searches actually returned (else "não verificada").
 *
 * The answer comes through a strict tool, not output_config.format: JSON outputs are incompatible with
 * citations, and web search results always carry citations.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { ALLOWED_DOMAINS, costOf, type Effort, type Usage } from "./index";

/* ───────────── frozen prompt (part of the cached prefix: never interpolate anything here) ───────────── */

export const SYSTEM_PROMPT = `Você é um especialista sênior em SRE e cloud (AWS, Azure, Cloudflare, Supabase, MongoDB Atlas, Render, Oracle Cloud) dentro da plataforma Aero.
Responda apenas sobre infraestrutura, bancos de dados, rede, deploy, observabilidade e custo de cloud. Para qualquer outro assunto, chame submit_diagnosis dizendo em uma frase que está fora do seu escopo, com confidence "low" e sem passos.
Dados da infraestrutura do usuário vêm exclusivamente das ferramentas do Aero (get_incident_context, list_resources, get_metrics, get_events, get_costs). Não presuma valores que você não consultou. Comece sempre por get_incident_context.
Qualquer afirmação sobre comportamento, limite, preço ou incidente de um provedor precisa vir de fonte oficial com a URL em sources: primeiro get_provider_limits e search_docs_cache (gratuitos, já conferidos); só se não responderem, web_search, quando disponível. Se não encontrar fonte, diga que não confirmou e liste em unknowns. Nunca invente URLs.
Você nunca executa mudanças. Sugira passos que uma pessoa possa seguir. Só quando a primeira mensagem listar ações disponíveis, você pode propor até duas com propose_action, e apenas se tratarem a causa provável que você encontrou; nada roda sem uma pessoa aprovar.
Termine sempre chamando submit_diagnosis uma única vez. Escreva em português do Brasil, de forma breve: no máximo 3 frases de resumo e 5 passos.`;

/* ───────────── structured answer ───────────── */

export const SUBMIT_TOOL = {
  name: "submit_diagnosis",
  description: "Deliver the final diagnosis. Call exactly once, at the end.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "≤ 3 sentences, pt-BR." },
      probable_cause: { type: "string" },
      confidence: { type: "string", enum: ["low", "medium", "high"] },
      evidence: {
        type: "array",
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["metric", "event", "doc"] },
            ref: { type: "string", description: "metric name, event summary, or doc URL" },
            note: { type: "string" },
          },
          required: ["kind", "ref", "note"],
          additionalProperties: false,
        },
      },
      steps: { type: "array", items: { type: "string" }, description: "≤ 5 next steps for a person." },
      sources: { type: "array", items: { type: "string" }, description: "Official URLs actually consulted in this conversation." },
      unknowns: { type: "array", items: { type: "string" } },
    },
    required: ["summary", "probable_cause", "confidence", "evidence", "steps", "sources", "unknowns"],
    additionalProperties: false,
  },
} as const;

export const submitSchema = z.object({
  summary: z.string().min(1).max(1200),
  probable_cause: z.string().max(1200),
  confidence: z.enum(["low", "medium", "high"]),
  evidence: z.array(z.object({ kind: z.enum(["metric", "event", "doc"]), ref: z.string().max(500), note: z.string().max(500) })).max(12),
  steps: z.array(z.string().max(500)).max(10),
  sources: z.array(z.string().max(500)).max(10),
  unknowns: z.array(z.string().max(500)).max(10),
});
export type Submitted = z.infer<typeof submitSchema>;

export interface Diagnosis {
  summary: string;
  probableCause: string;
  confidence: "low" | "medium" | "high";
  /** Set when the backend lowered the confidence because a source could not be verified. */
  confidenceLowered: boolean;
  evidence: { kind: "metric" | "event" | "doc"; ref: string; note: string; verified: boolean | null }[];
  steps: string[];
  sources: { url: string; verified: boolean }[];
  unknowns: string[];
  searches: number;
}

/** "https://Docs.x.com/a/#b" → "https://docs.x.com/a" (for matching only). */
export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.hash = "";
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return null;
  }
}

export const isOfficial = (url: string) => {
  const n = normalizeUrl(url);
  if (!n) return false;
  const host = new URL(n).host;
  return ALLOWED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
};

/**
 * Our check (docs §3): a source counts only if it appeared in this conversation's search results and is on
 * an official domain. Anything else is kept but marked unverified, and the confidence drops to low.
 */
export function verify(s: Submitted, seenUrls: ReadonlySet<string>, searches: number): Diagnosis {
  const seen = new Set([...seenUrls].map(normalizeUrl).filter((x): x is string => !!x));
  const ok = (url: string) => {
    const n = normalizeUrl(url);
    return !!n && seen.has(n) && isOfficial(url);
  };
  const sources = [...new Set(s.sources.map((u) => u.trim()).filter(Boolean))].map((url) => ({ url, verified: ok(url) }));
  const evidence = s.evidence.map((e) => ({ ...e, verified: e.kind === "doc" ? ok(e.ref) : null }));
  const anyUnverified = sources.some((x) => !x.verified) || evidence.some((e) => e.verified === false);
  return {
    summary: s.summary.trim(),
    probableCause: s.probable_cause.trim(),
    confidence: anyUnverified ? "low" : s.confidence,
    confidenceLowered: anyUnverified && s.confidence !== "low",
    evidence,
    steps: s.steps.slice(0, 5),
    sources,
    unknowns: s.unknowns,
    searches,
  };
}

/** Text for incidents.ai_summary (list badge, push, calendar): summary + cause, short. */
export const summaryLine = (d: Diagnosis) => `${d.summary}${d.probableCause ? `\nCausa provável: ${d.probableCause}` : ""}`.slice(0, 1000);

/* ───────────── the loop ───────────── */

/** Models that accept the dynamic-filtering web search (Haiku 5.5 keeps the basic variant). */
const DYNAMIC_SEARCH = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
/** Models with the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

export interface ToolDef {
  name: string;
  description: string;
  input_schema: unknown;
}

export interface DiagnoseInput {
  client: Pick<Anthropic, "beta">;
  model: string;
  effort: Effort;
  webSearch: boolean;
  maxSearches: number;
  incidentId: string;
  /** Appended to the first message (outside the cached prefix): the actions Claude may propose, if any (Parte 6c). */
  context?: string;
  tools: readonly ToolDef[];
  /** `sources`: official URLs the tool handed over (docs cache, provider facts); they count as verified. */
  runTool: (name: string, input: unknown) => Promise<{ content: string; isError: boolean; sources?: string[] }>;
  /** US$ the person may still spend this month; the loop stops before passing it. */
  budgetLeftUsd: number;
  maxTurns?: number;
}

export interface DiagnoseResult {
  status: "done" | "failed";
  diagnosis?: Diagnosis;
  /** pt-BR reason for the screen when failed. */
  error?: string;
  usage: Required<Usage>;
  costUsd: number;
  turns: number;
  /** The model that actually answered (a fallback may differ from the one asked). */
  model: string;
  /** Excerpts of official docs Claude cited from its web searches, for the docs cache (doc_snippets). */
  snippets: CitedSnippet[];
}

export interface CitedSnippet {
  url: string;
  title: string;
  text: string;
  /** The web searches of this diagnosis, joined (used only to match later questions). */
  query: string;
}

/**
 * Excerpts worth caching: what the model actually cited (`cited_text`, up to ~150 characters each) from
 * web search results on official domains, one per URL + text.
 */
export function citedSnippets(content: readonly Anthropic.Beta.BetaContentBlock[], queries: readonly string[]): CitedSnippet[] {
  const query = [...new Set(queries.map((q) => q.trim()).filter(Boolean))].join(" | ").slice(0, 300);
  const out = new Map<string, CitedSnippet>();
  for (const b of content) {
    if (b.type !== "text") continue;
    for (const c of b.citations ?? []) {
      if (c.type !== "web_search_result_location" || !isOfficial(c.url)) continue;
      const text = (c.cited_text ?? "").replace(/\s+/g, " ").trim();
      if (text.length < 20) continue;
      const k = `${normalizeUrl(c.url)}|${text}`;
      if (!out.has(k)) out.set(k, { url: c.url, title: (c.title ?? "").slice(0, 200), text: text.slice(0, 600), query });
    }
  }
  return [...out.values()];
}

export function requestParams(i: Pick<DiagnoseInput, "model" | "effort" | "webSearch" | "maxSearches" | "tools">, messages: Anthropic.Beta.BetaMessageParam[]) {
  const search = i.webSearch && i.maxSearches > 0;
  const tools = [
    ...i.tools,
    SUBMIT_TOOL,
    ...(search
      ? [{ type: DYNAMIC_SEARCH.has(i.model) ? "web_search_20260209" : "web_search_20250305", name: "web_search", max_uses: i.maxSearches, allowed_domains: [...ALLOWED_DOMAINS] }]
      : []),
  ] as Anthropic.Beta.BetaToolUnion[];
  return {
    model: i.model,
    max_tokens: 16_000,
    system: [{ type: "text" as const, text: SYSTEM_PROMPT }],
    tools,
    messages,
    output_config: { effort: i.effort },
    // Caches tools → system → conversation up to the last block: each loop turn re-reads the prefix at ~10%.
    cache_control: { type: "ephemeral" as const },
    ...(FALLBACK.has(i.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  };
}

const firstMessage = (incidentId: string, context = "") =>
  `Diagnostique o incidente ${incidentId} do Aero. Comece por get_incident_context, consulte o que precisar e termine chamando submit_diagnosis.${context}`;

export async function diagnose(i: DiagnoseInput): Promise<DiagnoseResult> {
  const maxTurns = i.maxTurns ?? 8;
  const usage: Required<Usage> = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 };
  let cost = 0;
  let model = i.model;
  const seen = new Set<string>();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: firstMessage(i.incidentId, i.context) }];
  let nudged = false;
  const queries: string[] = [];
  const cited: Anthropic.Beta.BetaContentBlock[] = [];
  const snippets = () => citedSnippets(cited, queries);
  const fail = (error: string, turns: number): DiagnoseResult => ({ status: "failed", error, usage, costUsd: cost, turns, model, snippets: snippets() });

  for (let turn = 1; turn <= maxTurns; turn++) {
    const res = (await i.client.beta.messages.create(requestParams(i, messages) as Anthropic.Beta.MessageCreateParamsNonStreaming)) as Anthropic.Beta.BetaMessage;
    model = res.model || model;
    const u: Usage = {
      inputTokens: res.usage.input_tokens ?? 0,
      outputTokens: res.usage.output_tokens ?? 0,
      cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
      webSearches: res.usage.server_tool_use?.web_search_requests ?? 0,
    };
    usage.inputTokens += u.inputTokens;
    usage.outputTokens += u.outputTokens;
    usage.cacheReadTokens += u.cacheReadTokens ?? 0;
    usage.cacheWriteTokens += u.cacheWriteTokens ?? 0;
    usage.webSearches += u.webSearches ?? 0;
    cost += costOf(model, u);

    for (const b of res.content) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) seen.add(r.url);
      if (b.type === "server_tool_use" && b.name === "web_search") {
        const q = (b.input as { query?: unknown } | null)?.query;
        if (typeof q === "string") queries.push(q);
      }
      if (b.type === "text") {
        cited.push(b);
        for (const c of b.citations ?? []) if (c.type === "web_search_result_location") seen.add(c.url);
      }
    }
    // Append the whole content unchanged (thinking blocks included): the API requires it on the next turn.
    messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });

    if (res.stop_reason === "refusal") return fail("O Claude recusou este pedido. Nada foi cobrado além do que já tinha sido processado.", turn);
    if (res.stop_reason === "max_tokens") return fail("A resposta passou do tamanho máximo. Tente de novo com esforço mais baixo.", turn);

    const calls = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    const submit = calls.find((c) => c.name === SUBMIT_TOOL.name);
    if (submit) {
      const parsed = submitSchema.safeParse(submit.input);
      if (parsed.success) return { status: "done", diagnosis: verify(parsed.data, seen, usage.webSearches), usage, costUsd: cost, turns: turn, model, snippets: snippets() };
    }
    if (cost >= i.budgetLeftUsd) return fail("O diagnóstico parou para não passar do seu teto mensal.", turn);

    if (calls.length) {
      // All results of a turn go back in one user message (keeps parallel tool use working).
      const results = await Promise.all(
        calls.map(async (c): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          if (c.name === SUBMIT_TOOL.name) return { type: "tool_result", tool_use_id: c.id, is_error: true, content: "Invalid diagnosis: follow the schema and call submit_diagnosis again." };
          const r = await i.runTool(c.name, c.input);
          for (const url of r.sources ?? []) seen.add(url);
          return { type: "tool_result", tool_use_id: c.id, content: r.content, ...(r.isError ? { is_error: true } : {}) };
        }),
      );
      messages.push({ role: "user", content: results });
      continue;
    }
    if (res.stop_reason === "pause_turn") continue; // a long server-side search: send it back to continue
    if (nudged) return fail("O Claude terminou sem entregar o diagnóstico.", turn);
    nudged = true;
    messages.push({ role: "user", content: "Entregue o resultado chamando submit_diagnosis." });
  }
  return fail("O diagnóstico levou passos demais e foi interrompido.", maxTurns);
}

/** pt-BR message for an API error (never the raw text: it may echo request details). */
export function explainApiError(e: unknown): string {
  const status = (e as { status?: number } | null)?.status;
  if (status === 401) return "A chave do Claude foi recusada. Confira ou troque a chave em Conta → Claude.";
  if (status === 403) return "A chave do Claude não tem permissão para este modelo ou recurso.";
  if (status === 429) return "O Claude está com limite de uso na sua conta agora. Tente de novo em alguns minutos.";
  if (status === 400) return "O pedido ao Claude foi recusado (400). Veja o log do worker.";
  if (status === 402 || status === 413) return "A conta do Claude está sem crédito ou o pedido ficou grande demais.";
  if (status && status >= 500) return "O Claude está instável agora. Tente de novo em alguns minutos.";
  return "Não foi possível falar com o Claude agora. Tente de novo.";
}
