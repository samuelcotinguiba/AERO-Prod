/**
 * Actions with human approval (Parte 6c), worker side:
 *
 *   diagnosis → `actionOptions` lists what fits the incident's site (write credential saved + action switched on)
 *   → Claude calls propose_action → `saveProposals` writes ai_actions `proposed` (2 h to answer) + push "Claude sugere"
 *   → a person with claude.approve taps Aprovar (API: proposed → approved)
 *   → `runApprovedActions` claims it (SKIP LOCKED), re-checks everything, decrypts the WRITE credential and runs it
 *   → succeeded / failed + history line; the integration is re-read soon so the new state shows up.
 *
 * Nothing here runs an action that a person did not approve: only `approved` rows are ever claimed.
 */
import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { ActionError, actionDef, executeAction, isActionId, ACTION_STALE_MS, PROPOSAL_TTL_MS, type ActionCreds, type ActionDeps } from "@aero/connectors/actions";
import { safeErrorText } from "@aero/connectors/cloud";
import { decryptSecret, loadMasterKeys, secretContext, type Envelope } from "@aero/crypto";
import { schema, type Db } from "@aero/db";
import type { OptionRow, Proposal } from "@aero/mcp";
import type { PushSender } from "@aero/notify/push";
import { notifyActionProposed } from "./notifications";

const { aiActions, integrations, resources, incidents, activityLog } = schema;

let masterKeys: Buffer[] | null = null;
const keys = () => (masterKeys ??= loadMasterKeys());

/** Proposals of one diagnosis → ai_actions + history + one push. Returns how many were saved. */
export async function saveProposals(
  db: Db,
  p: { organizationId: string; incident: { id: string; siteId: string; severity: string }; diagnosisId: string; proposedBy: string; proposals: readonly Proposal[]; options: readonly OptionRow[]; now?: Date; send?: PushSender },
) {
  const now = p.now ?? new Date();
  const values = p.proposals.flatMap((x) => {
    const opt = p.options.find((o) => o.actionId === x.actionId && o.resourceId === x.resourceId);
    return opt
      ? [
          {
            organizationId: p.organizationId,
            integrationId: opt.integrationId,
            actionId: x.actionId,
            params: {},
            rationale: x.rationale,
            incidentId: p.incident.id,
            diagnosisId: p.diagnosisId,
            resourceId: x.resourceId,
            siteId: p.incident.siteId,
            proposedBy: p.proposedBy,
            expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS),
            // Pushed right below; proposals made through MCP have it null and are pushed by the tick.
            notifiedAt: now,
          },
        ]
      : [];
  });
  if (!values.length) return 0;
  // The live unique index drops a proposal identical to one still pending (a second diagnosis of the same incident).
  const saved = await db.insert(aiActions).values(values).onConflictDoNothing().returning({ id: aiActions.id, actionId: aiActions.actionId, resourceId: aiActions.resourceId });
  if (!saved.length) return 0;
  const named = saved.map((s) => ({ ...s, label: actionDef(s.actionId as never).label, resourceName: p.options.find((o) => o.resourceId === s.resourceId)?.resourceName ?? "recurso" }));
  await Promise.all([
    db.insert(activityLog).values(
      named.map((s) => ({
        organizationId: p.organizationId,
        siteId: p.incident.siteId,
        action: "action.proposed",
        targetType: "incident",
        targetId: p.incident.id,
        meta: { actionId: s.actionId, label: s.label, resource: s.resourceName, aiActionId: s.id },
      })),
    ),
    notifyActionProposed(db, p.incident, named, p.send).catch((e) => console.error(`[actions] push "Claude sugere" falhou: ${(e as Error).message}`)),
  ]);
  return saved.length;
}

/**
 * Housekeeping, every tick: proposals nobody answered in time, or whose incident was resolved meanwhile,
 * expire; an action a dead worker left `running` is failed (it may or may not have reached the provider).
 */
