import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import {
  COMMENT_MAX_LENGTH,
  canDeleteComment,
  canEditComment,
  canViewComments,
  canWriteComment,
  handlesFor,
  mentionRecipients,
  parseMentions,
  type CommentTarget,
} from "@aero/board";
import { ALL_PERMISSIONS, effectivePermissions, type Permission } from "@aero/permissions";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { accessFor } from "./me";

const { sites, boards, cards, comments, activityLog, incidents, siteResources, siteMembers, member, user } = schema;

const target = z.object({ targetType: z.enum(["card", "incident"]), targetId: z.string().uuid() });

/** Everyone with access to a site (org owners + members), with their effective permissions. */
export async function sitePeople(db: Db, siteId: string) {
  // Owners are found through the site's organization in the same round as the members.
  const orgOfSite = db.select({ id: sites.organizationId }).from(sites).where(eq(sites.id, siteId));
  const [owners, members] = await Promise.all([
    db
      .select({ userId: user.id, name: user.name, email: user.email })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(and(inArray(member.organizationId, orgOfSite), eq(member.role, "owner"))),
    db
      .select({ userId: user.id, name: user.name, email: user.email, role: siteMembers.role, grants: siteMembers.grants, revokes: siteMembers.revokes })
      .from(siteMembers)
      .innerJoin(user, eq(user.id, siteMembers.userId))
      .where(eq(siteMembers.siteId, siteId)),
  ]);
  const people = new Map<string, { userId: string; name: string; email: string; permissions: Set<Permission> }>();
  for (const m of members)
    people.set(m.userId, { userId: m.userId, name: m.name, email: m.email, permissions: effectivePermissions({ role: m.role, grants: m.grants as Permission[], revokes: m.revokes as Permission[] }) });
  for (const o of owners) people.set(o.userId, { ...o, permissions: new Set(ALL_PERMISSIONS) });
  return [...people.values()].filter((p) => p.permissions.has("site.view"));
}

