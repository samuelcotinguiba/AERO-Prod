/**
 * Claude settings, per person (each account uses its own Anthropic key — decisões 30/11):
 *  - GET    /api/me/ai        settings, whether a key is saved (hint only), the month's spend, data for estimates;
 *  - PUT    /api/me/ai        how Claude is used (mode), model, effort, docs search, automatic diagnosis, monthly cap;
 *  - PUT    /api/me/ai/key    save the key (shape check, encrypted with @aero/crypto, never returned);
 *  - DELETE /api/me/ai/key    forget the key.
 * Diagnosis itself is the next step (Parte 6); these settings are what it will read.
 */
import { and, desc, eq, gt, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { AI_MODES, AUTO_MODES, BUDGET_LIMITS, EFFORT_IDS, MAX_SEARCHES, MODEL_IDS, checkApiKey } from "@aero/ai";
import { encryptSecret, loadMasterKeys, secretContext } from "@aero/crypto";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { accessFor } from "./me";

const { aiSettings, aiUsage, aiDiagnoses, incidents, activityLog, mcpTokens } = schema;

export const settingsBody = z
  .object({
    mode: z.enum(AI_MODES),
    model: z.enum(MODEL_IDS),
    effort: z.enum(EFFORT_IDS),
    webSearch: z.boolean(),
    maxSearches: z.number().int().min(0).max(MAX_SEARCHES),
    autoDiagnose: z.enum(AUTO_MODES),
    monthlyBudgetUsd: z.number().min(BUDGET_LIMITS.min, `Teto entre US$ ${BUDGET_LIMITS.min} e ${BUDGET_LIMITS.max}.`).max(BUDGET_LIMITS.max, `Teto entre US$ ${BUDGET_LIMITS.min} e ${BUDGET_LIMITS.max}.`),
  })
  .partial()
  .strict();
const keyBody = z.object({ apiKey: z.string().max(400) }).strict();

let masterKeys: Buffer[] | null = null;
const keys = () => (masterKeys ??= loadMasterKeys());

const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

export function registerAiRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  app.get("/api/me/ai", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const access = await accessFor(db, u.id);
    const askSites = access.filter((a) => a.permissions.includes("claude.ask")).map((a) => a.siteId);
    const now = new Date();
    const [[row], [month], [critical], tokens, [viaSub]] = await Promise.all([
      db.select().from(aiSettings).where(eq(aiSettings.userId, u.id)),
      db
        .select({ spent: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float`, calls: sql<number>`count(*)::int` })
        .from(aiUsage)
        .where(and(eq(aiUsage.userId, u.id), gte(aiUsage.createdAt, monthStart()))),
      askSites.length
        ? db
            .select({ n: sql<number>`count(*)::int` })
            .from(incidents)
            .where(and(inArray(incidents.siteId, askSites), eq(incidents.severity, "critical"), gte(incidents.openedAt, new Date(Date.now() - 30 * 86_400_000))))
        : Promise.resolve([{ n: 0 }]),
      db
        .select({ lastUsedAt: mcpTokens.lastUsedAt, lastClient: mcpTokens.lastClient })
        .from(mcpTokens)
        .where(and(eq(mcpTokens.userId, u.id), isNull(mcpTokens.revokedAt), or(isNull(mcpTokens.expiresAt), gt(mcpTokens.expiresAt, now))))
        .orderBy(sql`${mcpTokens.lastUsedAt} desc nulls last`, desc(mcpTokens.createdAt)),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(aiDiagnoses)
        .where(and(eq(aiDiagnoses.requestedBy, u.id), eq(aiDiagnoses.kind, "mcp"), gte(aiDiagnoses.createdAt, monthStart(now)))),
    ]);
    return {
      /** Null until the person chooses (the screen then shows the choice first). */
      mode: (row?.mode ?? null) as (typeof AI_MODES)[number] | null,
      settings: {
        model: row?.model ?? "claude-opus-5-5",
        effort: row?.effort ?? "medium",
        webSearch: row?.webSearch ?? true,
        maxSearches: row?.maxSearches ?? 2,
        autoDiagnose: row?.autoDiagnose ?? "off",
        monthlyBudgetUsd: row?.monthlyBudgetUsd ?? 5,
      },
      // Never the key itself: only that it exists and its last 4 characters.
      key: { saved: !!row?.apiKey, hint: row?.apiKey ? row.keyHint : null, savedAt: row?.apiKey ? (row.keySavedAt?.toISOString() ?? null) : null },
      month: { spentUsd: month?.spent ?? 0, calls: month?.calls ?? 0 },
      criticalLast30d: critical?.n ?? 0,
      canAsk: askSites.length > 0,
      sites: access.filter((a) => a.permissions.includes("claude.ask")).length,
      // The subscription side: what Aero can see of it (never how much of the plan's limit is left).
      subscription: {
        tokens: tokens.length,
        lastUsedAt: tokens[0]?.lastUsedAt?.toISOString() ?? null,
        lastClient: tokens[0]?.lastUsedAt ? tokens[0].lastClient : null,
        diagnosesThisMonth: viaSub?.n ?? 0,
      },
    };
  });

  app.put("/api/me/ai", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = settingsBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message ?? "Dados inválidos." });
    if (!Object.keys(body.data).length) return reply.status(400).send({ error: "INVALID", message: "Nada para mudar." });
    await db
      .insert(aiSettings)
      .values({ userId: u.id, ...body.data, updatedAt: new Date() })
      .onConflictDoUpdate({ target: aiSettings.userId, set: { ...body.data, updatedAt: new Date() } });
    return { ok: true };
  });

  app.put("/api/me/ai/key", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = keyBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: "Cole a chave de API do Claude." });
    const k = checkApiKey(body.data.apiKey);
    if (!k.ok) return reply.status(400).send({ error: "INVALID_KEY", message: k.error });
    const sealed = encryptSecret(keys()[0]!, k.key, secretContext.aiKey(u.id));
    const now = new Date();
    await db
      .insert(aiSettings)
      .values({ userId: u.id, apiKey: sealed, keyHint: k.hint, keySavedAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: aiSettings.userId, set: { apiKey: sealed, keyHint: k.hint, keySavedAt: now, updatedAt: now } });
    await logForUser(db, u.id, "ai.key_saved");
    return { saved: true, hint: k.hint, savedAt: now.toISOString() };
  });

  app.delete("/api/me/ai/key", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    await db.update(aiSettings).set({ apiKey: null, keyHint: null, keySavedAt: null, updatedAt: new Date() }).where(eq(aiSettings.userId, u.id));
    await logForUser(db, u.id, "ai.key_removed");
    return reply.status(204).send();
  });
}

/** Key saved/removed go to the person's own organizations' history (never the key, never the hint). */
export async function logForUser(db: Db, userId: string, action: string) {
  const orgs = [...new Set((await accessFor(db, userId)).filter((a) => a.isOrgOwner).map((a) => a.organizationId))];
  if (orgs.length) await db.insert(activityLog).values(orgs.map((organizationId) => ({ organizationId, actorId: userId, action, targetType: "user", targetId: userId })));
}
