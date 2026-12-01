/**
 * Maintenance windows per site (rules in @aero/notify/maintenance):
 *  - GET    /api/sites/:siteId/maintenance        active and upcoming windows + the last few (incidents.view);
 *  - POST   /api/sites/:siteId/maintenance        { minutes } from now, or { startsAt, endsAt }, + reason (incidents.manage);
 *  - DELETE /api/sites/:siteId/maintenance/:id    end it now (active) or cancel it (upcoming) (incidents.manage);
 *  - GET    /api/me/maintenance                   windows active now on the sites the person sees (overview).
 */
import { and, desc, eq, gt, inArray, lte } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { QUICK_MINUTES, checkWindow } from "@aero/notify/maintenance";
import type { Permission } from "@aero/permissions";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { accessFor } from "./me";

const { maintenanceWindows, activityLog, user } = schema;

const createBody = z
  .object({
    minutes: z.number().int().min(5).max(7 * 24 * 60).optional(),
    startsAt: z.string().datetime({ offset: true }).optional(),
    endsAt: z.string().datetime({ offset: true }).optional(),
    reason: z.string().trim().max(140).optional(),
  })
  .strict()
  .refine((b) => b.minutes !== undefined || b.endsAt !== undefined, "Escolha a duração ou o fim.");

export function registerMaintenanceRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  async function guard(request: FastifyRequest<{ Params: { siteId: string } }>, reply: FastifyReply, perm: Permission) {
    const u = await requireUser(request, reply);
    if (!u) return null;
    const access = (await accessFor(db, u.id)).find((a) => a.siteId === request.params.siteId);
    if (!access?.permissions.includes(perm)) {
      reply.status(access ? 403 : 404).send({ error: access ? "FORBIDDEN" : "NOT_FOUND", message: access ? "Só quem gerencia os incidentes deste site pode marcar manutenção." : undefined });
      return null;
    }
    return { user: u, access };
  }

  const view = (w: typeof maintenanceWindows.$inferSelect & { by?: string | null }, now: Date) => ({
    id: w.id,
    startsAt: w.startsAt.toISOString(),
    endsAt: w.endsAt.toISOString(),
    reason: w.reason,
    by: w.by ?? null,
    state: w.endsAt <= now ? ("done" as const) : w.startsAt <= now ? ("active" as const) : ("scheduled" as const),
  });

  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/maintenance", async (request, reply) => {
    const g = await guard(request, reply, "incidents.view");
    if (!g) return;
    const now = new Date();
    const rows = await db
      .select({ w: maintenanceWindows, by: user.name })
      .from(maintenanceWindows)
      .leftJoin(user, eq(user.id, maintenanceWindows.createdBy))
      .where(eq(maintenanceWindows.siteId, g.access.siteId))
      .orderBy(desc(maintenanceWindows.endsAt))
      .limit(20);
    const all = rows.map((r) => view({ ...r.w, by: r.by }, now));
    return {
      canManage: g.access.permissions.includes("incidents.manage"),
      quick: QUICK_MINUTES,
      windows: [...all.filter((w) => w.state !== "done").sort((a, b) => a.startsAt.localeCompare(b.startsAt)), ...all.filter((w) => w.state === "done").slice(0, 3)],
    };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/maintenance", async (request, reply) => {
    const g = await guard(request, reply, "incidents.manage");
    if (!g) return;
    const body = createBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message ?? "Dados inválidos." });
    const now = new Date();
    const start = body.data.startsAt ? new Date(body.data.startsAt) : now;
    const end = body.data.endsAt ? new Date(body.data.endsAt) : new Date(start.getTime() + body.data.minutes! * 60_000);
    const w = checkWindow(start, end, now);
    if (!w.ok) return reply.status(400).send({ error: "INVALID", message: w.error });
    const [row] = await db
      .insert(maintenanceWindows)
      .values({ organizationId: g.access.organizationId, siteId: g.access.siteId, startsAt: w.startsAt, endsAt: w.endsAt, reason: body.data.reason || null, createdBy: g.user.id })
      .returning();
    await db.insert(activityLog).values({
      organizationId: g.access.organizationId,
      siteId: g.access.siteId,
      actorId: g.user.id,
      action: "maintenance.created",
      targetType: "site",
      targetId: g.access.siteId,
      meta: { startsAt: w.startsAt.toISOString(), endsAt: w.endsAt.toISOString(), reason: body.data.reason ?? null },
    });
    return reply.status(201).send(view(row!, now));
  });

  app.delete<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/maintenance/:id", async (request, reply) => {
    const g = await guard(request, reply, "incidents.manage");
    if (!g) return;
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.status(404).send({ error: "NOT_FOUND" });
    const now = new Date();
    const [w] = await db.select().from(maintenanceWindows).where(and(eq(maintenanceWindows.id, request.params.id), eq(maintenanceWindows.siteId, g.access.siteId)));
    if (!w || w.endsAt <= now) return reply.status(404).send({ error: "NOT_FOUND" });
    // Active: ends now (history keeps it). Upcoming: removed.
    if (w.startsAt <= now) await db.update(maintenanceWindows).set({ endsAt: now }).where(eq(maintenanceWindows.id, w.id));
    else await db.delete(maintenanceWindows).where(eq(maintenanceWindows.id, w.id));
    await db.insert(activityLog).values({
      organizationId: g.access.organizationId,
      siteId: g.access.siteId,
      actorId: g.user.id,
      action: w.startsAt <= now ? "maintenance.ended" : "maintenance.cancelled",
      targetType: "site",
      targetId: g.access.siteId,
    });
    return { ok: true };
  });

  app.get("/api/me/maintenance", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const access = (await accessFor(db, u.id)).filter((a) => a.permissions.includes("incidents.view"));
    if (!access.length) return { active: [] };
    const now = new Date();
    const rows = await db
      .select()
      .from(maintenanceWindows)
      .where(and(inArray(maintenanceWindows.siteId, access.map((a) => a.siteId)), lte(maintenanceWindows.startsAt, now), gt(maintenanceWindows.endsAt, now)));
    const name = new Map(access.map((a) => [a.siteId, a.name]));
    return { active: rows.map((w) => ({ siteId: w.siteId, site: name.get(w.siteId) ?? "", endsAt: w.endsAt.toISOString(), reason: w.reason })) };
  });
}
