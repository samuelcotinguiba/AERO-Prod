/**
 * Background worker. Phase 1: queue skeleton + scheduler.
 * `collect` runs uptime probes and cloud syncs (discover → collect → write metrics).
 * `calendar` writes incidents and card due dates into each connected person's Google Agenda.
 * `evaluate-alerts` opens/resolves incidents every 30 s; `send-push` sends Web Push and e-mail digests.
 * `ai` runs queued Claude diagnoses every 5 s (Parte 6a) and queues automatic ones for critical incidents
 * every 30 s (Parte 6b); `ai-execute-action` comes with Parte 6c.
 */
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { createDb, pruneMetrics, rollupMetrics } from "@aero/db";
import { createPushSender, normalizeSubject, vapidFromEnv } from "@aero/notify/push";
import { enqueueAutoDiagnoses, purgeDocSnippets, runQueuedDiagnoses } from "./ai";
import { evaluateAlerts } from "./alerts";
import { notifyIncident, runDigest } from "./notifications";
import { runApprovedActions } from "./actions";
import { warnExpiringTokens } from "./mcp-tokens";
import { purgeArchivedCards } from "./board";
import { runCalendarSync, scheduleCalendarSyncs } from "./calendar";
import { runGithubSync, scheduleGithubSyncs } from "./github";
import { runSync, scheduleDueSyncs } from "./cloud";
import { runCheck, scheduleDueChecks } from "./uptime";

// In native ESM, BullMQ needs a ready-made client; workers require maxRetriesPerRequest: null.
const connection = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
  maxRetriesPerRequest: null,
  // Redis down: retry every 0.5 s → 10 s, forever, without flooding the log.
  retryStrategy: (times) => Math.min(times * 500, 10_000),
});

/** One line per minute while Redis is unreachable (it used to print a full stack per retry: 130 MB of log). */
let lastRedisWarning = 0;
export function warnRedis(err: Error & { code?: string }) {
  const now = Date.now();
  if (now - lastRedisWarning < 60_000) return;
  lastRedisWarning = now;
  console.error(`[redis] sem conexão (${err.code ?? err.message}); tentando de novo a cada 10 s…`);
}
/** Drizzle wraps Postgres errors ("Failed query: …"); the real reason lives in err.cause. */
function errText(err: Error): string {
  const cause = (err as Error & { cause?: { message?: string; code?: string } }).cause;
  const first = err.message.split("\n")[0] ?? "";
  return cause?.message ? `${first.slice(0, 120)} → ${cause.code ? `[${cause.code}] ` : ""}${cause.message}` : err.message;
}
connection.on("error", warnRedis);
connection.on("ready", () => {
  if (lastRedisWarning) console.log("[redis] conectado de novo");
  lastRedisWarning = 0;
});

/**
 * Finished jobs kept per queue (BullMQ keeps all of them by default). The ticks alone make ~30 thousand jobs a day,
 * and Redis never evicts: without this it fills up and collection and alerts stop.
 */
const KEEP = { removeOnComplete: { count: 1000 }, removeOnFail: { count: 1000 } };

export const QUEUES = {
  collect: "collect",
  alerts: "evaluate-alerts",
  push: "send-push",
  ai: "ai",
} as const;

const db = createDb();
const collectQueue = new Queue(QUEUES.collect, { connection });
const pushQueue = new Queue(QUEUES.push, { connection });
const alertsQueue = new Queue(QUEUES.alerts, { connection });
const aiQueue = new Queue(QUEUES.ai, { connection });
collectQueue.on("error", warnRedis);
aiQueue.on("error", warnRedis);
pushQueue.on("error", warnRedis);
alertsQueue.on("error", warnRedis);

// Without VAPID keys in .env, pushes are only printed (see docs/notificacoes.md to create them).
const vapid = vapidFromEnv();
const sendPush = createPushSender(vapid);
console.log(vapid ? "[push] chaves VAPID carregadas: push real ligado" : "[push] sem chaves VAPID: notificações só no log (npm run push:keys)");
if (vapid && !normalizeSubject(process.env.VAPID_SUBJECT)) console.log("[push] VAPID_SUBJECT vazio: preencha com mailto:seu-email no .env (a Apple — Safari e iPhone — recusa contato inválido)");

// E-mail digests, in Brazil time: daily 08:00, weekly Monday 08:00.
await pushQueue.upsertJobScheduler("digest-daily", { pattern: "0 8 * * *", tz: "America/Sao_Paulo" }, { name: "digest", data: { frequency: "daily" } });
await pushQueue.upsertJobScheduler("digest-weekly", { pattern: "0 8 * * 1", tz: "America/Sao_Paulo" }, { name: "digest", data: { frequency: "weekly" } });

// "incident" jobs are enqueued by the alert engine with { incidentId, kind }; retried if the push service hiccups.
const notifier = new Worker(
  QUEUES.push,
  async (job) => {
    if (job.name === "digest") return runDigest(db, job.data.frequency);
    if (job.name === "incident") return notifyIncident(db, job.data.incidentId, job.data.kind ?? "opened", sendPush);
  },
  { connection, ...KEEP, concurrency: 5 },
);
notifier.on("error", warnRedis);
notifier.on("failed", (job, err) => console.error(`[notify] job ${job?.id} failed:`, errText(err)));

