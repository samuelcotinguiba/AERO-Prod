/**
 * Actions Claude proposed (Parte 6c), API side. The API never runs an action: approving only moves the row
 * from `proposed` to `approved`; the worker (apps/worker/src/actions.ts) runs approved rows with the
 * integration's write credential.
 *
 *  - GET  /api/me/incidents/:id/actions   what was proposed for an incident (incidents.view)
 *  - POST /api/me/actions/:id/approve     claude.approve on the incident's site; only while proposed and not expired
 *  - POST /api/me/actions/:id/reject      same permission
 */
import { and, desc, eq, gt, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ACTION_STATUS_PT, actionDef, isActionId, type ActionStatus } from "@aero/connectors/actions/catalog";
import { schema, type Db } from "@aero/db";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { accessFor } from "./me";

const { aiActions, integrations, resources, incidents, activityLog, user } = schema;

type Row = typeof aiActions.$inferSelect;

export function actionOut(row: Row, resourceName: string | null, decidedByName: string | null, now = new Date()) {
  const known = isActionId(row.actionId) ? actionDef(row.actionId) : null;
  const result = (row.result ?? {}) as { message?: string; error?: string };
  const status = row.status as ActionStatus;
  return {
    id: row.id,
    actionId: row.actionId,
    label: known?.label ?? row.actionId,
    effect: known?.effect ?? "",
    provider: known?.provider ?? null,
    resource: resourceName ?? "recurso removido",
    rationale: row.rationale,
    status,
    statusLabel: ACTION_STATUS_PT[status] ?? status,
    message: status === "succeeded" ? (result.message ?? null) : null,
    error: status === "failed" ? (result.error ?? null) : null,
    decidedBy: decidedByName,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    /** Still waiting for someone (and not past its deadline). */
    open: status === "proposed" && (!row.expiresAt || row.expiresAt > now),
  };
}
export type ActionOut = ReturnType<typeof actionOut>;

/** Actions of one incident, newest first, with the resource and decider names (one query). */
export async function incidentActions(db: Db, incidentId: string, now = new Date()) {
  const rows = await db
    .select({ a: aiActions, resource: resources.name, decider: user.name })
    .from(aiActions)
    .leftJoin(resources, eq(resources.id, aiActions.resourceId))
    .leftJoin(user, eq(user.id, aiActions.decidedBy))
    .where(eq(aiActions.incidentId, incidentId))
    .orderBy(desc(aiActions.createdAt))
    .limit(20);
  return rows.map((r) => actionOut(r.a, r.resource, r.decider, now));
}

/**
 * Why this decision can't happen now (pt-BR), or null. Checked before the atomic update, which settles
 * races (two people tapping at once: only one wins).
 */
export function decisionBlock(p: { canApprove: boolean; status: string; expiresAt: Date | null; now: Date; approving: boolean; hasCredential: boolean; allowed: boolean }) {
  if (!p.canApprove) return { status: 403, code: "FORBIDDEN", message: "Você não pode aprovar ações neste site." };
  if (p.status !== "proposed") return { status: 409, code: "DECIDED", message: "Esta sugestão já foi decidida." };
  if (p.expiresAt && p.expiresAt <= p.now) return { status: 409, code: "EXPIRED", message: "Esta sugestão expirou. Peça um novo diagnóstico se ainda fizer sentido." };
  if (p.approving && !p.hasCredential) return { status: 409, code: "NO_CREDENTIAL", message: "A chave de ações desta integração foi removida. Cadastre de novo em Integrações." };
  if (p.approving && !p.allowed) return { status: 409, code: "NOT_ALLOWED", message: "Esta ação foi desligada na integração." };
  return null;
}

export function registerActionRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  app.get<{ Params: { id: string } }>("/api/me/incidents/:id/actions", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.status(404).send({ error: "NOT_FOUND" });
    const [[inc], access] = await Promise.all([db.select({ id: incidents.id, siteId: incidents.siteId }).from(incidents).where(eq(incidents.id, request.params.id)), accessFor(db, u.id)]);
    const a = inc?.siteId ? access.find((x) => x.siteId === inc.siteId && x.permissions.includes("incidents.view")) : null;
    if (!inc || !a) return reply.status(404).send({ error: "NOT_FOUND" });
    return { actions: await incidentActions(db, inc.id), canApprove: a.permissions.includes("claude.approve") };
  });

  for (const decision of ["approve", "reject"] as const) {
    app.post<{ Params: { id: string } }>(`/api/me/actions/:id/${decision}`, async (request, reply) => {
      const u = await requireUser(request, reply);
      if (!u) return;
      if (!z.string().uuid().safeParse(request.params.id).success) return reply.status(404).send({ error: "NOT_FOUND" });
      const [[found], access] = await Promise.all([
        db
          .select({ a: aiActions, credential: sql<boolean>`${integrations.actionCredentials} is not null`, integMeta: integrations.meta, resource: resources.name })
          .from(aiActions)
          .innerJoin(integrations, eq(integrations.id, aiActions.integrationId))
          .leftJoin(resources, eq(resources.id, aiActions.resourceId))
          .where(eq(aiActions.id, request.params.id)),
        accessFor(db, u.id),
      ]);
      const site = found?.a.siteId ? access.find((x) => x.siteId === found.a.siteId && x.organizationId === found.a.organizationId) : null;
      // Not visible at all → 404 (don't confirm it exists).
      if (!found || !site?.permissions.includes("incidents.view")) return reply.status(404).send({ error: "NOT_FOUND" });
      const now = new Date();
      const approving = decision === "approve";
      const blocked = decisionBlock({
        canApprove: site.permissions.includes("claude.approve"),
        status: found.a.status,
        expiresAt: found.a.expiresAt,
        now,
        approving,
        hasCredential: found.credential,
        allowed: (((found.integMeta ?? {}) as { allowedActions?: string[] }).allowedActions ?? []).includes(found.a.actionId),
      });
      if (blocked) return reply.status(blocked.status).send({ error: blocked.code, message: blocked.message });

      const [row] = await db
        .update(aiActions)
        .set({ status: approving ? "approved" : "rejected", decidedBy: u.id, decidedAt: now, ...(approving ? {} : { finishedAt: now }) })
        .where(and(eq(aiActions.id, found.a.id), eq(aiActions.status, "proposed"), gt(aiActions.expiresAt, now)))
        .returning();
      if (!row) return reply.status(409).send({ error: "DECIDED", message: "Outra pessoa decidiu antes, ou a sugestão acabou de expirar." });
      const label = isActionId(row.actionId) ? actionDef(row.actionId).label : row.actionId;
      await db.insert(activityLog).values({
        organizationId: row.organizationId,
        siteId: row.siteId,
        actorId: u.id,
        action: approving ? "action.approved" : "action.rejected",
        targetType: "incident",
        targetId: row.incidentId,
        meta: { actionId: row.actionId, label, resource: found.resource ?? "recurso", aiActionId: row.id },
      });
      return { action: actionOut(row, found.resource, u.name, now) };
    });
  }
}
