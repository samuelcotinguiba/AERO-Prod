/**
 * GitHub, read-only, for the board (decisões 01/12): a fine-grained token per site, read every minute.
 *
 * What is read, per repository the token can see:
 *  - pull requests (recently updated) → title, branch, state (draft/open/merged/closed);
 *  - branches → names;
 *  - commits on the default branch since the last read → first line of the message.
 * A card is linked when its code (LOJA-12) shows up in a branch name, PR title/body or commit message.
 *
 * Conditional requests (ETag): an unchanged answer is a 304, which GitHub doesn't count against the
 * hourly limit, so reading every minute costs almost nothing when nothing changes.
 *
 * Pure rules (what links come out of what, when a card moves) are separate from the REST client,
 * which takes an injectable fetch so tests never touch the network.
 */
import { ConnectorError } from "./cloud/types";

/** GITHUB_API_URL exists only for local end-to-end tests against a fake server; never set in production. */
const API = (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/+$/, "");
/** Repositories read per round (the rest is ignored and said on screen). */
export const MAX_REPOS = 20;

type Fetch = typeof fetch;

/* ───────────── token ───────────── */

export type TokenCheck = { ok: true; token: string; kind: "fine-grained" | "classic"; hint: string } | { ok: false; error: string };

/** Shape only: the real test is reading /user with it. Classic tokens work but see every repo. */
export function parseGithubToken(input: unknown): TokenCheck {
  const token = typeof input === "string" ? input.trim() : "";
  if (!token) return { ok: false, error: "Cole o token do GitHub." };
  if (/^github_pat_[A-Za-z0-9_]{40,}$/.test(token)) return { ok: true, token, kind: "fine-grained", hint: `github_pat_…${token.slice(-4)}` };
  if (/^ghp_[A-Za-z0-9]{30,}$/.test(token)) return { ok: true, token, kind: "classic", hint: `ghp_…${token.slice(-4)}` };
  if (/^(gho|ghu|ghs|ghr)_/.test(token)) return { ok: false, error: "Esse é um token de app ou de sessão. Crie um token pessoal (fine-grained) em github.com/settings/personal-access-tokens." };
  return { ok: false, error: "Não parece um token do GitHub (começa com github_pat_)." };
}

/* ───────────── client ───────────── */

export interface Cached<T> {
  status: 200 | 304;
  data: T | null;
  etag: string | null;
}

export function githubApi(token: string, f: Fetch = fetch) {
  async function get<T>(path: string, etag?: string | null): Promise<Cached<T>> {
    let res: Response;
    try {
      res = await f(`${API}${path}`, {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "aero-monitor",
          ...(etag ? { "if-none-match": etag } : {}),
        },
      });
    } catch {
      throw new ConnectorError("Não foi possível falar com o GitHub agora.", "network");
    }
    if (res.status === 304) return { status: 304, data: null, etag: etag ?? null };
    if (res.status === 401) throw new ConnectorError("O GitHub recusou o token (expirou ou foi apagado). Gere outro e troque aqui.", "auth");
    if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0")
      throw new ConnectorError("Limite de consultas do GitHub atingido nesta hora. O Aero tenta de novo sozinho.", "provider");
    if (res.status === 403 || res.status === 404) throw new ConnectorError(`O token não tem acesso a ${path.split("?")[0]}. Confira os repositórios e as permissões do token.`, "permission");
    if (!res.ok) throw new ConnectorError(`O GitHub respondeu ${res.status}.`, "provider");
    return { status: 200, data: (await res.json()) as T, etag: res.headers.get("etag") };
  }

  return {
    get,
    user: async () => (await get<{ login: string }>("/user")).data!,
    /** Repositories the token can see (fine-grained: only the ones chosen when creating it). */
    repos: async () =>
      (await get<GhRepo[]>("/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member")).data!.map((r) => ({
        fullName: r.full_name,
        private: r.private,
        defaultBranch: r.default_branch,
        url: r.html_url,
      })),
    pulls: (repo: string, etag?: string | null) => get<GhPull[]>(`/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=50`, etag),
    branches: (repo: string, etag?: string | null) => get<GhBranch[]>(`/repos/${repo}/branches?per_page=100`, etag),
    commits: (repo: string, since: string, etag?: string | null) => get<GhCommit[]>(`/repos/${repo}/commits?since=${encodeURIComponent(since)}&per_page=100`, etag),
  };
}
export type GithubApi = ReturnType<typeof githubApi>;