export function registerCommentRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  async function siteAccess(request: FastifyRequest<{ Params: { siteId: string } }>, reply: FastifyReply) {
    const u = await requireUser(request, reply);
    if (!u) return null;
    const access = (await accessFor(db, u.id)).find((a) => a.siteId === request.params.siteId);
    if (!access) {
      reply.status(404).send({ error: "NOT_FOUND" });
      return null;
    }
    return { user: u, access, organizationId: access.organizationId };
  }

  /** The card or incident must belong to this site; returns a short label for the history. */
  async function findTarget(siteId: string, t: CommentTarget, id: string): Promise<{ label: string } | null> {
    if (t === "card") {
      const [row] = await db
        .select({ number: cards.number, prefix: boards.prefix })
        .from(cards)
        .innerJoin(boards, eq(boards.id, cards.boardId))
        .where(and(eq(cards.id, id), eq(boards.siteId, siteId)));
      return row ? { label: `${row.prefix}-${row.number}` } : null;
    }
    // The site whose rule opened it (incidents.site_id); older incidents via the resource or the card.
    const [own] = await db
      .select({ title: incidents.title })
      .from(incidents)
      .where(and(eq(incidents.id, id), eq(incidents.siteId, siteId)));
    if (own) return { label: own.title };
    const [viaResource] = await db
      .select({ title: incidents.title })
      .from(incidents)
      .innerJoin(siteResources, eq(siteResources.resourceId, incidents.resourceId))
      .where(and(eq(incidents.id, id), eq(siteResources.siteId, siteId)));
    if (viaResource) return { label: viaResource.title };
    const [viaCard] = await db
      .select({ title: incidents.title })
      .from(incidents)
      .innerJoin(cards, eq(cards.incidentId, incidents.id))
      .innerJoin(boards, eq(boards.id, cards.boardId))
      .where(and(eq(incidents.id, id), eq(boards.siteId, siteId)));
    return viaCard ? { label: viaCard.title } : null;
  }

  const view = (c: typeof comments.$inferSelect & { authorName: string | null }, actorId: string, perms: Permission[]) => ({
    id: c.id,
    authorKind: c.authorKind,
    userId: c.userId,
    authorName: c.authorKind === "claude" ? "Claude" : c.authorKind === "system" ? "Aero" : (c.authorName ?? "Pessoa removida"),
    body: c.body,
    mentions: c.mentions,
    createdAt: c.createdAt,
    editedAt: c.editedAt,
    canEdit: canEditComment(c, actorId, perms),
    canDelete: canDeleteComment(c, actorId, perms),
  });

  /* ───────────── thread ───────────── */
  app.get<{ Params: { siteId: string }; Querystring: Record<string, string> }>("/api/sites/:siteId/comments", async (request, reply) => {
    const g = await siteAccess(request, reply);
    if (!g) return;
    const q = target.safeParse(request.query);
    if (!q.success) return reply.status(400).send({ error: "INVALID" });
    if (!canViewComments(q.data.targetType, g.access.permissions)) return reply.status(404).send({ error: "NOT_FOUND" });
    // Target check, thread and people in one round; nothing is returned unless the target is on this site.
    const [found, rows, people] = await Promise.all([
      findTarget(g.access.siteId, q.data.targetType, q.data.targetId),
      db
        .select({ c: comments, authorName: user.name })
        .from(comments)
        .leftJoin(user, eq(user.id, comments.userId))
        .where(and(eq(comments.siteId, g.access.siteId), eq(comments.targetType, q.data.targetType), eq(comments.targetId, q.data.targetId)))
        .orderBy(asc(comments.createdAt)),
      sitePeople(db, g.access.siteId),
    ]);
    if (!found) return reply.status(404).send({ error: "NOT_FOUND" });
    return {
      canWrite: canWriteComment(q.data.targetType, g.access.permissions),
      // Only people who can read this thread can be @mentioned in it.
      mentionable: people
        .filter((p) => canViewComments(q.data.targetType, p.permissions))
        .map((p) => ({ userId: p.userId, name: p.name, handle: handlesFor(p)[0] ?? p.userId })),
      comments: rows.map((r) => view({ ...r.c, authorName: r.authorName }, g.user.id, g.access.permissions)),
    };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/comments", async (request, reply) => {
    const g = await siteAccess(request, reply);
    if (!g) return;
    const body = target.extend({ body: z.string().trim().min(1).max(COMMENT_MAX_LENGTH) }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    const { targetType, targetId } = body.data;
    if (!canViewComments(targetType, g.access.permissions)) return reply.status(404).send({ error: "NOT_FOUND" });
    if (!canWriteComment(targetType, g.access.permissions)) return reply.status(403).send({ error: "FORBIDDEN", message: "Você não pode comentar aqui." });
    const t = await findTarget(g.access.siteId, targetType, targetId);
    if (!t) return reply.status(404).send({ error: "NOT_FOUND" });

    const people = await sitePeople(db, g.access.siteId);
    const byId = new Map(people.map((p) => [p.userId, p.permissions]));
    const mentions = mentionRecipients(parseMentions(body.data.body, people), g.user.id, targetType, (id) => byId.get(id));
    const [c] = await db
      .insert(comments)
      .values({ siteId: g.access.siteId, targetType, targetId, authorKind: "user", userId: g.user.id, body: body.data.body, mentions })
      .returning();
    await db.insert(activityLog).values({
      organizationId: g.organizationId,
      siteId: g.access.siteId,
      actorId: g.user.id,
      action: "comment.created",
      targetType,
      targetId,
      meta: { label: t.label, commentId: c!.id, mentions },
    });
    // Delivery (push / e-mail) of the mentions comes with Web Push (phase 3); the recipients are stored on the comment.
    return reply.status(201).send(view({ ...c!, authorName: g.user.name }, g.user.id, g.access.permissions));
  });

  async function ownComment(request: FastifyRequest<{ Params: { siteId: string; commentId: string } }>, reply: FastifyReply) {
    const g = await siteAccess(request, reply);
    if (!g) return null;
    const [c] = await db.select().from(comments).where(and(eq(comments.id, request.params.commentId), eq(comments.siteId, g.access.siteId)));
    if (!c || !canViewComments(c.targetType, g.access.permissions)) {
      reply.status(404).send({ error: "NOT_FOUND" });
      return null;
    }
    return { g, c };
  }

  app.patch<{ Params: { siteId: string; commentId: string } }>("/api/sites/:siteId/comments/:commentId", async (request, reply) => {
    const r = await ownComment(request, reply);
    if (!r) return;
    const body = z.object({ body: z.string().trim().min(1).max(COMMENT_MAX_LENGTH) }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    if (!canEditComment(r.c, r.g.user.id, r.g.access.permissions)) return reply.status(403).send({ error: "FORBIDDEN", message: "Só quem escreveu pode editar, até 24 h depois." });
    const people = await sitePeople(db, r.g.access.siteId);
    const byId = new Map(people.map((p) => [p.userId, p.permissions]));
    const mentions = mentionRecipients(parseMentions(body.data.body, people), r.g.user.id, r.c.targetType, (id) => byId.get(id));
    const [c] = await db.update(comments).set({ body: body.data.body, mentions, editedAt: new Date() }).where(eq(comments.id, r.c.id)).returning();
    return view({ ...c!, authorName: r.g.user.name }, r.g.user.id, r.g.access.permissions);
  });

  app.delete<{ Params: { siteId: string; commentId: string } }>("/api/sites/:siteId/comments/:commentId", async (request, reply) => {
    const r = await ownComment(request, reply);
    if (!r) return;
    if (!canDeleteComment(r.c, r.g.user.id, r.g.access.permissions)) return reply.status(403).send({ error: "FORBIDDEN" });
    await db.delete(comments).where(eq(comments.id, r.c.id));
    await db.insert(activityLog).values({
      organizationId: r.g.organizationId,
      siteId: r.g.access.siteId,
      actorId: r.g.user.id,
      action: "comment.deleted",
      targetType: r.c.targetType,
      targetId: r.c.targetId,
      meta: { commentId: r.c.id, ownComment: r.c.userId === r.g.user.id },
    });
    return reply.status(204).send();
  });

  /* ───────────── activity history ───────────── */
  app.get<{ Params: { siteId: string }; Querystring: Record<string, string> }>("/api/sites/:siteId/activity", async (request, reply) => {
    const g = await siteAccess(request, reply);
    if (!g) return;
    if (!g.access.permissions.includes("activity.view")) return reply.status(404).send({ error: "NOT_FOUND" });
    const q = target.partial().safeParse(request.query);
    if (!q.success) return reply.status(400).send({ error: "INVALID" });
    const { targetType, targetId } = q.data;
    // A thread's history also needs the right to see that thread.
    if (targetType && !canViewComments(targetType, g.access.permissions)) return reply.status(404).send({ error: "NOT_FOUND" });
    const rows = await db
      .select({ a: activityLog, actorName: user.name })
      .from(activityLog)
      .leftJoin(user, eq(user.id, activityLog.actorId))
      .where(
        and(
          eq(activityLog.siteId, g.access.siteId),
          targetType ? eq(activityLog.targetType, targetType) : undefined,
          targetId ? eq(activityLog.targetId, targetId) : undefined,
          // Without a target, hide card/incident entries the person can't see.
          targetType ? undefined : inArray(activityLog.targetType, ["site", "member", "invite", "board", ...(g.access.permissions.includes("board.view") ? ["card"] : []), ...(g.access.permissions.includes("incidents.view") ? ["incident"] : [])]),
        ),
      )
      .orderBy(desc(activityLog.ts))
      .limit(100);
    return rows.map(({ a, actorName }) => ({ id: a.id, action: a.action, actorName: a.actorId ? (actorName ?? "Pessoa removida") : (a.meta as { by?: string } | null)?.by === "github" ? "GitHub" : "Aero", targetType: a.targetType, targetId: a.targetId, meta: a.meta, ts: a.ts }));
  });
}
