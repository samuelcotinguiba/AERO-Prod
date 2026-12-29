/**
 * aero-mcp over Streamable HTTP (Parte 6d), for Claude Code / Claude Desktop:
 *  - POST /api/mcp                       the MCP endpoint (stateless: one server per request, JSON answers)
 *  - GET/POST/DELETE /api/me/mcp/tokens  personal tokens (created and revoked on Conta → Claude)
 *
 * A token acts as its person in the organizations it allows (null = all, also sites shared later). Every call
 * re-reads that person's sites and permissions (no cache), so removing someone from a site takes effect on
 * their next question. Nothing here changes infrastructure: propose_action only saves a suggestion that a
 * person must approve on the incident page. Tool logic: @aero/mcp server.ts; database side: ../mcp-extras.ts.
 */
import { and, desc, eq, isNull, ne, or, gt, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { usesSubscription } from "@aero/ai";
import { schema, type Db } from "@aero/db";
import { EXPIRY_WARN_DAYS, MAX_TOKENS_PER_USER, TOKEN_DAYS, bearerToken, createAeroMcpServer, drizzleStore, hashToken, mcpScopeOf, newToken, sitesOfUser, tokenProblem, type McpSite } from "@aero/mcp";
import type { Auth } from "../auth";
import { mcpExtras } from "../mcp-extras";
import { sessionHelpers } from "../session";

const { mcpTokens, activityLog, aiSettings, siteMembers, sites, user } = schema;

const createBody = z.object({
  name: z.string().trim().min(1, "Dê um nome (ex.: Claude Code no Mac).").max(60, "Nome muito longo (até 60 caracteres)."),
  days: z.number().int().refine((d) => (TOKEN_DAYS as readonly number[]).includes(d), "Escolha 30, 90 ou 365 dias, ou sem validade."),
  /** Null/absent = every organization (also sites shared later). */
  organizationIds: z.array(z.string().max(100)).min(1, "Escolha ao menos uma organização.").max(50).nullable().optional(),
});

/** Calls per token per minute: one Claude conversation makes a few calls a second at most. */
export const MCP_PER_MIN = 120;
/** JSON-RPC messages in one POST (a batch counts each message against the limit). */
export const MCP_MAX_BATCH = 20;

const hits = new Map<string, { n: number; until: number }>();
function tooMany(key: string, cost = 1, now = Date.now()) {
  const h = hits.get(key);
  if (!h || h.until < now) {
    hits.set(key, { n: cost, until: now + 60_000 });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    return cost > MCP_PER_MIN;
  }
  h.n += cost;
  return h.n > MCP_PER_MIN;
}

/** "claude-code" + "2.1.3" → "claude-code 2.1.3" (short, printable). */
export function clientLabel(body: unknown): string | null {
  const msgs = Array.isArray(body) ? body : [body];
  const init = msgs.find((m) => (m as { method?: string } | null)?.method === "initialize") as { params?: { clientInfo?: { name?: unknown; version?: unknown } } } | undefined;
  const info = init?.params?.clientInfo;
  if (!info || typeof info.name !== "string") return null;
  const label = `${info.name}${typeof info.version === "string" ? ` ${info.version}` : ""}`.replace(/[^\w .@/+-]/g, "").slice(0, 60);
  return label || null;
}

/** Organizations of these sites, with their names and the sites the token would read there (claude.ask). */
function orgChoices(all: readonly McpSite[]) {
  const ids = [...new Set(all.map((s) => s.organizationId))];
  return ids.map((id) => {
    const list = all.filter((s) => s.organizationId === id);
    return {
      id,
      name: list[0]!.organizationName,
      isOwner: list[0]!.isOrgOwner,
      sites: list.map((s) => ({ name: s.name, covered: s.permissions.includes("claude.ask") })),
    };
  });
}

export function registerMcpRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  /* ───────────── tokens (session) ───────────── */

  const live = (now: Date) => and(isNull(mcpTokens.revokedAt), or(isNull(mcpTokens.expiresAt), gt(mcpTokens.expiresAt, now)));

  app.get("/api/me/mcp/tokens", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const now = new Date();
    const [rows, all] = await Promise.all([db.select().from(mcpTokens).where(and(eq(mcpTokens.userId, u.id), isNull(mcpTokens.revokedAt))).orderBy(desc(mcpTokens.createdAt)), sitesOfUser(db, u.id)]);
    const orgs = orgChoices(all);
    const owned = orgs.filter((o) => o.isOwner).map((o) => o.id);
    // Owners see who else reads their organization through Claude (people with a site there and a live token that allows it).
    const others = owned.length
      ? await db
          .select({ id: mcpTokens.id, name: mcpTokens.name, prefix: mcpTokens.prefix, person: user.name, lastUsedAt: mcpTokens.lastUsedAt, lastClient: mcpTokens.lastClient, expiresAt: mcpTokens.expiresAt })
          .from(mcpTokens)
          .innerJoin(user, eq(user.id, mcpTokens.userId))
          .where(
            and(
              ne(mcpTokens.userId, u.id),
              live(now),
              sql`(${mcpTokens.organizationIds} is null or ${mcpTokens.organizationIds} && ${`{${owned.join(",")}}`}::text[])`,
              sql`exists (select 1 from ${siteMembers} inner join ${sites} on ${sites.id} = ${siteMembers.siteId} where ${siteMembers.userId} = ${mcpTokens.userId} and ${sites.organizationId} = any(${`{${owned.join(",")}}`}::text[]))`,
            ),
          )
          .orderBy(desc(mcpTokens.lastUsedAt))
          .limit(50)
      : [];
    const orgName = (id: string) => orgs.find((o) => o.id === id)?.name ?? "organização sem acesso";
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return {
      organizations: orgs,
      tokens: rows.map((t) => {
        const problem = tokenProblem(t, now);
        return {
          id: t.id,
          name: t.name,
          prefix: t.prefix,
          organizations: t.organizationIds ? t.organizationIds.map(orgName) : null,
          createdAt: t.createdAt.toISOString(),
          lastUsedAt: iso(t.lastUsedAt),
          lastClient: t.lastClient,
          expiresAt: iso(t.expiresAt),
          expired: problem === "expired",
          expiresSoon: !problem && !!t.expiresAt && t.expiresAt.getTime() - now.getTime() < EXPIRY_WARN_DAYS * 86_400_000,
        };
      }),
      others: others.map((t) => ({ ...t, lastUsedAt: iso(t.lastUsedAt), expiresAt: iso(t.expiresAt) })),
    };
  });

  app.post("/api/me/mcp/tokens", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = createBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message ?? "Dados inválidos." });
    const now = new Date();
    const [all, [count]] = await Promise.all([
      sitesOfUser(db, u.id),
      // Expired tokens stay listed (to show what stopped) but no longer take a slot.
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(mcpTokens)
        .where(and(eq(mcpTokens.userId, u.id), live(now))),
    ]);
    if ((count?.n ?? 0) >= MAX_TOKENS_PER_USER) return reply.status(409).send({ error: "LIMIT", message: `Até ${MAX_TOKENS_PER_USER} tokens ativos. Revogue um que não usa mais.` });
    const chosen = body.data.organizationIds ? [...new Set(body.data.organizationIds)] : null;
    const known = new Set(all.map((s) => s.organizationId));
    if (chosen?.some((id) => !known.has(id))) return reply.status(400).send({ error: "INVALID", message: "Você não tem acesso a uma das organizações escolhidas." });
    const scope = mcpScopeOf(u.id, all, chosen, now);
    if (!scope.siteIds.length)
      return reply.status(400).send({ error: "NO_SITES", message: "Nenhum site dessas organizações deixa você pedir diagnóstico ao Claude. Peça a permissão ao dono do site." });
    const t = newToken();
    const expiresAt = body.data.days ? new Date(now.getTime() + body.data.days * 86_400_000) : null;
    const [row] = await db.insert(mcpTokens).values({ userId: u.id, organizationIds: chosen, name: body.data.name, tokenHash: t.hash, prefix: t.prefix, expiresAt }).returning({ id: mcpTokens.id });
    // Recorded in every organization it can read today, so each owner's history shows it.
    await db.insert(activityLog).values(
      scope.organizationIds.map((organizationId) => ({ organizationId, actorId: u.id, action: "mcp.token_created", targetType: "mcp_token", targetId: row!.id, meta: { name: body.data.name, days: body.data.days, allOrganizations: !chosen } })),
    );
    // The only time the token itself leaves the server.
    return reply.status(201).send({ id: row!.id, token: t.token, prefix: t.prefix, sites: scope.sites.map((s) => s.name), allOrganizations: !chosen, expiresAt: expiresAt?.toISOString() ?? null });
  });

  app.delete<{ Params: { id: string } }>("/api/me/mcp/tokens/:id", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.status(404).send({ error: "NOT_FOUND" });
    const [row] = await db
      .update(mcpTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(mcpTokens.id, request.params.id), eq(mcpTokens.userId, u.id), isNull(mcpTokens.revokedAt)))
      .returning({ id: mcpTokens.id, organizationIds: mcpTokens.organizationIds, name: mcpTokens.name });
    if (!row) return reply.status(404).send({ error: "NOT_FOUND" });
    const orgs = row.organizationIds ?? [...new Set((await sitesOfUser(db, u.id)).map((s) => s.organizationId))];
    if (orgs.length) await db.insert(activityLog).values(orgs.map((organizationId) => ({ organizationId, actorId: u.id, action: "mcp.token_revoked", targetType: "mcp_token", targetId: row.id, meta: { name: row.name } })));
    return reply.status(204).send();
  });

  /* ───────────── the MCP endpoint (bearer token) ───────────── */

  const fail = (reply: import("fastify").FastifyReply, status: number, code: number, message: string) => reply.status(status).send({ jsonrpc: "2.0", error: { code, message }, id: null });
  const unauthorized = (reply: import("fastify").FastifyReply, message: string) => fail(reply.header("www-authenticate", 'Bearer realm="aero-mcp"'), 401, -32001, message);
  const webOrigin = (process.env.WEB_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/api/mcp",
    async handler(request, reply) {
      // Stateless server: no SSE stream to open (GET) and no session to end (DELETE).
      if (request.method !== "POST") return fail(reply.header("allow", "POST"), 405, -32000, "Use POST.");
      // MCP clients send no Origin; a browser page on another site does (DNS rebinding, stray fetches): refuse it.
      const origin = request.headers.origin;
      if (origin && origin.replace(/\/+$/, "") !== webOrigin) return fail(reply, 403, -32000, "Origem não permitida.");
      const token = bearerToken(request.headers.authorization);
      if (!token) return unauthorized(reply, "Falta o token do Aero (Authorization: Bearer aero_mcp_…). Crie um em Conta → Claude.");
      const batch = Array.isArray(request.body) ? request.body.length : 1;
      if (batch > MCP_MAX_BATCH) return fail(reply, 400, -32600, `No máximo ${MCP_MAX_BATCH} mensagens por pedido.`);
      const hash = hashToken(token);
      if (tooMany(hash, batch)) return fail(reply.header("retry-after", "60"), 429, -32002, "Muitas chamadas seguidas. Tente de novo em 1 minuto.");
      const [row] = await db.select().from(mcpTokens).where(eq(mcpTokens.tokenHash, hash));
      const problem = row ? tokenProblem(row) : "revoked";
      if (!row || problem) return unauthorized(reply, problem === "expired" ? "Este token do Aero expirou. Crie outro em Conta → Claude." : "Token do Aero inválido ou revogado.");

      const now = new Date();
      const client = clientLabel(request.body);
      const [all, [settings]] = await Promise.all([sitesOfUser(db, row.userId), db.select({ mode: aiSettings.mode }).from(aiSettings).where(eq(aiSettings.userId, row.userId))]);
      // "Só chave de API" pauses the person's tokens (kept, so switching back needs no new setup).
      if (!usesSubscription(settings?.mode))
        return fail(reply, 403, -32003, "O Aero está configurado para usar o Claude só pela chave de API. Para usar pelo Claude Code ou Desktop, mude em Conta → Claude → Como você usa o Claude.");
      const scope = mcpScopeOf(row.userId, all, row.organizationIds, now);
      // "Último uso" at most once a minute per token; the client name whenever it (re)connects.
      if (client || !row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000)
        db.update(mcpTokens)
          .set({ lastUsedAt: now, ...(client ? { lastClient: client } : {}) })
          .where(eq(mcpTokens.id, row.id))
          .catch((e) => request.log.warn({ err: (e as Error).message }, "mcp last-used update failed"));

      const server = createAeroMcpServer({ store: drizzleStore(db), scope, extras: mcpExtras(db, { userId: row.userId, tokenId: row.id, client: client ?? row.lastClient }) });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      reply.hijack();
      reply.raw.on("close", () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } catch (e) {
        request.log.error({ err: (e as Error).message }, "mcp request failed");
        if (!reply.raw.headersSent) reply.raw.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Erro interno do Aero." }, id: null }));
      }
    },
  });
}

/** For tests: forget the per-token counters. */
export const resetMcpRateLimit = () => hits.clear();
