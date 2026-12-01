/**
 * GitHub on a site's board (decisões 01/12): one read-only token per site, read by the worker every minute.
 *  - GET    /api/sites/:siteId/github          status, account, repositories (repo names need code.view);
 *  - POST   /api/sites/:siteId/github          connect: token checked against GitHub before saving, encrypted;
 *  - PATCH  /api/sites/:siteId/github          swap the token, turn the card auto-move on/off;
 *  - POST   /api/sites/:siteId/github/sync     read now (~15 s);
 *  - DELETE /api/sites/:siteId/github          forget the token and the links it created on this board.
 * Managing needs integrations.manage on the site where it was connected (or being the org owner).
 */
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { ConnectorError } from "@aero/connectors/cloud";
import { MAX_REPOS, githubApi, parseGithubToken } from "@aero/connectors/github";
import { encryptSecret, loadMasterKeys, secretContext } from "@aero/crypto";
import type { Permission } from "@aero/permissions";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { canManageIntegration } from "./integrations";
import { accessFor } from "./me";

const { integrations, boards, cards, cardLinks, activityLog } = schema;

const connectBody = z.object({ token: z.string().max(400) }).strict();
const patchBody = z.object({ token: z.string().max(400).optional(), autoMove: z.boolean().optional() }).strict();

let masterKeys: Buffer[] | null = null;
const keys = () => (masterKeys ??= loadMasterKeys());

interface Meta {
  account?: string;
  repos?: { fullName: string; private: boolean }[];
  truncated?: number;
  hint?: string;
  kind?: "fine-grained" | "classic";
  lastMoves?: number;
}

/** Token shape + a real read of /user and the repositories, before anything is saved. */
async function probe(raw: string) {
  const t = parseGithubToken(raw);
  if (!t.ok) return { ok: false as const, message: t.error };
  try {
    const gh = githubApi(t.token);
    const [user, repos] = await Promise.all([gh.user(), gh.repos()]);
    if (!repos.length) return { ok: false as const, message: "O token não enxerga nenhum repositório. Ao criar o token, escolha os repositórios em “Repository access”." };
    return { ok: true as const, token: t, user, repos };
  } catch (err) {
    return { ok: false as const, message: err instanceof ConnectorError ? err.message : "Não foi possível falar com o GitHub agora." };
  }
}

