import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { ALL_PERMISSIONS, effectivePermissions, type Permission } from "@aero/permissions";
import { DEFAULT_PREF } from "@aero/notify";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";

const { sites, siteMembers, member, notificationPrefs } = schema;

export interface SiteAccess {
  siteId: string;
  name: string;
  /** Stable short name inside the organization (e.g. "loja"). */
  slug: string;
  url: string | null;
  /** Organization that owns the site (saves a lookup in every guarded route). */
  organizationId: string;
  isOrgOwner: boolean;
  permissions: Permission[];
}

/**
 * RAM copy of each person's access (this API process only), so most requests skip the database.
 * Security: every route that changes access calls invalidateAccess() (member added/changed/removed,
 * invite accepted, site created), and copies expire after ACCESS_TTL_MS as a backstop. Only the
 * server keeps it; permissions are still checked on every request, against this copy.
 */
export const ACCESS_TTL_MS = 30_000;
const accessCache = new Map<string, { at: number; value: Promise<SiteAccess[]> }>();

/** Forget cached access: one person, or everyone (any change that may affect several people). */
export function invalidateAccess(userId?: string) {
  if (userId) accessCache.delete(userId);
  else accessCache.clear();
}

/** Every site the user can see, with their effective permissions on it. */
export function accessFor(db: Db, userId: string, now = Date.now()): Promise<SiteAccess[]> {
  const hit = accessCache.get(userId);
  if (hit && now - hit.at < ACCESS_TTL_MS) return hit.value;
  const value = loadAccess(db, userId);
  accessCache.set(userId, { at: now, value });
  // A failed lookup is not remembered.
  value.catch(() => accessCache.get(userId)?.value === value && accessCache.delete(userId));
  if (accessCache.size > 5000) accessCache.delete(accessCache.keys().next().value!);
  return value;
}

/** One round trip: sites of organizations the user owns + sites where they are a member. */
async function loadAccess(db: Db, userId: string): Promise<SiteAccess[]> {
  const owned = db
    .select({ id: member.organizationId })
    .from(member)
    .where(and(eq(member.userId, userId), eq(member.role, "owner")));
  const rows = await db
    .select({ s: sites, m: siteMembers, isOrgOwner: sql<boolean>`${sites.organizationId} in (${owned})` })
    .from(sites)
    .leftJoin(siteMembers, and(eq(siteMembers.siteId, sites.id), eq(siteMembers.userId, userId)))
    .where(or(inArray(sites.organizationId, owned), isNotNull(siteMembers.id)));
  return rows
    .map(({ s, m, isOrgOwner }) => {
      const permissions = isOrgOwner ? [...ALL_PERMISSIONS] : m ? [...effectivePermissions({ role: m.role, grants: m.grants as Permission[], revokes: m.revokes as Permission[] })] : [];
      return { siteId: s.id, name: s.name, slug: s.slug, url: s.url, organizationId: s.organizationId, isOrgOwner: !!isOrgOwner, permissions };
    })
    .filter((a) => a.permissions.includes("site.view"))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

const prefBody = z.object({
  siteId: z.string().uuid(),
  push: z.boolean(),
  minSeverity: z.enum(["info", "warning", "critical"]),
  emailDigest: z.enum(["off", "daily", "weekly"]),
});

export function registerMeRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  app.get("/api/me/access", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    return { userId: u.id, name: u.name, sites: await accessFor(db, u.id) };
  });

  // Preferences only for sites where the person may receive notifications.
  app.get("/api/me/notifications", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const access = (await accessFor(db, u.id)).filter((a) => a.permissions.includes("notifications.receive"));
    const saved = access.length
      ? await db
          .select()
          .from(notificationPrefs)
          .where(
            and(
              eq(notificationPrefs.userId, u.id),
              inArray(
                notificationPrefs.siteId,
                access.map((a) => a.siteId),
              ),
            ),
          )
      : [];
    return access.map((a) => {
      const p = saved.find((s) => s.siteId === a.siteId);
      return { siteId: a.siteId, name: a.name, push: p?.push ?? DEFAULT_PREF.push, minSeverity: p?.minSeverity ?? DEFAULT_PREF.minSeverity, emailDigest: p?.emailDigest ?? DEFAULT_PREF.emailDigest };
    });
  });

  app.put("/api/me/notifications", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = prefBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", issues: body.error.issues });
    const access = (await accessFor(db, u.id)).find((a) => a.siteId === body.data.siteId);
    if (!access?.permissions.includes("notifications.receive")) return reply.status(404).send({ error: "NOT_FOUND" });
    const { siteId, ...prefs } = body.data;
    await db
      .insert(notificationPrefs)
      .values({ userId: u.id, siteId, ...prefs })
      .onConflictDoUpdate({ target: [notificationPrefs.userId, notificationPrefs.siteId], set: prefs });
    return { ok: true };
  });
}