export async function expireActions(db: Db, now = new Date()) {
  const [expired, stale] = await Promise.all([
    db
      .update(aiActions)
      .set({ status: "expired", finishedAt: now })
      .where(
        and(
          eq(aiActions.status, "proposed"),
          sql`(${aiActions.expiresAt} < ${now.toISOString()}::timestamptz or exists (select 1 from ${incidents} where ${incidents.id} = ${aiActions.incidentId} and ${incidents.status} = 'resolved'))`,
        ),
      )
      .returning({ id: aiActions.id, organizationId: aiActions.organizationId, siteId: aiActions.siteId, incidentId: aiActions.incidentId, actionId: aiActions.actionId, resourceId: aiActions.resourceId }),
    db
      .update(aiActions)
      .set({ status: "failed", finishedAt: now, result: { error: "A execução foi interrompida. Confira no painel do provedor se a ação chegou a acontecer." } })
      .where(and(eq(aiActions.status, "running"), lt(aiActions.startedAt, new Date(now.getTime() - ACTION_STALE_MS))))
      .returning({ id: aiActions.id }),
  ]);
  if (expired.length) {
    const names = await resourceNames(
      db,
      expired.map((e) => e.resourceId),
    );
    await db.insert(activityLog).values(
      expired.map((e) => ({
        organizationId: e.organizationId,
        siteId: e.siteId,
        action: "action.expired",
        targetType: "incident",
        targetId: e.incidentId,
        meta: { actionId: e.actionId, label: isActionId(e.actionId) ? actionDef(e.actionId).label : e.actionId, resource: names.get(e.resourceId ?? "") ?? "recurso", aiActionId: e.id },
      })),
    );
  }
  return { expired: expired.length, stale: stale.length };
}

