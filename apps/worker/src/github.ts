/**
 * GitHub → board (rules in @aero/connectors/github, decisões 01/12).
 * The 15 s tick finds GitHub integrations due (every 1 min by default) and runs one job each:
 * read PRs, branches and new commits of each repository the token sees, link them to the cards whose
 * code they mention, and move cards when a PR opens or merges (if the board allows; never on the
 * first read, so connecting doesn't reshuffle a board with old merged PRs).
 */
import type { Queue } from "bullmq";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { schema, type Db } from "@aero/db";
import { canEnterColumn, effectsOfMove, extractCardRefsAny, type ColumnKind } from "@aero/board";
import { ConnectorError } from "@aero/connectors/cloud";
import { MAX_REPOS, PR_STATE_PT, autoMoveTarget, githubApi, linksFromBranches, linksFromCommits, linksFromPulls, type FoundLink, type PrState, type Repo } from "@aero/connectors/github";
import { loadMasterKeys, openEnvelope, secretContext, type Envelope } from "@aero/crypto";

const { integrations, boards, boardColumns, cards, cardLinks, incidents, activityLog } = schema;

/** Non-secret state kept in integrations.meta. */
export interface GithubMeta {
  account?: string;
  repos?: Repo[];
  reposAt?: string;
  /** More repositories than MAX_REPOS: only the most recently pushed are read. */
  truncated?: number;
  etags?: Record<string, string>;
  commitsSince?: Record<string, string>;
  /** First read done: from now on PR changes may move cards. */
  primed?: boolean;
  lastMoves?: number;
}

const REPOS_EVERY_MS = 10 * 60_000;
const FIRST_COMMITS_DAYS = 14;

let masterKeys: Buffer[] | null = null;
const keys = () => (masterKeys ??= loadMasterKeys());

export async function scheduleGithubSyncs(db: Db, queue: Queue, now = new Date()) {
  const due = await db
    .select({ id: integrations.id, last: integrations.lastSyncAt })
    .from(integrations)
    .where(
      and(
        eq(integrations.provider, "github"),
        or(isNull(integrations.lastSyncAt), lt(integrations.lastSyncAt, sql`${now.toISOString()}::timestamptz - make_interval(secs => ${integrations.pollIntervalSec} - 2)`)),
      ),
    );
  if (!due.length) return 0;
  await queue.addBulk(
    due.map((i) => ({
      name: "github",
      data: { integrationId: i.id },
      // One job per completed read: a new id once lastSyncAt moves, and "Ler agora" (lastSyncAt = null) never collides with the last one;
      // the minute in the id means a read that crashed before saving is retried a minute later instead of stuck.
      opts: { jobId: `gh-${i.id}-${i.last ? i.last.getTime() : "now"}-${Math.floor(now.getTime() / 60_000)}`, removeOnComplete: 200, removeOnFail: 200 },
    })),
  );
  return due.length;
}

