/**
 * Claude diagnoses (Parte 6a). The API only inserts a `queued` row in ai_diagnoses; here, every few seconds,
 * one is claimed atomically (FOR UPDATE SKIP LOCKED: two workers never take the same one) and run:
 *
 *   requester's permissions re-checked now → their own key decrypted → monthly cap checked
 *   → Claude loop with aero-mcp tools scoped to their sites → answer validated, sources verified
 *   → result saved, incidents.ai_summary updated, cost recorded in ai_usage, history line written.
 *
 * Parte 6b: `enqueueAutoDiagnoses` queues critical incidents for the people who turned "automático" on
 * (or reuses a recent answer to the same problem), and the excerpts Claude cited go to the docs cache.
 *
 * Nothing here can change infrastructure: the tools are read-only, and propose_action (Parte 6c) only
 * records a proposal that a person must approve (apps/worker/src/actions.ts runs approved ones).
 */
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, gte, inArray, isNotNull, lt, ne, sql } from "drizzle-orm";
import { budgetState, estimateDiagnosis, type Effort } from "@aero/ai";
import { AUTO_GRACE_MS, AUTO_LOOKBACK_MS, AUTO_REUSE_MS, pickPayer, type AutoCandidate } from "@aero/ai/auto";
import { diagnose, explainApiError, summaryLine, type CitedSnippet, type DiagnoseInput } from "@aero/ai/diagnosis";
import { decryptSecret, loadMasterKeys, secretContext, type Envelope } from "@aero/crypto";
import { schema, type Db } from "@aero/db";
import { PROPOSE_ACTION_TOOL, TOOL_DEFINITIONS, actionsBrief, checkProposal, drizzleStore, providerOfUrl, runTool, type Proposal, type Scope } from "@aero/mcp";
import type { PushSender } from "@aero/notify/push";
import { actionOptions, saveProposals } from "./actions";
import { effectivePermissions, type Permission, type Role } from "@aero/permissions";

const { aiDiagnoses, aiSettings, aiUsage, incidents, sites, siteMembers, member, activityLog, docSnippets } = schema;

/** Cached doc excerpts live this long (docs/claude-integration.md §3). */
export const DOC_TTL_MS = 7 * 86_400_000;

let masterKeys: Buffer[] | null = null;
const keys = () => (masterKeys ??= loadMasterKeys());

/** A diagnosis stuck in `running` this long (worker died mid-call) is failed so the person can retry. */
export const STALE_MS = 10 * 60_000;

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Sites of this organization where the person has claude.ask, and which of them also allow metrics and costs. */
export async function scopeFor(db: Db, userId: string, organizationId: string, now = new Date()): Promise<Scope> {
  const [[owner], orgSites, memberships] = await Promise.all([
    db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, userId), eq(member.organizationId, organizationId), eq(member.role, "owner"))),
    db.select({ id: sites.id }).from(sites).where(eq(sites.organizationId, organizationId)),
    db
      .select({ siteId: siteMembers.siteId, role: siteMembers.role, grants: siteMembers.grants, revokes: siteMembers.revokes })
      .from(siteMembers)
      .innerJoin(sites, eq(sites.id, siteMembers.siteId))
      .where(and(eq(siteMembers.userId, userId), eq(sites.organizationId, organizationId))),
  ]);
  const perms = new Map<string, Set<Permission>>();
  if (owner) for (const s of orgSites) perms.set(s.id, new Set<Permission>(["claude.ask", "metrics.view", "costs.view"]));
  else for (const m of memberships) perms.set(m.siteId, effectivePermissions({ role: m.role as Role, grants: m.grants as Permission[], revokes: m.revokes as Permission[] }));
  const siteIds = [...perms].filter(([, p]) => p.has("claude.ask")).map(([id]) => id);
  return {
    organizationId,
    siteIds,
    metricSiteIds: siteIds.filter((id) => perms.get(id)!.has("metrics.view")),
    costSiteIds: siteIds.filter((id) => perms.get(id)!.has("costs.view")),
    now,
  };
}

/** Claims the oldest queued diagnosis (or none). Also fails the ones a dead worker left running. */
export async function claimNext(db: Db) {
  await db
    .update(aiDiagnoses)
    .set({ status: "failed", error: "O diagnóstico foi interrompido. Tente de novo.", finishedAt: new Date() })
    .where(and(eq(aiDiagnoses.status, "running"), sql`${aiDiagnoses.startedAt} < now() - make_interval(secs => ${STALE_MS / 1000})`));
  const [row] = await db
    .update(aiDiagnoses)
    .set({ status: "running", startedAt: new Date() })
    .where(sql`${aiDiagnoses.id} = (select id from ${aiDiagnoses} where status = 'queued' order by created_at limit 1 for update skip locked)`)
    .returning();
  return row ?? null;
}

