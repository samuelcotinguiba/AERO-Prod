import { describe, expect, it, vi } from "vitest";
import { autoMoveTarget, githubApi, linksFromBranches, linksFromCommits, linksFromPulls, parseGithubToken, prState, type GhPull } from "./github";

// Same matcher as @aero/board's extractCardRefs, kept local so this package doesn't depend on the board.
const refs = (text: string) => [...text.matchAll(/(?:^|[^A-Za-z0-9])LOJA-(\d{1,6})(?![0-9])/gi)].map((m) => Number(m[1]));
const pr = (over: Partial<GhPull> = {}): GhPull => ({
  number: 7,
  title: "Checkout: valida CEP",
  body: null,
  state: "open",
  draft: false,
  merged_at: null,
  html_url: "https://github.com/joao/loja/pull/7",
  updated_at: "2026-12-01T10:00:00Z",
  head: { ref: "loja-3-cep" },
  ...over,
});

describe("parseGithubToken", () => {
  it("accepts fine-grained and classic tokens, showing only the last 4 characters", () => {
    const fg = parseGithubToken(`  github_pat_${"A".repeat(30)}_${"b".repeat(50)}wxyz `);
    expect(fg).toMatchObject({ ok: true, kind: "fine-grained", hint: "github_pat_…wxyz" });
    expect(parseGithubToken(`ghp_${"a".repeat(36)}`)).toMatchObject({ ok: true, kind: "classic" });
  });

  it("refuses app/session tokens and anything else", () => {
    expect(parseGithubToken(`ghs_${"a".repeat(36)}`)).toMatchObject({ ok: false });
    expect(parseGithubToken("sk-ant-123")).toMatchObject({ ok: false });
    expect(parseGithubToken("")).toMatchObject({ ok: false, error: "Cole o token do GitHub." });
  });
});

describe("githubApi", () => {
  it("sends the token and the stored ETag; a 304 means nothing changed", async () => {
    const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const h = init?.headers as Record<string, string>;
      expect(h.authorization).toBe("Bearer tok");
      expect(h["if-none-match"]).toBe('W/"abc"');
      return new Response(null, { status: 304 });
    });
    const r = await githubApi("tok", f as unknown as typeof fetch).pulls("joao/loja", 'W/"abc"');
    expect(r).toEqual({ status: 304, data: null, etag: 'W/"abc"' });
  });

  it("explains a rejected token, a missing permission and the hourly limit", async () => {
    const call = (status: number, headers: Record<string, string> = {}) => githubApi("tok", (async () => new Response("{}", { status, headers })) as unknown as typeof fetch).user();
    await expect(call(401)).rejects.toMatchObject({ kind: "auth" });
    await expect(call(403)).rejects.toMatchObject({ kind: "permission" });
    await expect(call(403, { "x-ratelimit-remaining": "0" })).rejects.toMatchObject({ kind: "provider", message: expect.stringContaining("Limite") });
  });
});

describe("links", () => {
  it("a PR links the cards named in its title, branch or body, once each", () => {
    const l = linksFromPulls("joao/loja", [pr({ title: "LOJA-3: valida CEP", body: "Fecha LOJA-3 e LOJA-4" })], refs);
    expect(l.map((x) => x.cardNumber).sort()).toEqual([3, 4]);
    expect(l[0]).toMatchObject({ kind: "pull_request", externalId: "joao/loja#7", state: "open", title: "#7 LOJA-3: valida CEP" });
  });

  it("PR state: draft, open, merged, closed", () => {
    expect(prState(pr({ draft: true }))).toBe("draft");
    expect(prState(pr())).toBe("open");
    expect(prState(pr({ state: "closed", merged_at: "2026-12-01T11:00:00Z" }))).toBe("merged");
    expect(prState(pr({ state: "closed" }))).toBe("closed");
  });

  it("branches and commits", () => {
    const repo = { fullName: "joao/loja", private: true, defaultBranch: "main", url: "https://github.com/joao/loja" };
    expect(linksFromBranches(repo, [{ name: "feat/loja-12-busca" }, { name: "main" }], refs)).toEqual([
      { cardNumber: 12, kind: "branch", externalId: "joao/loja:feat/loja-12-busca", url: "https://github.com/joao/loja/tree/feat/loja-12-busca", title: "feat/loja-12-busca", state: "active" },
    ]);
    const c = linksFromCommits("joao/loja", [{ sha: "abcdef1234", html_url: "u", commit: { message: "fix(cep): LOJA-3 aceita traço\n\ndetalhes", author: null } }], refs);
    expect(c).toEqual([{ cardNumber: 3, kind: "commit", externalId: "joao/loja@abcdef1234", url: "u", title: "abcdef1 fix(cep): LOJA-3 aceita traço", state: "pushed" }]);
  });

  it("doesn't take LOJA-30 for LOJA-3 or a word that only contains the prefix", () => {
    expect(linksFromBranches({ fullName: "a/b", private: false, defaultBranch: "main", url: "u" }, [{ name: "minhaLOJA-3" }, { name: "loja-30" }], refs).map((x) => x.cardNumber)).toEqual([30]);
  });
});

describe("autoMoveTarget", () => {
  const cols = [
    { id: "ideias", kind: "backlog" as const, position: 1 },
    { id: "fazer", kind: "todo" as const, position: 2 },
    { id: "andamento", kind: "doing" as const, position: 3 },
    { id: "revisao", kind: "review" as const, position: 4 },
    { id: "feito", kind: "done" as const, position: 5 },
  ];

  it("PR opened → review; merged → done", () => {
    expect(autoMoveTarget(null, "open", "doing", cols)).toBe("revisao");
    expect(autoMoveTarget("draft", "open", "todo", cols)).toBe("revisao");
    expect(autoMoveTarget("open", "merged", "review", cols)).toBe("feito");
    expect(autoMoveTarget(null, "merged", "todo", cols)).toBe("feito");
  });

  it("only on a change, never backwards, never for draft or closed", () => {
    expect(autoMoveTarget("open", "open", "doing", cols)).toBeNull();
    expect(autoMoveTarget(null, "open", "done", cols)).toBeNull();
    expect(autoMoveTarget(null, "open", "review", cols)).toBeNull();
    expect(autoMoveTarget(null, "draft", "todo", cols)).toBeNull();
    expect(autoMoveTarget("open", "closed", "review", cols)).toBeNull();
    expect(autoMoveTarget("open", "merged", "done", cols)).toBeNull();
  });

  it("a board without a review column just doesn't move on open", () => {
    expect(autoMoveTarget(null, "open", "doing", cols.filter((c) => c.kind !== "review"))).toBeNull();
  });
});