async function resourceNames(db: Db, ids: readonly (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = list.length ? await db.select({ id: resources.id, name: resources.name }).from(resources).where(inArray(resources.id, list)) : [];
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Claims the oldest approved action (or none). Only `approved` rows: a proposal never runs by itself. */
export async function claimApproved(db: Db, now = new Date()) {
  const [row] = await db
    .update(aiActions)
    .set({ status: "running", startedAt: now })
    .where(sql`${aiActions.id} = (select id from ${aiActions} where status = 'approved' order by decided_at limit 1 for update skip locked)`)
    .returning();
  return row ?? null;
}

type ActionRow = typeof aiActions.$inferSelect;

/** Runs one claimed action to the end; never throws (the row always ends succeeded or failed). */
export async function runAction(db: Db, row: ActionRow, deps: ActionDeps = {}, now = new Date()) {
  const label = isActionId(row.actionId) ? actionDef(row.actionId).label : row.actionId;
  let resourceName = "recurso";
  const finish = async (status: "succeeded" | "failed", result: { message?: string; ref?: string; error?: string }) => {
    await Promise.all([
      db.update(aiActions).set({ status, result, finishedAt: new Date() }).where(eq(aiActions.id, row.id)),
      db.insert(activityLog).values({
        organizationId: row.organizationId,
        siteId: row.siteId,
        actorId: row.decidedBy,
        action: status === "succeeded" ? "action.succeeded" : "action.failed",
        targetType: "incident",
        targetId: row.incidentId,
        meta: { actionId: row.actionId, label, resource: resourceName, aiActionId: row.id, ...(result.error ? { error: result.error } : {}) },
      }),
      // The new state (restarting, starting…) shows up on the next sync instead of in up to 24 h.
      status === "succeeded" ? db.update(integrations).set({ lastSyncAt: null }).where(eq(integrations.id, row.integrationId)) : null,
    ]);
    console.log(`[actions] ${row.actionId} (${row.id}): ${status}`);
    return { id: row.id, status };
  };
  try {
    if (!isActionId(row.actionId)) return finish("failed", { error: "Ação desconhecida." });
    const [[integ], [res]] = await Promise.all([
      db.select().from(integrations).where(eq(integrations.id, row.integrationId)),
      row.resourceId ? db.select().from(resources).where(eq(resources.id, row.resourceId)) : Promise.resolve([]),
    ]);
    if (res) resourceName = res.name;
    const def = actionDef(row.actionId);
    if (!integ || integ.organizationId !== row.organizationId || integ.provider !== def.provider) return finish("failed", { error: "A integração desta ação não existe mais." });
    if (!res || res.integrationId !== integ.id) return finish("failed", { error: "O recurso não existe mais." });
    if (!integ.actionCredentials) return finish("failed", { error: "A chave de ações desta integração foi removida antes de a ação rodar." });
    if (!(((integ.meta ?? {}) as { allowedActions?: string[] }).allowedActions ?? []).includes(row.actionId)) return finish("failed", { error: "Esta ação foi desligada na integração antes de rodar." });

    const creds = decryptSecret<ActionCreds>(keys(), integ.actionCredentials as Envelope, secretContext.integrationAction(integ.organizationId, integ.provider));
    try {
      const out = await executeAction(row.actionId, creds, { externalId: res.externalId, name: res.name, kind: res.kind, region: res.region }, row.id, deps);
      return finish("succeeded", { message: out.message, ...(out.ref ? { ref: out.ref } : {}) });
    } catch (err) {
      if (err instanceof ActionError) return finish("failed", { error: err.message });
      console.error(`[actions] ${row.actionId} (${row.id}) erro inesperado: ${safeErrorText(err, creds)}`);
      return finish("failed", { error: "Erro inesperado ao falar com o provedor. Confira no painel do provedor se a ação aconteceu." });
    }
  } catch (err) {
    console.error(`[actions] ${row.id} falhou antes de chamar o provedor: ${(err as Error).message}`);
    return finish("failed", { error: "Erro interno antes de chamar o provedor. Nada foi feito." });
  }
}

/**
 * Proposals made through aero-mcp (Claude Code / Desktop, Parte 6d) are saved by the API, which has no push:
 * here they get their "Claude sugere" push, one per incident. Marked first, so a crash never pushes twice.
 */
export async function notifyPendingProposals(db: Db, send?: PushSender) {
  const marked = await db
    .update(aiActions)
    .set({ notifiedAt: new Date() })
    .where(and(eq(aiActions.status, "proposed"), sql`${aiActions.notifiedAt} is null`))
    .returning({ incidentId: aiActions.incidentId, actionId: aiActions.actionId, resourceId: aiActions.resourceId, siteId: aiActions.siteId });
  if (!marked.length) return 0;
  const names = await resourceNames(
    db,
    marked.map((m) => m.resourceId),
  );
  const byIncident = new Map<string, typeof marked>();
  for (const m of marked) if (m.incidentId && m.siteId) byIncident.set(m.incidentId, [...(byIncident.get(m.incidentId) ?? []), m]);
  const incs = byIncident.size ? await db.select({ id: incidents.id, siteId: incidents.siteId, severity: incidents.severity }).from(incidents).where(inArray(incidents.id, [...byIncident.keys()])) : [];
  await Promise.all(
    incs
      .filter((i) => i.siteId)
      .map((i) =>
        notifyActionProposed(
          db,
          { id: i.id, siteId: i.siteId!, severity: i.severity },
          byIncident.get(i.id)!.map((m) => ({ label: isActionId(m.actionId) ? actionDef(m.actionId).label : m.actionId, resourceName: names.get(m.resourceId ?? "") ?? "recurso" })),
          send,
        ).catch((e) => console.error(`[actions] push "Claude sugere" falhou: ${(e as Error).message}`)),
      ),
  );
  return marked.length;
}

/** Tick: housekeeping, pushes for MCP proposals, then run up to `max` approved actions (one at a time). */
export async function runApprovedActions(db: Db, max = 3, deps: ActionDeps = {}, send?: PushSender) {
  await expireActions(db);
  await notifyPendingProposals(db, send);
  const done = [];
  for (let i = 0; i < max; i++) {
    const row = await claimApproved(db);
    if (!row) break;
    done.push(await runAction(db, row, deps));
  }
  return done;
}
