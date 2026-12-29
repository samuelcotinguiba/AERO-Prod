/**
 * Cloud collection (every provider in @aero/connectors/cloud):
 *  - scheduleDueSyncs: every tick, one "sync" job per integration whose interval has passed;
 *  - runSync: decrypt credentials, discover + collect in one pass, upsert resources, write the
 *    metric window, record state changes, and leave a clear message on the integration if it fails.
 */
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { bumpSyncStats, rollCostHistory, type CostMonth, type SyncStats } from "./history";
import type { Queue } from "bullmq";
import { schema, type Db } from "@aero/db";
import {
  CLOUD_PROVIDER_IDS,
  ConnectorError,
  cloudConnector,
  collectWindow,
  describeCloudChange,
  isCloudProvider,
  safeErrorText,
  type CloudConnector,
  type CloudProviderId,
  type CostSummary,
  type SyncUsage,
} from "@aero/connectors/cloud";
import { worstOf, type HealthStatus } from "@aero/connectors";
import { decryptSecret, loadMasterKeys, secretContext, type Envelope } from "@aero/crypto";

const { integrations, resources, metrics, events, siteResources } = schema;
/** Cost Explorer charges US$ 0,01 per call and updates a few times a day: twice a day is plenty. */
export const COST_REFRESH_MS = 12 * 3600_000;

let masterKeys: Buffer[] | null = null;
/** [current, previous?]: encrypt with the first, open with either (see @aero/crypto rotation). */
const keys = () => (masterKeys ??= loadMasterKeys());

export interface IntegrationMeta {
  account?: string;
  cost?: CostSummary | null;
  /** New resources found later are linked to the integration's site automatically. */
  autoLink?: boolean;
  warnings?: string[];
  /** The last sync failed as a whole (key refused, provider unreachable): the card shows lastError. */
  failing?: boolean;
  /** How the last metric read went (counts and times only), for db:status. */
  metricsNote?: string;
  metricsNoteAt?: string;
  /** Collections that worked/failed per month, for the general report (history.ts). */
  syncStats?: SyncStats;
  /** Last cost read of each finished month (AWS), for the general report. */
  costHistory?: CostMonth[];
  /** Last measured spend of paid/limited reads per sync (each field from the last sync that measured it), for the monthly estimate. */
  usage?: SyncUsage;
}

export async function scheduleDueSyncs(db: Db, queue: Queue, now = new Date()) {
  const due = await db
    .select({ id: integrations.id, last: integrations.lastSyncAt })
    .from(integrations)
    .where(
      and(
        inArray(integrations.provider, CLOUD_PROVIDER_IDS),
        // Manual (0): only after "Coletar agora", which clears lastSyncAt.
        or(isNull(integrations.lastSyncAt), and(gt(integrations.pollIntervalSec, 0), lt(integrations.lastSyncAt, sql`${now.toISOString()}::timestamptz - make_interval(secs => ${integrations.pollIntervalSec} - 2)`))),
      ),
    );
  if (!due.length) return 0;
  await queue.addBulk(
    due.map((i) => ({
      name: "sync",
      data: { integrationId: i.id },
      // One job per completed sync, even if ticks pile up; "Sincronizar agora" (lastSyncAt = null) gets a fresh one;
      // the minute in the id means a sync that crashed before saving is retried a minute later instead of stuck.
      opts: {
        jobId: `sync-${i.id}-${i.last ? i.last.getTime() : "now"}-${Math.floor(now.getTime() / 60_000)}`,
        removeOnComplete: 500,
        removeOnFail: 500,
      },
    })),
  );
  return due.length;
}

/**
 * Merges into integrations.meta in the database instead of writing the whole object back: a sync takes seconds, and
 * what someone changed on the screen meanwhile (actions allowed, "recursos novos entram neste site") must survive.
 */
const mergeMeta = (patch: IntegrationMeta) => sql`coalesce(${integrations.meta}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`;

