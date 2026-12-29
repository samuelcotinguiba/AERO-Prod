/**
 * Uptime HTTP collection.
 *  - scheduleDueChecks: every tick, enqueue one "probe" job per endpoint whose interval has passed;
 *  - runCheck: probe one endpoint, write metrics, update its state, record state changes as events.
 * Rules (due, two-failures-to-down, wording) live in @aero/connectors and are unit-tested there.
 */
import { eq } from "drizzle-orm";
import type { Queue } from "bullmq";
import { schema, type Db } from "@aero/db";
import { describeChange, guardTarget, isDue, nextState, probe, type HealthStatus, type ProbeResult } from "@aero/connectors";
import { decryptSecret, loadMasterKeys, secretContext, type Envelope } from "@aero/crypto";

const { resources, metrics, events, integrations } = schema;

export const HTTP_KIND = "http.endpoint";

export interface EndpointMeta {
  url: string;
  intervalSec: number;
  expectStatus: number;
  timeoutMs: number;
  slowMs: number;
  /** Optional request headers (e.g. Authorization), encrypted with @aero/crypto. */
  headers?: Envelope | null;
  failStreak?: number;
  slowStreak?: number;
  fastStreak?: number;
  lastLatencyMs?: number;
  lastHttpStatus?: number | null;
  lastError?: string | null;
}

let masterKeys: Buffer[] | null = null;
/** [current, previous?]: encrypt with the first, open with either (see @aero/crypto rotation). */
const keys = () => (masterKeys ??= loadMasterKeys());

export async function scheduleDueChecks(db: Db, queue: Queue, now = new Date()) {
  const rows = await db.select({ id: resources.id, meta: resources.meta, lastCheckAt: resources.lastCheckAt }).from(resources).where(eq(resources.kind, HTTP_KIND));
  const due = rows.filter((r) => isDue(r.lastCheckAt, (r.meta as EndpointMeta).intervalSec, now));
  if (!due.length) return 0;
  await queue.addBulk(
    due.map((r) => ({
      name: "probe",
      data: { resourceId: r.id },
      // One job per endpoint per interval window: a slow tick never double-probes.
      opts: { jobId: `probe-${r.id}-${Math.floor(now.getTime() / ((r.meta as EndpointMeta).intervalSec * 1000))}`, removeOnComplete: 1000, removeOnFail: 1000 },
    })),
  );
  return due.length;
}

export async function runCheck(db: Db, resourceId: string) {
  const [r] = await db.select().from(resources).where(eq(resources.id, resourceId));
  if (!r || r.kind !== HTTP_KIND) return { skipped: true };
  const meta = r.meta as EndpointMeta;
  let headers: Record<string, string> | undefined;
  let sealedError: string | null = null;
  try {
    headers = meta.headers ? decryptSecret<Record<string, string>>(keys(), meta.headers, secretContext.uptimeHeaders(r.organizationId)) : undefined;
  } catch {
    sealedError = "cabeçalho guardado não abre com a MASTER_KEY atual (edite o endereço e salve o cabeçalho de novo)";
  }

  // Never probe without the saved Authorization header: it would test a different thing.
  const result: ProbeResult = sealedError
    ? { status: "down", latencyMs: 0, error: sealedError }
    : await probe(meta.url, { expectStatus: meta.expectStatus, timeoutMs: meta.timeoutMs, slowMs: meta.slowMs, headers, checkUrl: guardTarget });
  const now = new Date();
  const state = nextState({ status: r.status as HealthStatus, failStreak: meta.failStreak ?? 0, slowStreak: meta.slowStreak, fastStreak: meta.fastStreak }, result);

  await db
    .insert(metrics)
    .values([
      { ts: now, resourceId: r.id, name: "http.up", value: result.status === "down" ? 0 : 1 },
      { ts: now, resourceId: r.id, name: "http.latency_ms", value: result.latencyMs },
      ...(result.httpStatus ? [{ ts: now, resourceId: r.id, name: "http.status_code", value: result.httpStatus }] : []),
    ]);
  await db
    .update(resources)
    .set({
      status: state.status,
      lastCheckAt: now,
      lastSeenAt: result.status === "down" ? r.lastSeenAt : now,
      meta: { ...meta, failStreak: state.failStreak, slowStreak: state.slowStreak, fastStreak: state.fastStreak, lastLatencyMs: result.latencyMs, lastHttpStatus: result.httpStatus ?? null, lastError: result.error ?? null },
    })
    .where(eq(resources.id, r.id));

  if (state.changed && r.status !== "unknown") {
    // Phase 3 (alerts) turns these into incidents and push notifications.
    await db.insert(events).values({
      organizationId: r.organizationId,
      resourceId: r.id,
      type: "state_change",
      summary: describeChange(r.name, state.status, result),
      raw: { from: r.status, to: state.status, ...result },
      ts: now,
    });
  }
  await refreshIntegration(db, r.integrationId, now);
  return { status: state.status, latencyMs: result.latencyMs, changed: state.changed };
}

/** The integration mirrors its worst endpoint, so the provider card shows one honest status. */
async function refreshIntegration(db: Db, integrationId: string, now: Date) {
  const rows = await db.select({ status: resources.status }).from(resources).where(eq(resources.integrationId, integrationId));
  const rank: Record<string, number> = { down: 4, degraded: 3, unknown: 2, sleeping: 1, healthy: 0 };
  const worst = rows.reduce<HealthStatus>((w, x) => ((rank[x.status] ?? 0) > (rank[w] ?? 0) ? (x.status as HealthStatus) : w), "healthy");
  await db
    .update(integrations)
    .set({ status: rows.length ? worst : "unknown", lastSyncAt: now, lastError: null })
    .where(eq(integrations.id, integrationId));
}