export async function runGithubSync(db: Db, integrationId: string, now = new Date(), f: typeof fetch = fetch) {
  const [integ] = await db.select().from(integrations).where(eq(integrations.id, integrationId));
  if (!integ || integ.provider !== "github") return { skipped: true };
  const meta: GithubMeta = { ...((integ.meta ?? {}) as GithubMeta) };
  const save = (set: Partial<typeof integ>) => db.update(integrations).set({ ...set, meta, lastSyncAt: now }).where(eq(integrations.id, integ.id));

  try {
    if (!integ.siteId) throw new ConnectorError("Integração sem site.", "provider");
    const token = openEnvelope<{ token: string }>(keys(), integ.credentials as Envelope, secretContext.integration(integ.organizationId, "github")).value.token;
    const gh = githubApi(token, f);
    const [[board], user] = await Promise.all([db.select().from(boards).where(eq(boards.siteId, integ.siteId)), meta.account ? Promise.resolve(null) : gh.user()]);
    if (!board) throw new ConnectorError("Este site ainda não tem quadro.", "provider");
    if (user) meta.account = user.login;

    // Repositories: refreshed every 10 min (a new repo added to the token shows up by itself).
    if (!meta.repos || !meta.reposAt || now.getTime() - new Date(meta.reposAt).getTime() > REPOS_EVERY_MS) {
      const all = await gh.repos();
      meta.repos = all.slice(0, MAX_REPOS);
      meta.truncated = Math.max(0, all.length - MAX_REPOS);
      meta.reposAt = now.toISOString();
    }

    const [columns, boardCards] = await Promise.all([
      db.select().from(boardColumns).where(eq(boardColumns.boardId, board.id)),
      db.select({ id: cards.id, number: cards.number, columnId: cards.columnId, incidentId: cards.incidentId }).from(cards).where(and(eq(cards.boardId, board.id), isNull(cards.archivedAt))),
    ]);
    const byNumber = new Map(boardCards.map((c) => [c.number, c]));
    // Current code and older ones (a renamed board keeps its old branches linked).
    const refs = (text: string) => extractCardRefsAny(text, [board.prefix, ...board.prefixHistory]).filter((n) => byNumber.has(n));
    const existing = boardCards.length
      ? await db.select().from(cardLinks).where(and(eq(cardLinks.provider, "github"), inArray(cardLinks.cardId, boardCards.map((c) => c.id))))
      : [];
    const key = (cardId: string, kind: string, externalId: string) => `${cardId}|${kind}|${externalId}`;
    const before = new Map(existing.map((l) => [key(l.cardId, l.kind, l.externalId), l]));

    // Read every repository (304 = unchanged, free).
    meta.etags ??= {};
    meta.commitsSince ??= {};
    const found: FoundLink[] = [];
    const freshBranches = new Set<string>();
    for (const repo of meta.repos) {
      const [pulls, branches, commits] = await Promise.all([
        gh.pulls(repo.fullName, meta.etags[`pulls:${repo.fullName}`]),
        gh.branches(repo.fullName, meta.etags[`branches:${repo.fullName}`]),
        gh.commits(repo.fullName, meta.commitsSince[repo.fullName] ?? new Date(now.getTime() - FIRST_COMMITS_DAYS * 86_400_000).toISOString()),
      ]);
      if (pulls.status === 200) {
        found.push(...linksFromPulls(repo.fullName, pulls.data!, refs));
        if (pulls.etag) meta.etags[`pulls:${repo.fullName}`] = pulls.etag;
      }
      if (branches.status === 200) {
        found.push(...linksFromBranches(repo, branches.data!, refs));
        freshBranches.add(repo.fullName);
        if (branches.etag) meta.etags[`branches:${repo.fullName}`] = branches.etag;
      }
      if (commits.status === 200) found.push(...linksFromCommits(repo.fullName, commits.data!, refs));
      meta.commitsSince[repo.fullName] = now.toISOString();
    }

    // Save links that are new or changed.
    let saved = 0;
    const prChanges: { cardId: string; prev: string | null; next: PrState; title: string }[] = [];
    const seen = new Set<string>();
    for (const l of found) {
      const card = byNumber.get(l.cardNumber)!;
      const k = key(card.id, l.kind, l.externalId);
      if (seen.has(k)) continue;
      seen.add(k);
      const old = before.get(k);
      if (old && old.state === l.state && old.title === l.title && old.url === l.url) continue;
      await db
        .insert(cardLinks)
        .values({ cardId: card.id, kind: l.kind, provider: "github", externalId: l.externalId, url: l.url, title: l.title, state: l.state, updatedAt: now })
        .onConflictDoUpdate({ target: [cardLinks.cardId, cardLinks.provider, cardLinks.kind, cardLinks.externalId], set: { url: l.url, title: l.title, state: l.state, updatedAt: now } });
      saved++;
      if (l.kind === "pull_request") prChanges.push({ cardId: card.id, prev: old?.state ?? null, next: l.state as PrState, title: l.title });
    }

    // Branches gone from a repository we just listed in full: marked as deleted (the card keeps the trail).
    const goneBranches = existing.filter(
      (l) => l.kind === "branch" && l.state !== "deleted" && freshBranches.has(l.externalId.split(":")[0]!) && !seen.has(key(l.cardId, l.kind, l.externalId)),
    );
    if (goneBranches.length) await db.update(cardLinks).set({ state: "deleted", updatedAt: now }).where(inArray(cardLinks.id, goneBranches.map((l) => l.id)));

    // Move cards (not on the first read).
    let moves = 0;
    if (meta.primed && board.githubAutoMove) {
      for (const ch of prChanges) moves += await moveForPr(db, board, columns, ch, integ.organizationId);
    }
    meta.primed = true;
    meta.lastMoves = moves;
    await save({ status: "healthy", lastError: null });
    return { repos: meta.repos.length, links: saved, deletedBranches: goneBranches.length, moves };
  } catch (err) {
    const known = err instanceof ConnectorError;
    await save({ status: known && (err.kind === "auth" || err.kind === "permission") ? "down" : integ.status, lastError: known ? err.message : "Falha ao ler o GitHub; tentando de novo." });
    if (!known) console.error(`[github] sync ${integ.id} failed: ${(err as Error).message}`);
    return { error: known ? err.message : "unexpected" };
  }
}