/** `resolve` is swappable so the whole flow can run against recorded responses. */
export async function runSync(db: Db, integrationId: string, now = new Date(), resolve: (p: CloudProviderId) => CloudConnector<unknown> = cloudConnector) {
  const [integ] = await db.select().from(integrations).where(eq(integrations.id, integrationId));
  if (!integ || !isCloudProvider(integ.provider)) return { skipped: true };
  const connector = resolve(integ.provider);
  const meta = (integ.meta ?? {}) as IntegrationMeta;

  // A stored key that doesn't open (MASTER_KEY changed without rotation, or the row was tampered
  // with) must show on the card, not crash the job.
  let stored: unknown;
  try {
    stored = decryptSecret(keys(), integ.credentials as Envelope, secretContext.integration(integ.organizationId, integ.provider));
  } catch {
    const message = "A chave guardada não abre com a MASTER_KEY atual. Se a MASTER_KEY mudou, coloque a antiga em MASTER_KEY_PREVIOUS; senão, use Trocar chave.";
    await db
      .update(integrations)
      .set({ status: "down", lastError: message, lastSyncAt: now, meta: mergeMeta({ failing: true, syncStats: bumpSyncStats(meta.syncStats, now, false) }) })
      .where(eq(integrations.id, integ.id));
    return { error: message };
  }
  const parsed = connector.parseCredentials(stored);
  if (!parsed.ok) {
    await db
      .update(integrations)
      .set({ status: "down", lastError: parsed.error, lastSyncAt: now, meta: mergeMeta({ failing: true, syncStats: bumpSyncStats(meta.syncStats, now, false) }) })
      .where(eq(integrations.id, integ.id));
    return { error: parsed.error };
  }

  const window = collectWindow(integ.metricsCursor, now, connector);
  const lastCost = meta.cost?.fetchedAt ? new Date(meta.cost.fetchedAt).getTime() : 0;
  const wantCost = !!connector.readsCost && now.getTime() - lastCost >= COST_REFRESH_MS;

  let result;
  try {
    result = await connector.sync(parsed.value, { window, wantCost, now });
  } catch (err) {
    const message = err instanceof ConnectorError ? err.message : "Falha inesperada na coleta. Tentaremos de novo na próxima.";
    if (!(err instanceof ConnectorError)) console.error(`[sync] ${integ.provider} ${integ.id}: ${safeErrorText(err, parsed.value)}`);
    // Credentials refused = the card shows it as down with the reason; network blips keep the last status.
    const status = err instanceof ConnectorError && err.kind === "network" ? integ.status : "down";
    await db
      .update(integrations)
      .set({ status, lastError: message, lastSyncAt: now, meta: mergeMeta({ failing: true, syncStats: bumpSyncStats(meta.syncStats, now, false) }) })
      .where(eq(integrations.id, integ.id));
    return { error: message };
  }

  const existing = await db.select().from(resources).where(eq(resources.integrationId, integ.id));
  const byExternal = new Map(existing.map((r) => [r.externalId, r]));

  // Upsert what the provider reported.
  const saved = result.resources.length
    ? await db
        .insert(resources)
        .values(
          result.resources.map((r) => ({
            organizationId: integ.organizationId,
            integrationId: integ.id,
            externalId: r.externalId,
            kind: r.kind,
            name: r.name,
            region: r.region ?? null,
            status: r.status,
            meta: r.meta ?? null,
            lastSeenAt: now,
            lastCheckAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [resources.integrationId, resources.externalId],
          set: {
            kind: sql`excluded.kind`,
            name: sql`excluded.name`,
            region: sql`excluded.region`,
            status: sql`excluded.status`,
            meta: sql`excluded.meta`,
            lastSeenAt: sql`excluded.last_seen_at`,
            lastCheckAt: sql`excluded.last_check_at`,
          },
        })
        .returning({ id: resources.id, externalId: resources.externalId })
    : [];
  const idOf = new Map(saved.map((r) => [r.externalId, r.id]));

  // Gone from the provider (terminated, deleted): keep history, show as "unknown" with a note.
  // Not when a listing failed this time: absent may just mean "not read" (one 500 must not "delete" a VM).
  const seen = new Set(result.resources.map((r) => r.externalId));
  const unread = new Set(result.unreadKinds ?? []);
  const gone = result.incomplete ? [] : existing.filter((r) => !unread.has(r.kind) && !seen.has(r.externalId) && !(r.meta as { missingSince?: string } | null)?.missingSince);
  await Promise.all(
    gone.map((r) =>
      db
        .update(resources)
        .set({
          status: "unknown",
          meta: {
            ...((r.meta as object) ?? {}),
            missingSince: now.toISOString(),
          },
        })
        .where(eq(resources.id, r.id)),
    ),
  );

  // New resources follow the integration's site, when it was connected with "link everything".
  const fresh = saved.filter((r) => !byExternal.has(r.externalId));
  const writes: Promise<unknown>[] = [];
  if (fresh.length && integ.siteId && meta.autoLink !== false)
    writes.push(
      db
        .insert(siteResources)
        .values(fresh.map((r) => ({ siteId: integ.siteId!, resourceId: r.id })))
        .onConflictDoNothing(),
    );

  // Metric window: disjoint from the previous one, so samples are never written twice.
  const rows = result.metrics.flatMap((m) => {
    const resourceId = idOf.get(m.externalId);
    return resourceId ? [{ ts: m.ts, resourceId, name: m.name, value: m.value }] : [];
  });
  for (let i = 0; i < rows.length; i += 1000) writes.push(db.insert(metrics).values(rows.slice(i, i + 1000)));

  // State changes become events (phase 4 turns them into incidents and push).
  const changes = result.resources.filter((r) => {
    const before = byExternal.get(r.externalId);
    return before && before.status !== "unknown" && before.status !== r.status;
  });
  if (changes.length)
    writes.push(
      db.insert(events).values(
        changes.map((r) => ({
          organizationId: integ.organizationId,
          resourceId: idOf.get(r.externalId) ?? null,
          type: "state_change",
          summary: describeCloudChange(r.name, byExternal.get(r.externalId)!.status, r.status),
          raw: {
            from: byExternal.get(r.externalId)!.status,
            to: r.status,
            provider: integ.provider,
          },
          ts: now,
        })),
      ),
    );

  // Cursor moves only after the samples are written: a failed insert retries the same window.
  await Promise.all(writes);
  const nextMeta: IntegrationMeta = {
    failing: false,
    syncStats: bumpSyncStats(meta.syncStats, now, true),
    ...(result.cost ? { costHistory: rollCostHistory(meta.costHistory, meta.cost, result.cost) } : {}),
    account: result.account,
    warnings: result.warnings,
    ...(result.metricsNote ? { metricsNote: result.metricsNote, metricsNoteAt: now.toISOString() } : {}),
    ...(result.cost !== undefined ? { cost: result.cost ?? meta.cost ?? null } : {}),
    ...(result.usage ? { usage: { ...meta.usage, ...result.usage } } : {}),
  };
  await db
    .update(integrations)
    .set({
      status: worstOf(result.resources.map((r) => r.status)),
      lastError: result.warnings.length ? result.warnings.join(" · ") : null,
      lastSyncAt: now,
      metricsCursor: window?.end ?? integ.metricsCursor,
      meta: mergeMeta(nextMeta),
    })
    .where(eq(integrations.id, integ.id));
  return {
    resources: result.resources.length,
    metrics: rows.length,
    warnings: result.warnings.length,
    changes: changes.length,
  };
}