export interface GhRepo {
  full_name: string;
  private: boolean;
  default_branch: string;
  html_url: string;
}
export interface GhPull {
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  draft?: boolean;
  merged_at: string | null;
  html_url: string;
  updated_at: string;
  head: { ref: string };
}
export interface GhBranch {
  name: string;
}
export interface GhCommit {
  sha: string;
  html_url: string;
  commit: { message: string; author: { date: string } | null };
}
export interface Repo {
  fullName: string;
  private: boolean;
  defaultBranch: string;
  url: string;
}

/* ───────────── rules (pure) ───────────── */

export type PrState = "draft" | "open" | "merged" | "closed";
export type LinkKind = "branch" | "pull_request" | "commit";

export interface FoundLink {
  /** Card number on this site's board (LOJA-12 → 12). */
  cardNumber: number;
  kind: LinkKind;
  /** Stable per repository: "owner/repo#12", "owner/repo:branch", "owner/repo@sha". */
  externalId: string;
  url: string;
  title: string;
  state: string;
}

export const prState = (p: Pick<GhPull, "state" | "draft" | "merged_at">): PrState => (p.merged_at ? "merged" : p.state === "closed" ? "closed" : p.draft ? "draft" : "open");

/** `refs(text)` finds card numbers in a text (the board's extractCardRefs with its prefix). */
type Refs = (text: string) => number[];

export function linksFromPulls(repo: string, pulls: GhPull[], refs: Refs): FoundLink[] {
  return pulls.flatMap((p) => {
    const numbers = new Set([...refs(p.title), ...refs(p.head.ref), ...refs(p.body ?? "")]);
    return [...numbers].map((cardNumber) => ({
      cardNumber,
      kind: "pull_request" as const,
      externalId: `${repo}#${p.number}`,
      url: p.html_url,
      title: `#${p.number} ${p.title}`.slice(0, 200),
      state: prState(p),
    }));
  });
}

export function linksFromBranches(repo: Repo, branches: GhBranch[], refs: Refs): FoundLink[] {
  return branches.flatMap((b) =>
    refs(b.name).map((cardNumber) => ({
      cardNumber,
      kind: "branch" as const,
      externalId: `${repo.fullName}:${b.name}`,
      url: `${repo.url}/tree/${b.name.split("/").map(encodeURIComponent).join("/")}`,
      title: b.name,
      state: "active",
    })),
  );
}

export function linksFromCommits(repo: string, commits: GhCommit[], refs: Refs): FoundLink[] {
  return commits.flatMap((c) => {
    const first = c.commit.message.split("\n")[0] ?? "";
    return refs(c.commit.message).map((cardNumber) => ({
      cardNumber,
      kind: "commit" as const,
      externalId: `${repo}@${c.sha}`,
      url: c.html_url,
      title: `${c.sha.slice(0, 7)} ${first}`.slice(0, 200),
      state: "pushed",
    }));
  });
}

export type ColumnKind = "backlog" | "todo" | "doing" | "review" | "done";

/**
 * Where a PR change moves its card (null = stays). Only on a change of state, so a card moved back
 * by hand stays where the person put it:
 *  - PR became open (not draft) and the card is still before review → first review column;
 *  - PR merged and the card isn't done → first done column.
 * A closed (not merged) or draft PR never moves anything.
 */
export function autoMoveTarget(prev: string | null, next: PrState, cardKind: ColumnKind, columns: { id: string; kind: ColumnKind; position: number }[]): string | null {
  if (prev === next) return null;
  const first = (kind: ColumnKind) => [...columns].filter((c) => c.kind === kind).sort((a, b) => a.position - b.position)[0]?.id ?? null;
  if (next === "merged") return cardKind === "done" ? null : first("done");
  if (next === "open" && (cardKind === "backlog" || cardKind === "todo" || cardKind === "doing")) return first("review");
  return null;
}

/** What the PR state means, in Portuguese, for the card. */
export const PR_STATE_PT: Record<PrState, string> = { draft: "rascunho", open: "aberto", merged: "mergeado", closed: "fechado" };
