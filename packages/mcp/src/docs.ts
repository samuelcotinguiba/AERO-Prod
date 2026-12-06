/**
 * Docs cache (Parte 6b), pure and tested: which provider a doc URL belongs to, and how a question is
 * matched against the cached excerpts (doc_snippets) without full-text search in the database:
 * the candidate rows are few (non-expired, one provider) and the ranking must be deterministic.
 */

/** Official domain → provider (same list as ALLOWED_DOMAINS in @aero/ai). */
const DOMAIN_PROVIDER: [string, string][] = [
  ["docs.aws.amazon.com", "aws"],
  ["health.aws.amazon.com", "aws"],
  ["aws.amazon.com", "aws"],
  ["learn.microsoft.com", "azure"],
  ["azure.status.microsoft", "azure"],
  ["developers.cloudflare.com", "cloudflare"],
  ["www.cloudflarestatus.com", "cloudflare"],
  ["status.supabase.com", "supabase"],
  ["supabase.com", "supabase"],
  ["status.mongodb.com", "mongodb-atlas"],
  ["www.mongodb.com", "mongodb-atlas"],
  ["status.render.com", "render"],
  ["render.com", "render"],
  ["docs.oracle.com", "oracle"],
  ["ocistatus.oraclecloud.com", "oracle"],
];

export const DOC_PROVIDERS = ["aws", "azure", "cloudflare", "supabase", "mongodb-atlas", "render", "oracle"] as const;

/** Provider of an official doc URL, or null when the URL is not on an allowed domain. */
export function providerOfUrl(raw: string): string | null {
  let host: string;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    host = u.host.toLowerCase();
  } catch {
    return null;
  }
  for (const [domain, provider] of DOMAIN_PROVIDER) if (host === domain || host.endsWith(`.${domain}`)) return provider;
  return null;
}

const STOP = new Set(
  "the and for with from that this what when how why does are not can your you its into about after before over under than then there have has was were will would should could which while per pelo pela para por com sem que como uma umas uns dos das nos nas não sao são está esta isso esse essa qual quais quando onde mais menos depois antes free plan plano".split(
    " ",
  ),
);

/** Lowercase, no accents, words of 3+ letters/digits, without common words, deduplicated. */
export function terms(text: string): string[] {
  const words = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
  return [...new Set(words)];
}

export interface SnippetRow {
  provider: string;
  url: string;
  title: string;
  snippet: string;
  /** The search query that found it: matched, never returned. */
  query: string;
  fetchedAt: Date;
}

/**
 * Best excerpts for a question: a row counts when at least half of the question's terms appear in its
 * title, text or original query (title hits weigh double). One per URL (its best excerpt), then by score,
 * newest, URL. Empty when nothing is close enough: Claude should then search the web.
 */
export function rankSnippets(question: string, rows: readonly SnippetRow[], max = 3): SnippetRow[] {
  const q = terms(question);
  if (!q.length) return [];
  const need = Math.max(1, Math.ceil(q.length / 2));
  const scored = rows
    .map((r) => {
      const title = new Set(terms(r.title));
      const body = new Set([...terms(r.snippet), ...terms(r.query)]);
      let hits = 0;
      let score = 0;
      for (const t of q) {
        const inTitle = title.has(t);
        if (inTitle || body.has(t)) hits++;
        score += (inTitle ? 2 : 0) + (body.has(t) ? 1 : 0);
      }
      return { r, hits, score };
    })
    .filter((x) => x.hits >= need)
    .sort((a, b) => b.score - a.score || b.r.fetchedAt.getTime() - a.r.fetchedAt.getTime() || a.r.url.localeCompare(b.r.url) || a.r.snippet.localeCompare(b.r.snippet));
  const out: SnippetRow[] = [];
  const urls = new Set<string>();
  for (const { r } of scored) {
    if (urls.has(r.url)) continue;
    urls.add(r.url);
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}