type Row = typeof aiDiagnoses.$inferSelect;
export type ClientFactory = (apiKey: string) => DiagnoseInput["client"];
const defaultClient: ClientFactory = (apiKey) => new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000 });

/** Runs one claimed diagnosis to the end; never throws (the row always ends done or failed). */
export async function runDiagnosis(db: Db, row: Row, makeClient: ClientFactory = defaultClient, send?: PushSender) {
  const finish = (set: Partial<Row>) => db.update(aiDiagnoses).set({ ...set, finishedAt: new Date() }).where(eq(aiDiagnoses.id, row.id));
  const failWith = async (error: string) => (await finish({ status: "failed", error }), { id: row.id, status: "failed", error });
  try {
    if (!row.requestedBy) return failWith("Quem pediu este diagnóstico não existe mais.");
    const now = new Date();
    const [[inc], [settings], [month], scope] = await Promise.all([
      db.select({ id: incidents.id, siteId: incidents.siteId, title: incidents.title, status: incidents.status, severity: incidents.severity }).from(incidents).where(eq(incidents.id, row.incidentId)),
      db.select().from(aiSettings).where(eq(aiSettings.userId, row.requestedBy)),
      db
        .select({ spent: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float` })
        .from(aiUsage)
        .where(and(eq(aiUsage.userId, row.requestedBy), gte(aiUsage.createdAt, monthStart(now)))),
      scopeFor(db, row.requestedBy, row.organizationId, now),
    ]);
    if (!inc?.siteId || !scope.siteIds.includes(inc.siteId)) return failWith("Você não pode mais pedir diagnóstico neste site.");
    if (!settings?.apiKey) return failWith("Cadastre a sua chave do Claude em Conta → Claude.");
    if (row.kind === "auto") {
      // Checked again at run time: nothing is spent on a blip that already cleared, or after "automático" was turned off.
      if (inc.status === "resolved") return failWith("O incidente foi resolvido antes do diagnóstico automático começar. Nada foi gasto.");
      if (settings.autoDiagnose !== "critical") return failWith("O diagnóstico automático foi desligado antes de começar. Nada foi gasto.");
    }
    const budget = settings.monthlyBudgetUsd;
    const spent = month?.spent ?? 0;
    if (budgetState(spent, budget) === "over") return failWith("Você chegou ao seu teto mensal do Claude. Aumente o teto em Conta → Claude ou espere o próximo mês.");

    const apiKey = decryptSecret<string>(keys(), settings.apiKey as Envelope, secretContext.aiKey(row.requestedBy));
    const store = drizzleStore(db);
    // Parte 6c: what Claude may propose here (empty = the tool isn't even offered).
    const options = await actionOptions(db, inc.siteId);
    const proposals: Proposal[] = [];
    let result: Awaited<ReturnType<typeof diagnose>>;
    try {
      result = await diagnose({
        client: makeClient(apiKey),
        model: settings.model,
        effort: settings.effort as Effort,
        webSearch: settings.webSearch,
        maxSearches: settings.maxSearches,
        incidentId: inc.id,
        context: actionsBrief(options),
        tools: options.length ? [...TOOL_DEFINITIONS, PROPOSE_ACTION_TOOL] : TOOL_DEFINITIONS,
        runTool: async (name, input) => {
          if (name !== PROPOSE_ACTION_TOOL.name) return runTool(store, scope, { name, input });
          const c = checkProposal(options, input, proposals);
          if (c.ok) proposals.push(c.proposal);
          return { content: c.content, isError: !c.ok };
        },
        budgetLeftUsd: budget - spent,
      });
    } catch (e) {
      console.error(`[ai] diagnóstico ${row.id} falhou na API:`, (e as { status?: number }).status ?? (e as Error).message);
      return failWith(explainApiError(e));
    }

    // Spend is recorded whether it succeeded or not: tokens were used either way.
    await Promise.all([
      result.costUsd > 0 || result.usage.inputTokens > 0
        ? db.insert(aiUsage).values({
            userId: row.requestedBy,
            incidentId: inc.id,
            kind: row.kind === "auto" ? "auto_diagnosis" : "diagnosis",
            model: result.model,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            cacheReadTokens: result.usage.cacheReadTokens,
            cacheWriteTokens: result.usage.cacheWriteTokens,
            webSearches: result.usage.webSearches,
            costUsd: result.costUsd,
          })
        : null,
      finish({
        status: result.status,
        result: result.diagnosis ?? null,
        error: result.error ?? null,
        model: result.model,
        turns: result.turns,
        costUsd: result.costUsd,
      }),
      result.diagnosis ? db.update(incidents).set({ aiSummary: summaryLine(result.diagnosis) }).where(eq(incidents.id, inc.id)) : null,
      saveSnippets(db, result.snippets, now).catch((e) => console.error(`[ai] cache de documentação falhou: ${(e as Error).message}`)),
      // Proposals count only when the diagnosis itself finished: a half-done reasoning proposes nothing.
      result.status === "done" && proposals.length
        ? saveProposals(db, { organizationId: row.organizationId, incident: { id: inc.id, siteId: inc.siteId, severity: inc.severity }, diagnosisId: row.id, proposedBy: row.requestedBy, proposals, options, now, send }).catch((e) =>
            console.error(`[ai] propostas de ação não foram salvas: ${(e as Error).message}`),
          )
        : null,
      db.insert(activityLog).values({
        organizationId: row.organizationId,
        siteId: inc.siteId,
        actorId: row.requestedBy,
        action: result.status === "done" ? "incident.diagnosed" : "incident.diagnosis_failed",
        targetType: "incident",
        targetId: inc.id,
        meta: { title: inc.title, model: result.model, costUsd: result.costUsd },
      }),
    ]);
    console.log(`[ai] diagnóstico ${row.id}: ${result.status} · ${result.turns} rodada(s) · US$ ${result.costUsd.toFixed(4)} · cache ${result.usage.cacheReadTokens} tokens lidos`);
    return { id: row.id, status: result.status, costUsd: result.costUsd };
  } catch (e) {
    console.error(`[ai] diagnóstico ${row.id} falhou:`, (e as Error).message);
    return failWith("Erro interno ao montar o diagnóstico. Tente de novo.");
  }
}

/**
 * Excerpts Claude cited from official docs → doc_snippets (7 days). The same excerpt of the same page is
 * stored once; finding it again only renews its date.
 */
export async function saveSnippets(db: Db, snippets: readonly CitedSnippet[], now = new Date()) {
  const rows = snippets
    .map((s) => ({ s, provider: providerOfUrl(s.url) }))
    .filter((x): x is { s: CitedSnippet; provider: string } => !!x.provider)
    .map(({ s, provider }) => ({
      provider,
      url: s.url,
      title: s.title,
      snippet: s.text,
      snippetHash: createHash("md5").update(s.text).digest("hex"),
      query: s.query,
      fetchedAt: now,
      expiresAt: new Date(now.getTime() + DOC_TTL_MS),
    }));
  if (!rows.length) return 0;
  await db
    .insert(docSnippets)
    .values(rows)
    .onConflictDoUpdate({ target: [docSnippets.url, docSnippets.snippetHash], set: { fetchedAt: now, expiresAt: new Date(now.getTime() + DOC_TTL_MS), query: sql`excluded.query` } });
  return rows.length;
}

/** Expired docs cache rows are deleted (runs with the hourly metrics pruning). */
export async function purgeDocSnippets(db: Db, now = new Date()) {
  const gone = await db.delete(docSnippets).where(lt(docSnippets.expiresAt, now)).returning({ id: docSnippets.id });
  return gone.length;
}

/**
 * Automatic diagnosis (Parte 6b), every 30 s. For each critical incident open past the grace period and
 * never diagnosed: reuse a recent answer to the same problem, or queue one paid by someone who turned
 * "automático" on (see @aero/ai/auto). Returns what it did, for the job log.
 */
export async function enqueueAutoDiagnoses(db: Db, now = new Date()) {
  const done = { queued: 0, reused: 0, noPayer: 0 };
  // Nobody with "automático" on: nothing to look at (the common case costs one small query).
  const auto = await db
    .select({ userId: aiSettings.userId, model: aiSettings.model, effort: aiSettings.effort, webSearch: aiSettings.webSearch, maxSearches: aiSettings.maxSearches, budget: aiSettings.monthlyBudgetUsd })
    .from(aiSettings)
    .where(and(eq(aiSettings.autoDiagnose, "critical"), isNotNull(aiSettings.apiKey)));
  if (!auto.length) return done;

  const due = await db
    .select({ id: incidents.id, organizationId: incidents.organizationId, siteId: incidents.siteId, fingerprint: incidents.fingerprint, title: incidents.title })
    .from(incidents)
    .where(
      and(
        eq(incidents.severity, "critical"),
        ne(incidents.status, "resolved"),
        isNotNull(incidents.siteId),
        lt(incidents.openedAt, new Date(now.getTime() - AUTO_GRACE_MS)),
        gte(incidents.openedAt, new Date(now.getTime() - AUTO_LOOKBACK_MS)),
        sql`not exists (select 1 from ${aiDiagnoses} where ${aiDiagnoses.incidentId} = ${incidents.id})`,
      ),
    )
    .orderBy(incidents.openedAt)
    .limit(10);
  if (!due.length) return done;

  const userIds = auto.map((a) => a.userId);
  const [spentRows, owners] = await Promise.all([
    db
      .select({ userId: aiUsage.userId, spent: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float` })
      .from(aiUsage)
      .where(and(inArray(aiUsage.userId, userIds), gte(aiUsage.createdAt, monthStart(now))))
      .groupBy(aiUsage.userId),
    db.select({ userId: member.userId, organizationId: member.organizationId }).from(member).where(and(inArray(member.userId, userIds), eq(member.role, "owner"))),
  ]);
  const spent = new Map(spentRows.map((r) => [r.userId, r.spent]));
  const scopes = new Map<string, Promise<Scope>>();
  const scopeOf = (userId: string, orgId: string) => {
    const k = `${userId}|${orgId}`;
    if (!scopes.has(k)) scopes.set(k, scopeFor(db, userId, orgId, now));
    return scopes.get(k)!;
  };

  for (const inc of due) {
    const siteId = inc.siteId!;
    const [prev] = await db
      .select({ d: aiDiagnoses, summary: incidents.aiSummary })
      .from(aiDiagnoses)
      .innerJoin(incidents, eq(incidents.id, aiDiagnoses.incidentId))
      .where(and(eq(incidents.fingerprint, inc.fingerprint), eq(incidents.siteId, siteId), eq(aiDiagnoses.status, "done"), gte(aiDiagnoses.finishedAt, new Date(now.getTime() - AUTO_REUSE_MS))))
      .orderBy(desc(aiDiagnoses.finishedAt))
      .limit(1);
    if (prev?.d.result) {
      // Same problem, answered a few hours ago: show that answer again instead of paying for a new one.
      const [row] = await db
        .insert(aiDiagnoses)
        .values({
          organizationId: inc.organizationId,
          incidentId: inc.id,
          requestedBy: prev.d.requestedBy,
          kind: "auto",
          status: "done",
          result: { ...(prev.d.result as object), reusedFrom: { incidentId: prev.d.incidentId, at: prev.d.finishedAt!.toISOString() } },
          model: prev.d.model,
          costUsd: 0,
          startedAt: now,
          finishedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: aiDiagnoses.id });
      if (row) {
        done.reused++;
        await Promise.all([
          prev.summary ? db.update(incidents).set({ aiSummary: prev.summary }).where(eq(incidents.id, inc.id)) : null,
          db.insert(activityLog).values({
            organizationId: inc.organizationId,
            siteId,
            action: "incident.diagnosis_reused",
            targetType: "incident",
            targetId: inc.id,
            meta: { title: inc.title, from: prev.d.incidentId },
          }),
        ]);
      }
      continue;
    }

    const candidates: AutoCandidate[] = [];
    for (const a of auto) {
      const scope = await scopeOf(a.userId, inc.organizationId);
      if (!scope.siteIds.includes(siteId)) continue;
      candidates.push({
        userId: a.userId,
        isOrgOwner: owners.some((o) => o.userId === a.userId && o.organizationId === inc.organizationId),
        spentUsd: spent.get(a.userId) ?? 0,
        budgetUsd: a.budget,
        estimateUsd: estimateDiagnosis({ model: a.model, effort: a.effort as Effort, webSearch: a.webSearch, maxSearches: a.maxSearches }),
      });
    }
    const payer = pickPayer(candidates);
    if (!payer) {
      done.noPayer++;
      continue;
    }
    // The unique partial index keeps it to one even if a person clicked "Diagnosticar" at the same moment.
    const [row] = await db
      .insert(aiDiagnoses)
      .values({ organizationId: inc.organizationId, incidentId: inc.id, requestedBy: payer, kind: "auto" })
      .onConflictDoNothing()
      .returning({ id: aiDiagnoses.id });
    if (row) done.queued++;
  }
  return done;
}

/** Tick: claim and run up to `max` diagnoses (sequentially: each one is a few calls to Claude). */
export async function runQueuedDiagnoses(db: Db, max = 2, send?: PushSender) {
  const done = [];
  for (let i = 0; i < max; i++) {
    const row = await claimNext(db);
    if (!row) break;
    done.push(await runDiagnosis(db, row, defaultClient, send));
  }
  return done;
}
