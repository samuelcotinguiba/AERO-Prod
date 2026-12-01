import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { ARCHIVE_DAYS, LABEL_COLORS, canEnterColumn, checkPrefix, renamePrefixHistory, effectsOfMove, positionBetween, rebalance, type ColumnKind } from "@aero/board";
import type { Permission } from "@aero/permissions";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { accessFor } from "./me";

const { integrations, sites, boards, boardColumns, boardLabels, cards, cardAssignees, cardLinks, incidents, activityLog, siteMembers, user, member } = schema;

const checklistItem = z.object({ id: z.string().min(1).max(40), text: z.string().trim().min(1).max(300), done: z.boolean() });
const cardPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(20_000).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  dueAt: z.string().datetime().nullable().optional(),
  labelIds: z.array(z.string().uuid()).max(20).optional(),
  checklist: z.array(checklistItem).max(100).optional(),
  assignees: z.array(z.string().min(1)).max(20).optional(),
});

export function registerBoardRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  /** Resolves the site's board and checks one permission; 404 for anything the user can't see. */
  async function guard(request: FastifyRequest<{ Params: { siteId: string } }>, reply: FastifyReply, perm: Permission) {
    const u = await requireUser(request, reply);
    if (!u) return null;
    // The board lookup runs alongside the permission check; it's only used if access is granted.
    const [all, [board]] = await Promise.all([accessFor(db, u.id), db.select().from(boards).where(eq(boards.siteId, request.params.siteId))]);
    const access = all.find((a) => a.siteId === request.params.siteId);
    if (!access?.permissions.includes(perm)) {
      reply.status(404).send({ error: "NOT_FOUND" });
      return null;
    }
    if (!board) {
      reply.status(404).send({ error: "NO_BOARD" });
      return null;
    }
    return { user: u, access, board, site: { organizationId: access.organizationId, name: access.name } };
  }

  const log = (g: NonNullable<Awaited<ReturnType<typeof guard>>>, action: string, targetId: string, meta?: unknown) =>
    db.insert(activityLog).values({ organizationId: g.site.organizationId, siteId: g.access.siteId, actorId: g.user.id, action, targetType: "card", targetId, meta });

  /* ───────────── read ───────────── */
  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/board", async (request, reply) => {
    const g = await guard(request, reply, "board.view");
    if (!g) return;
    // One round for everything; assignees and links join through cards instead of waiting for card ids.
    const liveCard = (cardId: typeof cardAssignees.cardId | typeof cardLinks.cardId) =>
      inArray(cardId, db.select({ id: cards.id }).from(cards).where(and(eq(cards.boardId, g.board.id), isNull(cards.archivedAt))));
    const [columns, labels, rows, assignees, links, owners, siteMembersRows, github] = await Promise.all([
      db.select().from(boardColumns).where(eq(boardColumns.boardId, g.board.id)).orderBy(asc(boardColumns.position)),
      db.select().from(boardLabels).where(eq(boardLabels.boardId, g.board.id)),
      db
        .select({ card: cards, incident: { id: incidents.id, title: incidents.title, severity: incidents.severity, status: incidents.status } })
        .from(cards)
        .leftJoin(incidents, eq(incidents.id, cards.incidentId))
        .where(and(eq(cards.boardId, g.board.id), isNull(cards.archivedAt)))
        .orderBy(asc(cards.position)),
      db.select().from(cardAssignees).where(liveCard(cardAssignees.cardId)),
      db.select({ cardId: cardLinks.cardId, kind: cardLinks.kind, state: cardLinks.state, url: cardLinks.url, title: cardLinks.title }).from(cardLinks).where(liveCard(cardLinks.cardId)),
      // People who can be assigned: org owners + site members with board.edit or board.move.
      db.select({ userId: member.userId, name: user.name }).from(member).innerJoin(user, eq(user.id, member.userId)).where(and(eq(member.organizationId, g.site.organizationId), eq(member.role, "owner"))),
      db.select({ userId: siteMembers.userId, name: user.name, role: siteMembers.role }).from(siteMembers).innerJoin(user, eq(user.id, siteMembers.userId)).where(eq(siteMembers.siteId, g.access.siteId)),
      // Is GitHub connected on this site? The open card offers "Conectar GitHub" when it isn't.
      db.select({ id: integrations.id }).from(integrations).where(and(eq(integrations.provider, "github"), eq(integrations.siteId, g.access.siteId))).limit(1),
    ]);
    const canSeeCode = g.access.permissions.includes("code.view");
    const people = [...owners, ...siteMembersRows.filter((m) => m.role !== "viewer")].filter((p, i, arr) => arr.findIndex((x) => x.userId === p.userId) === i);

    return {
      site: { id: g.access.siteId, name: g.access.name },
      board: { prefix: g.board.prefix, claudeAutoCards: g.board.claudeAutoCards },
      github: { connected: github.length > 0, canConnect: g.access.permissions.includes("integrations.manage") },
      me: { userId: g.user.id, permissions: g.access.permissions },
      columns,
      labels,
      people: people.map((p) => ({ userId: p.userId, name: p.name })),
      cards: rows.map(({ card, incident }) => ({
        ...card,
        incident: incident?.id ? incident : null,
        assignees: assignees.filter((a) => a.cardId === card.id).map((a) => a.userId),
        // Branches, PRs and commits only for who may see code (code.view).
        links: canSeeCode ? links.filter((l) => l.cardId === card.id) : [],
      })),
    };
  });

  /* ───────────── cards ───────────── */
  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/board/cards", async (request, reply) => {
    const g = await guard(request, reply, "board.edit");
    if (!g) return;
    const body = z.object({ title: z.string().trim().min(1).max(200), columnId: z.string().uuid() }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    const [col] = await db.select().from(boardColumns).where(and(eq(boardColumns.id, body.data.columnId), eq(boardColumns.boardId, g.board.id)));
    if (!col) return reply.status(404).send({ error: "NOT_FOUND" });
    const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(cards).where(and(eq(cards.columnId, col.id), isNull(cards.archivedAt)));
    if (!canEnterColumn(col, n)) return reply.status(409).send({ error: "WIP_LIMIT", message: `${col.name} está no limite (${col.wipLimit}).` });

    const [last] = await db.select({ position: cards.position }).from(cards).where(eq(cards.columnId, col.id)).orderBy(sql`${cards.position} desc`).limit(1);
    // Atomic numbering: LOJA-1, LOJA-2…
    const [b] = await db.update(boards).set({ nextNumber: sql`${boards.nextNumber} + 1` }).where(eq(boards.id, g.board.id)).returning({ number: sql<number>`${boards.nextNumber} - 1` });
    const [card] = await db
      .insert(cards)
      .values({ boardId: g.board.id, columnId: col.id, number: b!.number, title: body.data.title, position: positionBetween(last?.position ?? null, null)!, createdBy: g.user.id })
      .returning();
    await log(g, "card.created", card!.id, { key: `${g.board.prefix}-${card!.number}` });
    return reply.status(201).send({ ...card, incident: null, assignees: [], links: [] });
  });

  app.patch<{ Params: { siteId: string; cardId: string } }>("/api/sites/:siteId/board/cards/:cardId", async (request, reply) => {
    const g = await guard(request, reply, "board.edit");
    if (!g) return;
    const body = cardPatch.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", issues: body.error.issues });
    const [card] = await db.select().from(cards).where(and(eq(cards.id, request.params.cardId), eq(cards.boardId, g.board.id)));
    if (!card) return reply.status(404).send({ error: "NOT_FOUND" });
    const { assignees, dueAt, ...rest } = body.data;
    if (Object.keys(rest).length || dueAt !== undefined) await db.update(cards).set({ ...rest, ...(dueAt !== undefined ? { dueAt: dueAt ? new Date(dueAt) : null } : {}) }).where(eq(cards.id, card.id));
    if (assignees) {
      await db.delete(cardAssignees).where(eq(cardAssignees.cardId, card.id));
      if (assignees.length) await db.insert(cardAssignees).values(assignees.map((userId) => ({ cardId: card.id, userId })));
    }
    await log(g, "card.updated", card.id, { fields: Object.keys(body.data) });
    return { ok: true };
  });

  app.post<{ Params: { siteId: string; cardId: string } }>("/api/sites/:siteId/board/cards/:cardId/move", async (request, reply) => {
    const g = await guard(request, reply, "board.move");
    if (!g) return;
    const body = z.object({ columnId: z.string().uuid(), beforeId: z.string().uuid().nullable(), afterId: z.string().uuid().nullable() }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    const [[card], cols] = await Promise.all([
      db.select().from(cards).where(and(eq(cards.id, request.params.cardId), eq(cards.boardId, g.board.id))),
      db.select().from(boardColumns).where(eq(boardColumns.boardId, g.board.id)),
    ]);
    const to = cols.find((c) => c.id === body.data.columnId);
    const from = cols.find((c) => c.id === card?.columnId);
    if (!card || !to || !from) return reply.status(404).send({ error: "NOT_FOUND" });

    // WIP count and both neighbours are independent reads: one round trip instead of three.
    const neighbour = async (id: string | null) => (id ? (await db.select({ position: cards.position }).from(cards).where(and(eq(cards.id, id), eq(cards.columnId, to.id))))[0]?.position ?? null : null);
    const [inTarget, before, after] = await Promise.all([
      to.id !== from.id ? db.select({ n: sql<number>`count(*)::int` }).from(cards).where(and(eq(cards.columnId, to.id), isNull(cards.archivedAt))) : Promise.resolve([{ n: 0 }]),
      neighbour(body.data.beforeId),
      neighbour(body.data.afterId),
    ]);
    if (to.id !== from.id && !canEnterColumn(to, inTarget[0]?.n ?? 0)) return reply.status(409).send({ error: "WIP_LIMIT", message: `${to.name} está no limite (${to.wipLimit}).` });

    let position = positionBetween(before, after);
    /** Other cards whose position changed (column renumbered): the browser updates its copy. */
    let renumbered: { id: string; position: number }[] = [];
    if (position === null) {
      // Gap exhausted: renumber the column, then place again.
      const colCards = await db.select({ id: cards.id }).from(cards).where(and(eq(cards.columnId, to.id), ne(cards.id, card.id))).orderBy(asc(cards.position));
      const pos = rebalance(colCards.length);
      await Promise.all(colCards.map((c, i) => db.update(cards).set({ position: pos[i]! }).where(eq(cards.id, c.id))));
      renumbered = colCards.map((c, i) => ({ id: c.id, position: pos[i]! }));
      const [b2, a2] = await Promise.all([neighbour(body.data.beforeId), neighbour(body.data.afterId)]);
      position = positionBetween(b2, a2) ?? (pos.at(-1) ?? 0) + 1024;
    }
    await db.update(cards).set({ columnId: to.id, position }).where(eq(cards.id, card.id));

    // Finishing an incident's card resolves it; pulling it back reopens.
    for (const e of effectsOfMove(card, from.kind as ColumnKind, to.kind as ColumnKind)) {
      await db
        .update(incidents)
        .set(e.type === "resolve_incident" ? { status: "resolved", resolvedAt: new Date() } : { status: "open", resolvedAt: null })
        .where(eq(incidents.id, e.incidentId));
      await db.insert(activityLog).values({
        organizationId: g.site.organizationId,
        siteId: g.access.siteId,
        actorId: g.user.id,
        action: e.type === "resolve_incident" ? "incident.resolved" : "incident.reopened",
        targetType: "incident",
        targetId: e.incidentId,
        meta: { viaCard: `${g.board.prefix}-${card.number}` },
      });
    }
    if (to.id !== from.id) {
      const action = to.kind === "done" && from.kind !== "done" ? "card.completed" : from.kind === "done" && to.kind !== "done" ? "card.reopened" : "card.moved";
      await log(g, action, card.id, { from: from.name, to: to.name });
    }
    return { position, renumbered };
  });

  app.post<{ Params: { siteId: string; cardId: string } }>("/api/sites/:siteId/board/cards/:cardId/archive", async (request, reply) => {
    const g = await guard(request, reply, "board.edit");
    if (!g) return;
    await db.update(cards).set({ archivedAt: new Date() }).where(and(eq(cards.id, request.params.cardId), eq(cards.boardId, g.board.id)));
    await log(g, "card.archived", request.params.cardId);
    return reply.status(204).send();
  });

  /** Archived cards (newest first). They are deleted for good ARCHIVE_DAYS after archiving (worker). */
  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/board/archived", async (request, reply) => {
    const g = await guard(request, reply, "board.view");
    if (!g) return;
    const rows = await db
      .select({ id: cards.id, number: cards.number, title: cards.title, dueAt: cards.dueAt, archivedAt: cards.archivedAt, column: boardColumns.name })
      .from(cards)
      .innerJoin(boardColumns, eq(boardColumns.id, cards.columnId))
      .where(and(eq(cards.boardId, g.board.id), isNotNull(cards.archivedAt)))
      .orderBy(desc(cards.archivedAt))
      .limit(200);
    return {
      canRestore: g.access.permissions.includes("board.edit"),
      days: ARCHIVE_DAYS,
      cards: rows.map((r) => ({
        id: r.id,
        key: `${g.board.prefix}-${r.number}`,
        title: r.title,
        column: r.column,
        dueAt: r.dueAt?.toISOString() ?? null,
        archivedAt: r.archivedAt!.toISOString(),
        deleteAt: new Date(r.archivedAt!.getTime() + ARCHIVE_DAYS * 86_400_000).toISOString(),
      })),
    };
  });

  /** Back to its column, at the bottom. */
  app.post<{ Params: { siteId: string; cardId: string } }>("/api/sites/:siteId/board/cards/:cardId/restore", async (request, reply) => {
    const g = await guard(request, reply, "board.edit");
    if (!g) return;
    const [card] = await db
      .select()
      .from(cards)
      .where(and(eq(cards.id, request.params.cardId), eq(cards.boardId, g.board.id), isNotNull(cards.archivedAt)));
    if (!card) return reply.status(404).send({ error: "NOT_FOUND" });
    const [{ max } = { max: 0 }] = await db
      .select({ max: sql<number>`coalesce(max(${cards.position}), 0)::float` })
      .from(cards)
      .where(and(eq(cards.columnId, card.columnId), isNull(cards.archivedAt)));
    await db.update(cards).set({ archivedAt: null, position: max + 1024 }).where(eq(cards.id, card.id));
    await log(g, "card.restored", card.id);
    return { ok: true };
  });

  /* ───────────── board settings (board.manage) ───────────── */
  const columnsBody = z.object({
    columns: z
      .array(z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(1).max(40), kind: z.enum(["backlog", "todo", "doing", "review", "done"]), wipLimit: z.number().int().min(1).max(50).nullable() }))
      .min(2)
      .max(12),
    claudeAutoCards: z.enum(["off", "critical", "warning"]),
    /** Card code (TARC → TARC-12); optional, unchanged when missing. */
    prefix: z.string().max(20).optional(),
  });

  app.put<{ Params: { siteId: string } }>("/api/sites/:siteId/board/settings", async (request, reply) => {
    const g = await guard(request, reply, "board.manage");
    if (!g) return;
    const body = columnsBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", issues: body.error.issues });
    if (!body.data.columns.some((c) => c.kind === "done")) return reply.status(400).send({ error: "INVALID", message: "O quadro precisa de uma coluna do tipo Concluído." });
    // New card code: valid, and not the code of another board in the same account (TARC-3 must say which store).
    let newPrefix: string | null = null;
    if (body.data.prefix !== undefined) {
      const p = checkPrefix(body.data.prefix);
      if (!p.ok) return reply.status(400).send({ error: "INVALID_PREFIX", message: p.error });
      if (p.prefix !== g.board.prefix) {
        const [taken] = await db
          .select({ name: sites.name })
          .from(boards)
          .innerJoin(sites, eq(sites.id, boards.siteId))
          .where(and(eq(sites.organizationId, g.site.organizationId), eq(boards.prefix, p.prefix), ne(boards.id, g.board.id)));
        if (taken) return reply.status(409).send({ error: "PREFIX_TAKEN", message: `${p.prefix} já é o código de ${taken.name}. Escolha outro.` });
        newPrefix = p.prefix;
      }
    }
    const existing = await db.select().from(boardColumns).where(eq(boardColumns.boardId, g.board.id));
    const keep = new Set(body.data.columns.map((c) => c.id).filter(Boolean));
    for (const removed of existing.filter((c) => !keep.has(c.id))) {
      const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(cards).where(and(eq(cards.columnId, removed.id), isNull(cards.archivedAt)));
      if (n) return reply.status(409).send({ error: "COLUMN_NOT_EMPTY", message: `Mova os cartões de "${removed.name}" antes de removê-la.` });
    }
    const pos = rebalance(body.data.columns.length);
    await db.transaction(async (tx) => {
      const ids: string[] = [];
      for (const [i, c] of body.data.columns.entries()) {
        if (c.id && existing.some((e) => e.id === c.id)) {
          await tx.update(boardColumns).set({ name: c.name, kind: c.kind, wipLimit: c.wipLimit, position: pos[i]! }).where(eq(boardColumns.id, c.id));
          ids.push(c.id);
        } else {
          const [row] = await tx.insert(boardColumns).values({ boardId: g.board.id, name: c.name, kind: c.kind, wipLimit: c.wipLimit, position: pos[i]! }).returning({ id: boardColumns.id });
          ids.push(row!.id);
        }
      }
      // Archived cards of a removed column move to the first column (restoring them lands there).
      const removedIds = existing.filter((c) => !keep.has(c.id)).map((c) => c.id);
      if (removedIds.length) {
        await tx.update(cards).set({ columnId: ids[0]! }).where(and(inArray(cards.columnId, removedIds), isNotNull(cards.archivedAt)));
        await tx.delete(boardColumns).where(inArray(boardColumns.id, removedIds));
      }
      await tx
        .update(boards)
        .set({
          claudeAutoCards: body.data.claudeAutoCards,
          ...(newPrefix ? { prefix: newPrefix, prefixHistory: renamePrefixHistory(g.board.prefixHistory, g.board.prefix, newPrefix) } : {}),
        })
        .where(eq(boards.id, g.board.id));
    });
    await log(g, "board.settings_changed", g.board.id, newPrefix ? { prefix: { from: g.board.prefix, to: newPrefix } } : undefined);
    return { ok: true };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/board/labels", async (request, reply) => {
    const g = await guard(request, reply, "board.manage");
    if (!g) return;
    const body = z.object({ name: z.string().trim().min(1).max(30), color: z.enum(Object.keys(LABEL_COLORS) as [keyof typeof LABEL_COLORS, ...(keyof typeof LABEL_COLORS)[]]) }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    const [label] = await db.insert(boardLabels).values({ boardId: g.board.id, ...body.data }).onConflictDoNothing().returning();
    return reply.status(201).send(label ?? { error: "EXISTS" });
  });
}
