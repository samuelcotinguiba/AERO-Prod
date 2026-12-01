/**
 * Alerts & push:
 *  - this device's push subscription (subscribe / unsubscribe / test);
 *  - the site's alert rules (see: incidents.view · change: integrations.manage).
 * The incidents themselves live in routes/incidents.ts.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { DEFAULT_RULES, applyRulePatch, type Rule } from "@aero/notify/alerts";
import { createPushSender, isAllowedPushEndpoint, pushHint, pushService, vapidFromEnv } from "@aero/notify/push";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { accessFor } from "./me";

const { pushSubscriptions, alertRules } = schema;

const MAX_DEVICES = 10;
const subscribeBody = z.object({
  endpoint: z.string().max(1000).refine(isAllowedPushEndpoint, "endpoint"),
  keys: z.object({
    p256dh: z
      .string()
      .regex(/^[A-Za-z0-9_-]+=*$/)
      .max(200),
    auth: z
      .string()
      .regex(/^[A-Za-z0-9_-]+=*$/)
      .max(100),
  }),
});
const rulePatch = z
  .object({
    enabled: z.boolean().optional(),
    severity: z.enum(["info", "warning", "critical"]).optional(),
    value: z.number().finite().min(0).max(1e9).optional(),
    forSec: z.number().int().min(0).max(86_400).optional(),
  })
  .strict();

/** The shape the screen needs: what is watched, the limit and the wait, in plain fields. */
function ruleView(r: typeof alertRules.$inferSelect) {
  const c = r.config as { metric?: string; op?: string; value?: number; forSec?: number; maxSilenceSec?: number; status?: string };
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    type: r.type,
    severity: r.severity,
    enabled: r.enabled,
    metric: c.metric ?? null,
    op: c.op ?? null,
    value: c.value ?? null,
    status: c.status ?? null,
    forSec: c.forSec ?? c.maxSilenceSec ?? 0,
  };
}

export function registerAlertRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);
  const vapid = vapidFromEnv();
  const send = createPushSender(vapid);
  const lastTest = new Map<string, number>();

  /* ───────────── push on this device ───────────── */
  app.get("/api/me/push", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, u.id));
    // The public key is public by design (the browser needs it to subscribe); the private one never leaves .env.
    return { publicKey: vapid?.publicKey ?? null, devices: n };
  });

  app.post("/api/me/push", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = subscribeBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: "Inscrição de push inválida." });
    const userAgent = String(request.headers["user-agent"] ?? "").slice(0, 200);
    // Same browser signed in as someone else now: the device follows whoever signed in last.
    await db
      .insert(pushSubscriptions)
      .values({ userId: u.id, endpoint: body.data.endpoint, keys: body.data.keys, userAgent })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: u.id, keys: body.data.keys, userAgent, createdAt: new Date() } });
    // At most MAX_DEVICES per person: the oldest go.
    const mine = await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, u.id)).orderBy(desc(pushSubscriptions.createdAt));
    if (mine.length > MAX_DEVICES)
      await db.delete(pushSubscriptions).where(
        inArray(
          pushSubscriptions.id,
          mine.slice(MAX_DEVICES).map((m) => m.id),
        ),
      );
    return reply.status(201).send({ ok: true });
  });

  app.delete("/api/me/push", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = z.object({ endpoint: z.string().max(1000) }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    // Only your own subscription can be removed.
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, u.id), eq(pushSubscriptions.endpoint, body.data.endpoint)));
    return { ok: true };
  });

  app.post("/api/me/push/test", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const now = Date.now();
    if (now - (lastTest.get(u.id) ?? 0) < 10_000) return reply.status(429).send({ error: "TOO_FAST", message: "Espere alguns segundos para testar de novo." });
    lastTest.set(u.id, now);
    const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, u.id));
    if (!subs.length) return reply.status(409).send({ error: "NO_DEVICE", message: "Ative as notificações neste aparelho primeiro." });
    const payload = { title: "Aero · teste", body: "Assim chega um alerta no seu aparelho.", url: "/conta/notificacoes", tag: "aero-test", severity: "warning" as const };
    const results = await Promise.allSettled(subs.map((s) => send(s, payload)));
    const gone = subs.filter((_, i) => results[i]!.status === "fulfilled" && (results[i] as PromiseFulfilledResult<{ gone: boolean }>).value.gone).map((s) => s.id);
    if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
    const failures = results.flatMap((r, i) => (r.status === "rejected" ? [{ host: new URL(subs[i]!.endpoint).hostname, reason: (r.reason as Error).message }] : []));
    for (const f of failures) request.log.warn(`[push] ${f.reason}`);
    const sent = results.filter((r) => r.status === "fulfilled" && !r.value.gone).length;
    return { configured: !!vapid, sent, failed: failures.map((f) => ({ service: pushService(f.host), hint: pushHint(f.reason), detail: f.reason })), devices: subs.length - gone.length };
  });

  /* ───────────── alert rules per site ───────────── */
  async function siteAccess(userId: string, siteId: string) {
    return (await accessFor(db, userId)).find((a) => a.siteId === siteId) ?? null;
  }

  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/alert-rules", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const access = await siteAccess(u.id, request.params.siteId);
    if (!access?.permissions.includes("incidents.view")) return reply.status(404).send({ error: "NOT_FOUND" });
    // Defaults exist even before the worker's first round.
    await db
      .insert(alertRules)
      .values(
        DEFAULT_RULES.map((d) => ({ organizationId: access.organizationId, siteId: access.siteId, key: d.key, name: d.name, type: d.type, config: d.config, scope: d.scope, severity: d.severity })),
      )
      .onConflictDoNothing();
    const rows = await db.select().from(alertRules).where(eq(alertRules.siteId, access.siteId));
    const order = new Map(DEFAULT_RULES.map((d, i) => [d.key, i]));
    return {
      canEdit: access.permissions.includes("integrations.manage"),
      rules: rows.sort((a, b) => (order.get(a.key ?? "") ?? 99) - (order.get(b.key ?? "") ?? 99)).map(ruleView),
    };
  });

  app.patch<{ Params: { siteId: string; ruleId: string } }>("/api/sites/:siteId/alert-rules/:ruleId", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = rulePatch.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    const [access, [rule]] = await Promise.all([
      siteAccess(u.id, request.params.siteId),
      db
        .select()
        .from(alertRules)
        .where(and(eq(alertRules.id, request.params.ruleId), eq(alertRules.siteId, request.params.siteId))),
    ]);
    if (!access?.permissions.includes("integrations.manage") || !rule) return reply.status(404).send({ error: "NOT_FOUND" });
    const next = applyRulePatch(rule as unknown as Rule, body.data);
    const [saved] = await db.update(alertRules).set(next).where(eq(alertRules.id, rule.id)).returning();
    await db.insert(schema.activityLog).values({
      organizationId: access.organizationId,
      siteId: access.siteId,
      actorId: u.id,
      action: "alert_rule.updated",
      targetType: "alert_rule",
      targetId: rule.id,
      meta: { name: rule.name, ...body.data },
    });
    return ruleView(saved!);
  });
}
