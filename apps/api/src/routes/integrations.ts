/**
 * Cloud integrations (AWS, Cloudflare, Supabase), read-only.
 *
 * An integration belongs to the organization and remembers the site it was connected from.
 * Who manages it: integrations.manage on that site, or the organization owner (any site).
 * Who sees it on a site: anyone with site.view, limited to the resources linked to that site.
 * Credentials go in encrypted (@aero/crypto) and never come back out.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { ConnectorError, POLL_INTERVALS, cloudConnector, isCloudProvider, safeErrorText, type CloudProviderId, type CostSummary, type SyncResult, type SyncUsage } from "@aero/connectors/cloud";
import { worstOf, type HealthStatus } from "@aero/connectors";
import { ActionError, actionsOfProvider, hasActions, isActionId, parseActionCredentials, verifyActionCredentials, type ActionProvider } from "@aero/connectors/actions";
import { encryptSecret, loadMasterKeys, secretContext } from "@aero/crypto";
import type { Permission } from "@aero/permissions";
import type { Auth } from "../auth";
import { kindLabel, providerCard, resourceDetail, resourceHourly, resourceStats, sparkline, SPARK_FALLBACK, SPARK_METRIC } from "../cloud-view";
import { forget, memo } from "../memo";
import { sessionHelpers } from "../session";
import { accessFor, type SiteAccess } from "./me";

const { integrations, resources, siteResources, activityLog } = schema;
const CLOUD: CloudProviderId[] = ["aws", "cloudflare", "supabase", "render", "oracle"];
export const MAX_INTEGRATIONS_PER_ORG = 20;

let masterKeys: Buffer[] | null = null;
/** [current, previous?]: encrypt with the first, open with either (see @aero/crypto rotation). */
const keys = () => (masterKeys ??= loadMasterKeys());

type Integration = typeof integrations.$inferSelect;
type ResourceRow = typeof resources.$inferSelect;
interface Meta {
  account?: string;
  cost?: CostSummary | null;
  autoLink?: boolean;
  warnings?: string[];
  failing?: boolean;
  usage?: SyncUsage;
  /** Parte 6c: actions Claude may propose for this integration (needs action_credentials too). */
  allowedActions?: string[];
  /** Label of the write credential ("Render · Samuel"), never the secret. */
  actionAccount?: string;
}

const providerBody = z.object({ provider: z.enum(["aws", "cloudflare", "supabase", "render", "oracle"]), credentials: z.record(z.string(), z.unknown()) });
const connectBody = providerBody.extend({
  name: z.string().trim().max(60, "Nome muito longo (até 60 caracteres).").optional(),
  /** "all" = link everything now and anything found later; a list = only these (by provider id). */
  link: z.union([z.literal("all"), z.array(z.string().max(2048)).max(500)]),
});
const patchBody = z.object({
  name: z.string().trim().min(1, "Dê um nome.").max(60, "Nome muito longo (até 60 caracteres).").optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  autoLink: z.boolean().optional(),
  pollIntervalSec: z
    .number()
    .int()
    .refine((v) => (POLL_INTERVALS as readonly number[]).includes(v), "Escolha manual, 1, 5, 10 ou 30 min, ou 1, 3, 6, 12 ou 24 h.")
    .optional(),
});
const linksBody = z.object({ resourceIds: z.array(z.string().uuid()).max(1000) });
/** Parte 6c: write credential (optional when only switching actions) + which actions are on. */
const actionsBody = z.object({ credentials: z.record(z.string(), z.unknown()).optional(), allowed: z.array(z.string().max(60)).max(20) });

/** May this person change this integration (keys, links, removal) from this site? */
export function canManageIntegration(access: Pick<SiteAccess, "siteId" | "organizationId" | "isOrgOwner" | "permissions">, integ: Pick<Integration, "organizationId" | "siteId">): boolean {
  if (integ.organizationId !== access.organizationId) return false;
  if (!access.permissions.includes("integrations.manage")) return false;
  return access.isOrgOwner || integ.siteId === access.siteId;
}