export function registerGithubRoutes(app: FastifyInstance, db: Db, auth: Auth) {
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
  type G = NonNullable<Awaited<ReturnType<typeof guard>>>;

  const current = async (siteId: string, organizationId: string) =>
    (await db.select().from(integrations).where(and(eq(integrations.provider, "github"), eq(integrations.siteId, siteId), eq(integrations.organizationId, organizationId))))[0] ?? null;

  const log = (g: G, action: string, targetId: string, meta?: unknown) =>
    db.insert(activityLog).values({ organizationId: g.access.organizationId, siteId: g.access.siteId, actorId: g.user.id, action, targetType: "integration", targetId, meta });

  /** The site's GitHub integration, if this person may manage it; replies otherwise. */
  async function manageable(g: G, reply: FastifyReply) {
    const integ = await current(g.access.siteId, g.access.organizationId);
    if (!integ) return void reply.status(404).send({ error: "NOT_CONNECTED", message: "O GitHub não está conectado neste site." });
    if (!canManageIntegration(g.access, integ)) return void reply.status(403).send({ error: "FORBIDDEN", message: "Só quem gerencia as integrações deste site pode mexer no GitHub." });
    return integ;
  }

  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/github", async (request, reply) => {
    const g = await guard(request, reply, "site.view");
    if (!g) return;
    const [integ, [board]] = await Promise.all([current(g.access.siteId, g.access.organizationId), db.select().from(boards).where(eq(boards.siteId, g.access.siteId))]);
    const code = g.access.permissions.includes("code.view");
    const linked =
      integ && board && code
        ? await db
            .select({ cardId: cardLinks.cardId })
            .from(cardLinks)
            .innerJoin(cards, eq(cards.id, cardLinks.cardId))
            .where(and(eq(cards.boardId, board.id), eq(cardLinks.provider, "github")))
        : [];
    const meta = (integ?.meta ?? {}) as Meta;
    return {
      canManage: g.access.permissions.includes("integrations.manage") && (!integ || canManageIntegration(g.access, integ)),
      prefix: board?.prefix ?? null,
      integration: integ
        ? {
            account: meta.account ?? null,
            hint: meta.hint ?? null,
            classic: meta.kind === "classic",
            status: integ.status,
            lastSyncAt: integ.lastSyncAt?.toISOString() ?? null,
            lastError: integ.lastError,
            autoMove: board?.githubAutoMove ?? true,
            // Repository names only for who may see code.
            repos: code ? (meta.repos ?? []).map((r) => ({ fullName: r.fullName, private: r.private })) : null,
            truncated: meta.truncated ?? 0,
            linkedCards: new Set(linked.map((l) => l.cardId)).size,
          }
        : null,
    };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/github", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const body = connectBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: "Cole o token do GitHub." });
    const [existing, [board]] = await Promise.all([current(g.access.siteId, g.access.organizationId), db.select({ id: boards.id }).from(boards).where(eq(boards.siteId, g.access.siteId))]);
    if (existing) return reply.status(409).send({ error: "ALREADY", message: "Este site já tem o GitHub conectado. Troque o token em vez de conectar de novo." });
    if (!board) return reply.status(409).send({ error: "NO_BOARD", message: "Este site ainda não tem quadro." });
    const p = await probe(body.data.token);
    if (!p.ok) return reply.status(400).send({ error: "INVALID_TOKEN", message: p.message });
    const [row] = await db
      .insert(integrations)
      .values({
        organizationId: g.access.organizationId,
        siteId: g.access.siteId,
        provider: "github",
        name: `GitHub · ${p.user.login}`,
        credentials: encryptSecret(keys()[0]!, { token: p.token.token }, secretContext.integration(g.access.organizationId, "github")),
        pollIntervalSec: 60,
        status: "unknown",
        meta: { account: p.user.login, repos: p.repos.slice(0, MAX_REPOS), truncated: Math.max(0, p.repos.length - MAX_REPOS), reposAt: new Date().toISOString(), hint: p.token.hint, kind: p.token.kind },
      })
      .returning({ id: integrations.id });
    await log(g, "integration.connected", row!.id, { provider: "github" });
    return reply.status(201).send({ ok: true, account: p.user.login, repos: Math.min(p.repos.length, MAX_REPOS) });
  });

  app.patch<{ Params: { siteId: string } }>("/api/sites/:siteId/github", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const body = patchBody.safeParse(request.body);
    if (!body.success || !Object.keys(body.data).length) return reply.status(400).send({ error: "INVALID", message: "Nada para mudar." });
    const integ = await manageable(g, reply);
    if (!integ) return;
    if (body.data.autoMove !== undefined) await db.update(boards).set({ githubAutoMove: body.data.autoMove }).where(eq(boards.siteId, g.access.siteId));
    if (body.data.token !== undefined) {
      const p = await probe(body.data.token);
      if (!p.ok) return reply.status(400).send({ error: "INVALID_TOKEN", message: p.message });
      const meta = { ...((integ.meta ?? {}) as Meta & Record<string, unknown>), account: p.user.login, repos: p.repos.slice(0, MAX_REPOS), truncated: Math.max(0, p.repos.length - MAX_REPOS), reposAt: new Date().toISOString(), hint: p.token.hint, kind: p.token.kind, etags: {} };
      await db
        .update(integrations)
        .set({ credentials: encryptSecret(keys()[0]!, { token: p.token.token }, secretContext.integration(g.access.organizationId, "github")), name: `GitHub · ${p.user.login}`, meta, status: "unknown", lastError: null, lastSyncAt: null })
        .where(eq(integrations.id, integ.id));
      await log(g, "integration.credentials_changed", integ.id, { provider: "github" });
    }
    return { ok: true };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/github/sync", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, reply);
    if (!integ) return;
    await db.update(integrations).set({ lastSyncAt: null }).where(eq(integrations.id, integ.id));
    return { ok: true };
  });

  app.delete<{ Params: { siteId: string } }>("/api/sites/:siteId/github", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const integ = await manageable(g, reply);
    if (!integ) return;
    const [board] = await db.select({ id: boards.id }).from(boards).where(eq(boards.siteId, g.access.siteId));
    await Promise.all([
      db.delete(integrations).where(eq(integrations.id, integ.id)),
      board ? db.delete(cardLinks).where(and(eq(cardLinks.provider, "github"), inArray(cardLinks.cardId, db.select({ id: cards.id }).from(cards).where(eq(cards.boardId, board.id))))) : Promise.resolve(),
    ]);
    await log(g, "integration.removed", integ.id, { provider: "github" });
    return { ok: true };
  });
}
