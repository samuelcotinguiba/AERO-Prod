/**
 * Claude diagnosis of an incident (Parte 6a):
 *  - POST /api/me/incidents/:id/diagnose     ask for one (claude.ask on the incident's site, own key, under the cap);
 *  - GET  /api/me/incidents/:id/diagnosis    the latest one (incidents.view), polled by the page while it runs.
 * Automatic ones (Parte 6b) are queued by the worker itself (apps/worker/src/ai.ts enqueueAutoDiagnoses).
 * The API only queues: the worker runs it with the requester's key (apps/worker/src/ai.ts).
 */
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { budgetState, usesApi } from "@aero/ai";
import { schema, type Db } from "@aero/db";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { incidentActions } from "./actions";
import { accessFor } from "./me";

const { aiDiagnoses, aiSettings, aiUsage, incidents, user } = schema;

type Row = typeof aiDiagnoses.$inferSelect;

/** What the page gets. Cost is personal (it is the requester's key): only they see it. */
export function diagnosisOut(row: Row, meId: string, requester: string | null) {
  return {
    id: row.id,
    status: row.status as "queued" | "running" | "done" | "failed",
    /** manual | auto (Parte 6b: queued by the worker) | mcp (made in Claude Code/Desktop on the subscription). */
    kind: row.kind as "manual" | "auto" | "mcp",
    result: row.status === "done" ? row.result : null,
    error: row.status === "failed" ? row.error : null,
    model: row.model,
    requestedBy: requester ?? "—",
    mine: row.requestedBy === meId,
    costUsd: row.requestedBy === meId ? row.costUsd : null,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
export type DiagnosisOut = ReturnType<typeof diagnosisOut>;

/** Why this person can't ask now (pt-BR), or null when they can. */
export function blockReason(p: { canAsk: boolean; mode?: string | null; hasKey: boolean; spentUsd: number; budgetUsd: number; live: boolean }): { status: number; code: string; message: string } | null {
  if (!p.canAsk) return { status: 403, code: "FORBIDDEN", message: "Você não pode pedir diagnóstico neste site." };
  if (!usesApi(p.mode))
    return { status: 409, code: "SUBSCRIPTION_ONLY", message: "Você escolheu usar o Claude só pela assinatura. Diagnostique pelo Claude Code ou mude em Conta → Claude." };
  if (!p.hasKey) return { status: 409, code: "NO_KEY", message: "Cadastre a sua chave do Claude em Conta → Claude." };
  if (budgetState(p.spentUsd, p.budgetUsd) === "over") return { status: 409, code: "OVER_BUDGET", message: "Você chegou ao seu teto mensal do Claude." };
  if (p.live) return { status: 409, code: "RUNNING", message: "Já há um diagnóstico deste incidente em andamento." };
  return null;
}

const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Latest diagnosis of an incident with the requester's name (one query). */
export async function latestDiagnosis(db: Db, incidentId: string) {
  const [row] = await db
    .select({ d: aiDiagnoses, name: user.name })
    .from(aiDiagnoses)
    .leftJoin(user, eq(user.id, aiDiagnoses.requestedBy))
    .where(eq(aiDiagnoses.incidentId, incidentId))
    .orderBy(desc(aiDiagnoses.createdAt))
    .limit(1);
  return row ?? null;
}

export function registerDiagnosisRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  async function load(userId: string, id: string) {
    if (!z.string().uuid().safeParse(id).success) return null;
    const [[inc], access] = await Promise.all([db.select({ id: incidents.id, siteId: incidents.siteId }).from(incidents).where(eq(incidents.id, id)), accessFor(db, userId)]);
    const a = inc?.siteId ? access.find((x) => x.siteId === inc.siteId && x.permissions.includes("incidents.view")) : null;
    return inc && a ? { inc, access: a } : null;
  }

  app.get<{ Params: { id: string } }>("/api/me/incidents/:id/diagnosis", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const found = await load(u.id, request.params.id);
    if (!found) return reply.status(404).send({ error: "NOT_FOUND" });
    // Actions come along: the page polls this while a diagnosis or an approved action is in progress.
    const [row, actions] = await Promise.all([latestDiagnosis(db, found.inc.id), incidentActions(db, found.inc.id)]);
    return { diagnosis: row ? diagnosisOut(row.d, u.id, row.name) : null, actions };
  });

  app.post<{ Params: { id: string } }>("/api/me/incidents/:id/diagnose", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const found = await load(u.id, request.params.id);
    if (!found) return reply.status(404).send({ error: "NOT_FOUND" });
    const { inc, access } = found;
    const [[settings], [month], [live]] = await Promise.all([
      db.select({ mode: aiSettings.mode, hasKey: sql<boolean>`${aiSettings.apiKey} is not null`, budget: aiSettings.monthlyBudgetUsd }).from(aiSettings).where(eq(aiSettings.userId, u.id)),
      db
        .select({ spent: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float` })
        .from(aiUsage)
        .where(and(eq(aiUsage.userId, u.id), gte(aiUsage.createdAt, monthStart()))),
      db
        .select({ id: aiDiagnoses.id })
        .from(aiDiagnoses)
        .where(and(eq(aiDiagnoses.incidentId, inc.id), sql`${aiDiagnoses.status} in ('queued', 'running')`)),
    ]);
    const blocked = blockReason({ canAsk: access.permissions.includes("claude.ask"), mode: settings?.mode, hasKey: !!settings?.hasKey, spentUsd: month?.spent ?? 0, budgetUsd: settings?.budget ?? 5, live: !!live });
    if (blocked) return reply.status(blocked.status).send({ error: blocked.code, message: blocked.message });
    // The unique partial index settles a double click between the check above and this insert.
    const [row] = await db
      .insert(aiDiagnoses)
      .values({ organizationId: access.organizationId, incidentId: inc.id, requestedBy: u.id, kind: "manual" })
      .onConflictDoNothing()
      .returning();
    if (!row) return reply.status(409).send({ error: "RUNNING", message: "Já há um diagnóstico deste incidente em andamento." });
    return reply.status(202).send({ diagnosis: diagnosisOut(row, u.id, u.name) });
  });
}