/** Parse + one discovery pass: proves the key works before anything is saved. */
async function probeProvider(provider: CloudProviderId, credentials: unknown): Promise<{ ok: true; creds: unknown; result: SyncResult } | { ok: false; message: string }> {
  const c = cloudConnector(provider);
  const parsed = c.parseCredentials(credentials);
  if (!parsed.ok) return { ok: false, message: parsed.error };
  try {
    return { ok: true, creds: parsed.value, result: await c.sync(parsed.value, { window: null, discovery: true }) };
  } catch (err) {
    if (err instanceof ConnectorError) return { ok: false, message: err.message };
    console.error(`[integrations] ${provider} probe failed: ${safeErrorText(err, credentials)}`);
    return { ok: false, message: "Não foi possível falar com o provedor agora. Tente de novo em instantes." };
  }
}

export function registerIntegrationRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  async function guard(request: FastifyRequest<{ Params: { siteId: string } }>, reply: FastifyReply, perm: Permission) {
    const u = await requireUser(request, reply);
    if (!u) return null;
    const access = (await accessFor(db, u.id)).find((a) => a.siteId === request.params.siteId);
    if (!access?.permissions.includes(perm)) {
      reply.status(access ? 403 : 404).send({ error: access ? "FORBIDDEN" : "NOT_FOUND" });
      return null;
    }
    return { user: u, access };
  }
  type Guarded = NonNullable<Awaited<ReturnType<typeof guard>>>;

  const log = (g: Guarded, action: string, targetId: string, meta?: unknown) =>
    db.insert(activityLog).values({ organizationId: g.access.organizationId, siteId: g.access.siteId, actorId: g.user.id, action, targetType: "integration", targetId, meta });

  /** The integration, if this person may manage it from this site; replies 404/403 otherwise. */
  async function manageable(g: Guarded, id: string, reply: FastifyReply) {
    if (!z.string().uuid().safeParse(id).success) return void reply.status(404).send({ error: "NOT_FOUND" });
    const [integ] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.id, id), eq(integrations.organizationId, g.access.organizationId)));
    if (!integ || !isCloudProvider(integ.provider)) return void reply.status(404).send({ error: "NOT_FOUND" });
    if (!canManageIntegration(g.access, integ))
      return void reply.status(403).send({ error: "FORBIDDEN", message: "Esta integração foi conectada em outro site. Só o dono da conta pode mexer nela daqui." });
    return integ;
  }

  /** Integrations + resources as this person sees them on this site. */
  async function siteView(access: SiteAccess) {
    const canManage = access.permissions.includes("integrations.manage");
    const withNumbers = access.permissions.includes("metrics.view");
    const [orgIntegrations, links] = await Promise.all([
      db
        .select()
        .from(integrations)
        .where(and(eq(integrations.organizationId, access.organizationId), inArray(integrations.provider, CLOUD))),
      db.select({ resourceId: siteResources.resourceId }).from(siteResources).where(eq(siteResources.siteId, access.siteId)),
    ]);
    const linked = new Set(links.map((l) => l.resourceId));
    const ids = orgIntegrations.map((i) => i.id);
    const rows = ids.length ? await db.select().from(resources).where(inArray(resources.integrationId, ids)) : [];

    const visible = orgIntegrations
      .map((integ) => {
        const own = rows.filter((r) => r.integrationId === integ.id);
        const manage = canManageIntegration(access, integ);
        // Managers see every resource to pick from; everyone else only what is linked here.
        const shown = manage ? own : own.filter((r) => linked.has(r.id));
        return { integ, manage, shown };
      })
      .filter((x) => x.manage || x.shown.length);
    const stats = withNumbers
      ? await resourceStats(
          db,
          visible.flatMap((x) => x.shown.map((r) => r.id)),
        )
      : new Map();

    return {
      canManage,
      canViewCosts: access.permissions.includes("costs.view"),
      integrations: visible
        .sort((a, b) => a.integ.createdAt.getTime() - b.integ.createdAt.getTime())
        .map(({ integ, manage, shown }) => {
          const meta = (integ.meta ?? {}) as Meta;
          return {
            id: integ.id,
            provider: integ.provider,
            name: integ.name,
            status: integ.status,
            account: meta.account ?? null,
            lastSyncAt: integ.lastSyncAt,
            lastError: integ.lastError,
            failing: !!meta.failing,
            pollIntervalSec: integ.pollIntervalSec,
            // What the paid/limited reads of one sync cost, for the estimate under the interval (managers only).
            usage: manage ? (meta.usage ?? null) : null,
            autoLink: meta.autoLink !== false,
            manageable: manage,
            connectedHere: integ.siteId === access.siteId,
            // Parte 6c, managers only: whether a write credential is saved and which actions are on.
            actions:
              manage && hasActions(integ.provider)
                ? { configured: !!integ.actionCredentials, account: integ.actionCredentials ? (meta.actionAccount ?? null) : null, allowed: integ.actionCredentials ? (meta.allowedActions ?? []) : [] }
                : null,
            cost: access.permissions.includes("costs.view") ? (meta.cost ?? null) : null,
            resources: shown
              .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, "pt-BR"))
              .map((r) => ({
                id: r.id,
                kind: r.kind,
                kindLabel: kindLabel(r.kind),
                name: r.name,
                region: r.region,
                status: r.status,
                linked: linked.has(r.id),
                missing: !!(r.meta as { missingSince?: string } | null)?.missingSince,
                detail: resourceDetail(r, stats.get(r.id), withNumbers),
              })),
          };
        }),
    };
  }

  /* ───────────── per site ───────────── */

  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/integrations", async (request, reply) => {
    const g = await guard(request, reply, "site.view");
    if (!g) return;
    return siteView(g.access);
  });

  /** "Testar conexão": checks the key and lists what it can see. Nothing is saved. */
  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/integrations/test", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const body = providerBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: "Escolha o provedor e preencha a chave." });
    const p = await probeProvider(body.data.provider, body.data.credentials);
    if (!p.ok) return reply.status(400).send({ error: "PROVIDER", message: p.message });
    return {
      account: p.result.account,
      warnings: p.result.warnings,
      resources: p.result.resources.map((r) => ({ externalId: r.externalId, kind: r.kind, kindLabel: kindLabel(r.kind), name: r.name, region: r.region ?? null, status: r.status })),
    };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/integrations", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const body = connectBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message ?? "Dados inválidos." });
    const { provider, credentials, link } = body.data;

    const [count, p] = await Promise.all([db.$count(integrations, eq(integrations.organizationId, g.access.organizationId)), probeProvider(provider, credentials)]);
    if (count >= MAX_INTEGRATIONS_PER_ORG) return reply.status(409).send({ error: "LIMIT", message: `Até ${MAX_INTEGRATIONS_PER_ORG} integrações por conta.` });
    if (!p.ok) return reply.status(400).send({ error: "PROVIDER", message: p.message });

    const c = cloudConnector(provider);
    const r = p.result;
    const [integ] = await db
      .insert(integrations)
      .values({
        organizationId: g.access.organizationId,
        siteId: g.access.siteId,
        provider,
        name: body.data.name || `${c.displayName} · ${r.account}`,
        credentials: encryptSecret(keys()[0]!, p.creds, secretContext.integration(g.access.organizationId, provider)),
        pollIntervalSec: c.pollIntervalSec,
        status: worstOf(r.resources.map((x) => x.status)),
        lastError: r.warnings.length ? r.warnings.join(" · ") : null,
        // lastSyncAt stays empty: the worker's next tick (≤ 15 s) collects the first metrics.
        meta: { account: r.account, autoLink: link === "all", warnings: r.warnings, ...(r.usage ? { usage: r.usage } : {}) } satisfies Meta,
      })
      .returning();
    const saved = r.resources.length
      ? await db
          .insert(resources)
          .values(
            r.resources.map((x) => ({
              organizationId: g.access.organizationId,
              integrationId: integ!.id,
              externalId: x.externalId,
              kind: x.kind,
              name: x.name,
              region: x.region ?? null,
              status: x.status,
              meta: x.meta ?? null,
            })),
          )
          .returning({ id: resources.id, externalId: resources.externalId })
      : [];
    const pick = link === "all" ? saved : saved.filter((s) => link.includes(s.externalId));
    await Promise.all([
      pick.length ? db.insert(siteResources).values(pick.map((s) => ({ siteId: g.access.siteId, resourceId: s.id }))) : null,
      log(g, "integration.connected", integ!.id, { provider, account: r.account, resources: saved.length, linked: pick.length }),
    ]);
    return reply.status(201).send({ id: integ!.id, resources: saved.length, linked: pick.length });
  });

  app.patch<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/integrations/:id", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, request.params.id, reply);
    if (!integ) return;
    const body = patchBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message ?? "Dados inválidos." });
    const meta = (integ.meta ?? {}) as Meta;
    const set: Partial<typeof integrations.$inferInsert> = {};
    if (body.data.name) set.name = body.data.name;
    if (body.data.autoLink !== undefined) set.meta = { ...meta, autoLink: body.data.autoLink };
    if (body.data.pollIntervalSec !== undefined) set.pollIntervalSec = body.data.pollIntervalSec;
    if (body.data.credentials) {
      // A new key must work before it replaces the old one.
      const p = await probeProvider(integ.provider as CloudProviderId, body.data.credentials);
      if (!p.ok) return reply.status(400).send({ error: "PROVIDER", message: p.message });
      Object.assign(set, {
        credentials: encryptSecret(keys()[0]!, p.creds, secretContext.integration(integ.organizationId, integ.provider)),
        status: "unknown",
        lastError: null,
        lastSyncAt: null,
        meta: { ...meta, ...(set.meta as Meta), account: p.result.account, failing: false },
      });
    }
    if (!Object.keys(set).length) return reply.status(400).send({ error: "INVALID", message: "Nada para mudar." });
    await Promise.all([
      db.update(integrations).set(set).where(eq(integrations.id, integ.id)),
      log(g, body.data.credentials ? "integration.key_replaced" : "integration.updated", integ.id, { name: body.data.name, autoLink: body.data.autoLink, pollIntervalSec: body.data.pollIntervalSec }),
    ]);
    return { ok: true };
  });

  /** Which of this integration's resources belong to this site. */
  app.put<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/integrations/:id/links", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, request.params.id, reply);
    if (!integ) return;
    const body = linksBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    const own = await db.select({ id: resources.id }).from(resources).where(eq(resources.integrationId, integ.id));
    const ownIds = own.map((r) => r.id);
    const wanted = body.data.resourceIds.filter((id) => ownIds.includes(id)); // ignore ids from other integrations
    if (ownIds.length) await db.delete(siteResources).where(and(eq(siteResources.siteId, g.access.siteId), inArray(siteResources.resourceId, ownIds)));
    await Promise.all([
      wanted.length
        ? db
            .insert(siteResources)
            .values(wanted.map((resourceId) => ({ siteId: g.access.siteId, resourceId })))
            .onConflictDoNothing()
        : null,
      log(g, "integration.links_updated", integ.id, { linked: wanted.length }),
    ]);
    return { linked: wanted.length };
  });

  /**
   * Remove a resource that is gone from the provider (deleted there). Only those: a resource the
   * provider still reports would just come back on the next sync. Its metrics and links go with it.
   */
  app.delete<{ Params: { siteId: string; id: string; resourceId: string } }>("/api/sites/:siteId/integrations/:id/resources/:resourceId", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, request.params.id, reply);
    if (!integ) return;
    if (!z.string().uuid().safeParse(request.params.resourceId).success) return reply.status(404).send({ error: "NOT_FOUND" });
    const [r] = await db
      .select()
      .from(resources)
      .where(and(eq(resources.id, request.params.resourceId), eq(resources.integrationId, integ.id)));
    if (!r) return reply.status(404).send({ error: "NOT_FOUND" });
    if (!(r.meta as { missingSince?: string } | null)?.missingSince)
      return reply.status(409).send({ error: "STILL_THERE", message: "Este recurso ainda existe no provedor: ele voltaria na próxima coleta. Para tirá-lo deste site, desligue a chave ao lado dele." });
    await db.delete(resources).where(eq(resources.id, r.id));
    forget("cloudstats:");
    await log(g, "integration.resource_removed", integ.id, { resource: r.name, kind: r.kind });
    return reply.status(204).send();
  });

  /**
   * Parte 6c: the separate WRITE credential for approved Claude actions, and which actions are on.
   * A new credential is proven first without changing anything (Render lists owners, Cloudflare verifies the
   * token, Oracle reads the tenancy, AWS asks who it is and DryRuns a reboot). Never returned afterwards.
   */
  app.put<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/integrations/:id/actions", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, request.params.id, reply);
    if (!integ) return;
    if (!hasActions(integ.provider)) return reply.status(400).send({ error: "INVALID", message: "Este provedor não tem ações." });
    const provider = integ.provider as ActionProvider;
    const body = actionsBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: "Dados inválidos." });
    const ofProvider = actionsOfProvider(provider).map((a) => a.id as string);
    const allowed = [...new Set(body.data.allowed)].filter((a) => isActionId(a) && ofProvider.includes(a));
    if (allowed.length !== new Set(body.data.allowed).size) return reply.status(400).send({ error: "INVALID", message: "Ação desconhecida para este provedor." });
    if (!body.data.credentials && !integ.actionCredentials) return reply.status(400).send({ error: "INVALID", message: "Cole a chave de ações." });

    const meta = (integ.meta ?? {}) as Meta;
    const set: Partial<typeof integrations.$inferInsert> = {};
    let account = meta.actionAccount;
    if (body.data.credentials) {
      const parsed = parseActionCredentials(provider, body.data.credentials);
      if (!parsed.ok) return reply.status(400).send({ error: "INVALID", message: parsed.error });
      // AWS: DryRun a reboot against one EC2 instance it knows, to prove the policy without rebooting.
      const [ec2] = provider === "aws" ? await db.select({ externalId: resources.externalId }).from(resources).where(and(eq(resources.integrationId, integ.id), eq(resources.kind, "ec2.instance"))).limit(1) : [];
      try {
        account = await verifyActionCredentials(provider, parsed.value, { ec2Arn: ec2?.externalId });
      } catch (err) {
        if (err instanceof ActionError) return reply.status(400).send({ error: "PROVIDER", message: err.message });
        console.error(`[integrations] ${provider} action key check failed: ${safeErrorText(err, body.data.credentials)}`);
        return reply.status(400).send({ error: "PROVIDER", message: "Não foi possível conferir a chave agora. Tente de novo em instantes." });
      }
      set.actionCredentials = encryptSecret(keys()[0]!, parsed.value, secretContext.integrationAction(integ.organizationId, provider));
    }
    set.meta = { ...meta, allowedActions: allowed, actionAccount: account };
    await Promise.all([
      db.update(integrations).set(set).where(eq(integrations.id, integ.id)),
      log(g, "integration.actions_updated", integ.id, { allowed, keyReplaced: !!body.data.credentials }),
    ]);
    return { configured: true, account: account ?? null, allowed };
  });

  /** Removes the write credential: nothing can be approved or run for this integration until a new one is saved. */
  app.delete<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/integrations/:id/actions", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, request.params.id, reply);
    if (!integ) return;
    const { allowedActions: _a, actionAccount: _b, ...meta } = (integ.meta ?? {}) as Meta;
    await Promise.all([
      db.update(integrations).set({ actionCredentials: null, meta }).where(eq(integrations.id, integ.id)),
      log(g, "integration.actions_updated", integ.id, { allowed: [], keyRemoved: true }),
    ]);
    return reply.status(204).send();
  });

  /** "Sincronizar agora": the worker picks it up on its next tick (≤ 15 s). */
  app.post<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/integrations/:id/sync", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, request.params.id, reply);
    if (!integ) return;
    await db.update(integrations).set({ lastSyncAt: null }).where(eq(integrations.id, integ.id));
    return { queued: true };
  });

  app.delete<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/integrations/:id", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, request.params.id, reply);
    if (!integ) return;
    // Resources, their metrics and site links go with it (cascade). The key is gone for good.
    await db.delete(integrations).where(eq(integrations.id, integ.id));
    await log(g, "integration.removed", integ.id, { provider: integ.provider, name: integ.name });
    return reply.status(204).send();
  });

  /* ───────────── overview: one card per provider and site ───────────── */

  app.get("/api/me/providers", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const visible = (await accessFor(db, u.id)).filter((a) => a.permissions.includes("site.view"));
    if (!visible.length) return { providers: [], costs: [] };
    const links = await db
      .select({ siteId: siteResources.siteId, r: resources, integ: integrations })
      .from(siteResources)
      .innerJoin(resources, eq(resources.id, siteResources.resourceId))
      .innerJoin(integrations, eq(integrations.id, resources.integrationId))
      .where(
        and(
          inArray(
            siteResources.siteId,
            visible.map((s) => s.siteId),
          ),
          inArray(integrations.provider, CLOUD),
        ),
      );

    const numbersFor = new Set(visible.filter((s) => s.permissions.includes("metrics.view")).map((s) => s.siteId));
    const ids = [...new Set(links.filter((l) => numbersFor.has(l.siteId)).map((l) => l.r.id))];
    const sparkNames = [...new Set([...Object.values(SPARK_METRIC), ...Object.values(SPARK_FALLBACK)].flatMap((s) => s.names))];
    // Cloud metrics arrive every 5–10 min: the heavy numbers are reused for a minute (ids already authorized above).
    const [stats, hourly] = await memo(`cloudstats:${[...ids].sort().join(",")}`, 60_000, () => Promise.all([resourceStats(db, ids), resourceHourly(db, ids, sparkNames)]));

    const groups = new Map<string, { siteId: string; integ: Integration; rows: ResourceRow[] }>();
    for (const l of links) {
      const k = `${l.siteId}:${l.integ.id}`;
      const gr = groups.get(k) ?? { siteId: l.siteId, integ: l.integ, rows: [] };
      gr.rows.push(l.r);
      groups.set(k, gr);
    }
    const providers = [...groups.values()].map(({ siteId, integ, rows }) => {
      const withNumbers = numbersFor.has(siteId);
      const card = providerCard({
        provider: integ.provider,
        integrationStatus: integ.status as HealthStatus,
        lastError: integ.lastError,
        failing: !!((integ.meta ?? {}) as Meta).failing,
        lastSyncAt: integ.lastSyncAt,
        resources: rows.map((r) => ({ ...r, status: r.status as HealthStatus })),
        stats,
        withNumbers,
      });
      return {
        siteId,
        integrationId: integ.id,
        provider: integ.provider,
        name: integ.name,
        resources: rows.length,
        resourceIds: rows.map((r) => r.id),
        ...card,
        spark: withNumbers
          ? sparkline(
              integ.provider,
              rows.map((r) => r.id),
              hourly,
            )
          : [0, 0],
        lastSyncAt: integ.lastSyncAt,
      };
    });

    // Costs are account-wide: one entry per AWS integration, listing the sites it touches.
    const costSites = new Set(visible.filter((s) => s.permissions.includes("costs.view")).map((s) => s.siteId));
    const costs = new Map<string, { integrationId: string; siteIds: string[]; cost: CostSummary }>();
    for (const { siteId, integ } of groups.values()) {
      const cost = ((integ.meta ?? {}) as Meta).cost;
      if (!cost || !costSites.has(siteId)) continue;
      const c = costs.get(integ.id) ?? { integrationId: integ.id, siteIds: [], cost };
      c.siteIds.push(siteId);
      costs.set(integ.id, c);
    }
    return { providers, costs: [...costs.values()] };
  });
}