// A tick every 15 s finds what is due (uptime: 30 s / 1 min / 5 min; clouds: 5–10 min) and fans out one job each.
await collectQueue.upsertJobScheduler("collect-tick", { every: 15_000 }, { name: "tick", data: {} });

// Google Agenda: every 30 s, find who is due (2 min since the last sync, or a setting just changed).
await collectQueue.upsertJobScheduler("calendar-tick", { every: 30_000 }, { name: "calendar-tick", data: {} });

// Metric upkeep: hourly rollups every 5 min (last 3 h), and pruning past retention (raw 7 d, hourly 90 d).
await collectQueue.upsertJobScheduler("metrics-rollup", { every: 5 * 60_000 }, { name: "rollup", data: {} });
// Archived cards: deleted for good 30 days after archiving.
await collectQueue.upsertJobScheduler("cards-purge", { every: 60 * 60_000 }, { name: "cards-purge", data: {} });
await collectQueue.upsertJobScheduler("metrics-prune", { every: 60 * 60_000 }, { name: "prune", data: {} });
// On start, rebuild rollups from everything still kept raw (covers downtime and the first run).
await collectQueue.add("rollup", { backfill: true }, { jobId: `rollup-backfill-${Date.now()}`, removeOnComplete: true });

const worker = new Worker(
  QUEUES.collect,
  async (job) => {
    if (job.name === "tick") {
      const [checks, syncs, github] = await Promise.all([scheduleDueChecks(db, collectQueue), scheduleDueSyncs(db, collectQueue), scheduleGithubSyncs(db, collectQueue)]);
      return { checks, syncs, github };
    }
    if (job.name === "calendar-tick") return { calendars: await scheduleCalendarSyncs(db, collectQueue) };
    if (job.name === "calendar") return runCalendarSync(db, job.data.userId);
    if (job.name === "sync") return runSync(db, job.data.integrationId);
    if (job.name === "github") return runGithubSync(db, job.data.integrationId);
    if (job.name === "probe") return runCheck(db, job.data.resourceId);
    if (job.name === "rollup") return { buckets: await rollupMetrics(db, new Date(), job.data.backfill === true) };
    if (job.name === "prune") {
      const [metrics, docs, tokens] = await Promise.all([pruneMetrics(db), purgeDocSnippets(db), warnExpiringTokens(db, sendPush)]);
      return { metrics, docSnippets: docs, mcpTokensWarned: tokens };
    }
    if (job.name === "cards-purge") return purgeArchivedCards(db);
  },
  // Limit concurrency so targets and provider APIs aren't hammered.
  { connection, ...KEEP, concurrency: 10 },
);

worker.on("error", warnRedis);

// Alerts: one evaluation at a time (concurrency 1), every 30 s.
await alertsQueue.upsertJobScheduler("alerts-tick", { every: 30_000 }, { name: "evaluate", data: {} });
const alerter = new Worker(
  QUEUES.alerts,
  async () =>
    evaluateAlerts(db, (incidentId, kind) =>
      pushQueue.add("incident", { incidentId, kind }, { jobId: `push-${incidentId}-${kind}`, attempts: 3, backoff: { type: "exponential", delay: 5_000 }, removeOnComplete: 1000, removeOnFail: 1000 }),
    ),
  { connection, ...KEEP, concurrency: 1 },
);
alerter.on("error", warnRedis);

// Claude diagnoses: the API leaves a `queued` row; every 5 s one runner claims and runs it (concurrency 1).
// Automatic diagnosis (Parte 6b): every 30 s, critical incidents of people who turned it on go to the same queue.
await aiQueue.upsertJobScheduler("ai-tick", { every: 5_000 }, { name: "diagnose", data: {} });
await aiQueue.upsertJobScheduler("ai-auto", { every: 30_000 }, { name: "auto", data: {} });
// Same 5 s tick: diagnoses, then actions a person approved (Parte 6c; only `approved` rows ever run).
const aiWorker = new Worker(
  QUEUES.ai,
  async (job) => (job.name === "auto" ? enqueueAutoDiagnoses(db) : { diagnoses: await runQueuedDiagnoses(db, 2, sendPush), actions: await runApprovedActions(db, 3, {}, sendPush) }),
  { connection, ...KEEP, concurrency: 1 },
);
aiWorker.on("error", warnRedis);
aiWorker.on("failed", (job, err) => console.error(`[ai] job ${job?.id} failed:`, errText(err)));
alerter.on("failed", (job, err) => console.error(`[alerts] job ${job?.id} failed:`, errText(err)));
worker.on("failed", (job, err) => console.error(`[collect] job ${job?.id} failed:`, errText(err)));
console.log("worker up, listening on", Object.values(QUEUES).join(", "));

const shutdown = async () => {
  await worker.close();
  await notifier.close();
  await alerter.close();
  await aiWorker.close();
  await aiQueue.close();
  await alertsQueue.close();
  await collectQueue.close();
  await pushQueue.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