type Board = typeof boards.$inferSelect;
type Column = typeof boardColumns.$inferSelect;

/** One PR change → maybe one move, with the same rules as a person moving it (WIP limit, incident). */
async function moveForPr(db: Db, board: Board, columns: Column[], ch: { cardId: string; prev: string | null; next: PrState; title: string }, organizationId: string) {
  const [card] = await db.select().from(cards).where(eq(cards.id, ch.cardId));
  if (!card || card.archivedAt) return 0;
  const from = columns.find((c) => c.id === card.columnId);
  if (!from) return 0;
  const toId = autoMoveTarget(ch.prev, ch.next, from.kind as ColumnKind, columns.map((c) => ({ id: c.id, kind: c.kind as ColumnKind, position: c.position })));
  const to = columns.find((c) => c.id === toId);
  if (!to || to.id === from.id) return 0;
  const [{ n, max } = { n: 0, max: 0 }] = await db
    .select({ n: sql<number>`count(*)::int`, max: sql<number>`coalesce(max(${cards.position}), 0)::float` })
    .from(cards)
    .where(and(eq(cards.columnId, to.id), isNull(cards.archivedAt)));
  if (!canEnterColumn(to, n ?? 0)) return 0;
  await db.update(cards).set({ columnId: to.id, position: (max ?? 0) + 1024 }).where(eq(cards.id, card.id));
  const key = `${board.prefix}-${card.number}`;
  for (const e of effectsOfMove(card, from.kind as ColumnKind, to.kind as ColumnKind)) {
    await db
      .update(incidents)
      .set(e.type === "resolve_incident" ? { status: "resolved", resolvedAt: new Date() } : { status: "open", resolvedAt: null })
      .where(eq(incidents.id, e.incidentId));
    await db.insert(activityLog).values({
      organizationId,
      siteId: board.siteId,
      actorId: null,
      action: e.type === "resolve_incident" ? "incident.resolved" : "incident.reopened",
      targetType: "incident",
      targetId: e.incidentId,
      meta: { viaCard: key, by: "github" },
    });
  }
  await db.insert(activityLog).values({
    organizationId,
    siteId: board.siteId,
    actorId: null,
    action: to.kind === "done" ? "card.completed" : "card.moved",
    targetType: "card",
    targetId: card.id,
    meta: { from: from.name, to: to.name, by: "github", pr: `${ch.title.split(" ")[0]} ${PR_STATE_PT[ch.next]}` },
  });
  return 1;
}

