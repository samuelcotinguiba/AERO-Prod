import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { DEFAULT_COLUMNS, makePrefix, rebalance } from "@aero/board";
import { ALL_PERMISSIONS, can, checkInvite, effectivePermissions, ROLES, type Actor, type Permission, type Role } from "@aero/permissions";
import type { Auth } from "../auth";
import { checkAccept, hashInviteToken, inviteExpiry, INVITE_TTL_HOURS, maskEmail, newInviteToken, normalizeEmail, type InviteTtl } from "../invites";
import { sendMail } from "@aero/notify/mailer";
import { sessionHelpers } from "../session";
import { invalidateAccess } from "./me";

const { sites, siteMembers, siteInvitations, member, user, activityLog, notificationPrefs, boards, boardColumns } = schema;

const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const permissionList = z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])).max(ALL_PERMISSIONS.length);
const accessBody = z.object({
  role: z.enum(["owner", "developer", "operator", "viewer"]),
  grants: permissionList.default([]),
  revokes: permissionList.default([]),
});
const inviteBody = accessBody.extend({
  email: z.string().email().max(320),
  ttl: z.enum(Object.keys(INVITE_TTL_HOURS) as [InviteTtl, ...InviteTtl[]]).default("7d"),
});

export function registerSiteRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  /* ───────────── helpers ───────────── */
  const { sessionUser, requireUser } = sessionHelpers(auth);

  /** Builds the permission actor for one site: org owner, or the site membership. */
  async function actorForSite(userId: string, siteId: string): Promise<{ actor: Actor; site: typeof sites.$inferSelect } | null> {
    const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
    if (!site) return null;
    const [owner] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.organizationId, site.organizationId), eq(member.userId, userId), eq(member.role, "owner")));
    const [m] = await db
      .select()
      .from(siteMembers)
      .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.userId, userId)));
    const actor: Actor = {
      isOrgOwner: !!owner,
      sites: m ? { [siteId]: { role: m.role, grants: m.grants as Permission[], revokes: m.revokes as Permission[] } } : {},
    };
    return { actor, site };
  }

  async function log(entry: typeof activityLog.$inferInsert) {
    await db.insert(activityLog).values(entry);
  }

  async function guard(request: FastifyRequest, reply: FastifyReply, siteId: string, perm: Permission) {
    const u = await requireUser(request, reply);
    if (!u) return null;
    const ctx = await actorForSite(u.id, siteId);
    if (!ctx || !can(ctx.actor, siteId, perm)) {
      // 404 instead of 403 so people can't probe which sites exist.
      reply.status(404).send({ error: "NOT_FOUND" });
      return null;
    }
    return { user: u, ...ctx };
  }

  async function sendInviteMail(opts: { to: string; token: string; siteName: string; inviter: string; role: Role; expiresAt: Date }) {
    const url = `${appUrl}/convite/${opts.token}`;
    await sendMail({
      to: opts.to,
      subject: `${opts.inviter} te convidou para cuidar de ${opts.siteName}`,
      text: `${opts.inviter} te convidou para o site "${opts.siteName}" no Aero como ${ROLES[opts.role].label}.\n\nAceite pelo link (vale até ${opts.expiresAt.toLocaleString("pt-BR")}):\n${url}\n\nEntre com este mesmo e-mail (${opts.to}) para aceitar.`,
    });
  }

  /* ───────────── sites ───────────── */

  // Sites I can see: every site of orgs I own + sites I'm a member of.
  app.get("/api/sites", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const ownedOrgs = db
      .select({ id: member.organizationId })
      .from(member)
      .where(and(eq(member.userId, u.id), eq(member.role, "owner")));
    const memberSites = db.select({ id: siteMembers.siteId }).from(siteMembers).where(eq(siteMembers.userId, u.id));
    const rows = await db
      .select({
        id: sites.id,
        name: sites.name,
        url: sites.url,
        organizationId: sites.organizationId,
        members: sql<number>`(select count(*)::int from ${siteMembers} where ${siteMembers.siteId} = ${sites.id})`,
        myRole: sql<Role | null>`(select ${siteMembers.role} from ${siteMembers} where ${siteMembers.siteId} = ${sites.id} and ${siteMembers.userId} = ${u.id})`,
      })
      .from(sites)
      .where(sql`${sites.organizationId} in ${ownedOrgs} or ${sites.id} in ${memberSites}`);
    const owned = new Set((await ownedOrgs).map((o) => o.id));
    return rows.map((r) => ({ ...r, myRole: owned.has(r.organizationId) ? ("owner" as const) : r.myRole, isOrgOwner: owned.has(r.organizationId) }));
  });

  app.post("/api/sites", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = z.object({ name: z.string().trim().min(2).max(60), url: z.string().url().optional() }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", issues: body.error.issues });
    const [org] = await db
      .select({ id: member.organizationId })
      .from(member)
      .where(and(eq(member.userId, u.id), eq(member.role, "owner")));
    if (!org) return reply.status(403).send({ error: "NO_ORGANIZATION" });
    const slug = body.data.name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const [site] = await db
      .insert(sites)
      .values({ organizationId: org.id, name: body.data.name, slug: `${slug}-${Math.random().toString(36).slice(2, 6)}`, url: body.data.url, createdBy: u.id })
      .returning();
    invalidateAccess(u.id); // the new site shows up at once
    // Every site is also a project: it gets its development board with the default columns.
    const [board] = await db
      .insert(boards)
      .values({ siteId: site!.id, prefix: makePrefix(body.data.name) })
      .returning({ id: boards.id });
    const positions = rebalance(DEFAULT_COLUMNS.length);
    await db.insert(boardColumns).values(DEFAULT_COLUMNS.map((c, i) => ({ boardId: board!.id, name: c.name, kind: c.kind, wipLimit: c.wipLimit, position: positions[i]! })));
    await log({ organizationId: org.id, siteId: site!.id, actorId: u.id, action: "site.created", targetType: "site", targetId: site!.id });
    return reply.status(201).send(site);
  });

  /* ───────────── members & invites of a site ───────────── */

  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/members", async (request, reply) => {
    const g = await guard(request, reply, request.params.siteId, "site.view");
    if (!g) return;
    const members = await db
      .select({
        id: siteMembers.id,
        userId: siteMembers.userId,
        name: user.name,
        email: user.email,
        image: user.image,
        role: siteMembers.role,
        grants: siteMembers.grants,
        revokes: siteMembers.revokes,
        createdAt: siteMembers.createdAt,
      })
      .from(siteMembers)
      .innerJoin(user, eq(user.id, siteMembers.userId))
      .where(eq(siteMembers.siteId, g.site.id));
    const canManage = can(g.actor, g.site.id, "members.invite");
    const invites = canManage
      ? await db
          .select({
            id: siteInvitations.id,
            email: siteInvitations.email,
            role: siteInvitations.role,
            grants: siteInvitations.grants,
            revokes: siteInvitations.revokes,
            status: siteInvitations.status,
            expiresAt: siteInvitations.expiresAt,
            createdAt: siteInvitations.createdAt,
          })
          .from(siteInvitations)
          .where(and(eq(siteInvitations.siteId, g.site.id), inArray(siteInvitations.status, ["pending", "expired"])))
      : [];
    return {
      site: { id: g.site.id, name: g.site.name, url: g.site.url },
      me: {
        userId: g.user.id,
        permissions: g.actor.isOrgOwner ? ALL_PERMISSIONS : [...effectivePermissions(g.actor.sites[g.site.id] ?? { role: "viewer", revokes: ["site.view"] })],
        isOrgOwner: !!g.actor.isOrgOwner,
      },
      members: members.map((m) => ({ ...m, email: canManage || m.userId === g.user.id ? m.email : maskEmail(m.email) })),
      invites: invites.map((i) => ({ ...i, status: i.status === "pending" && i.expiresAt <= new Date() ? "expired" : i.status })),
    };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/invitations", async (request, reply) => {
    const g = await guard(request, reply, request.params.siteId, "members.invite");
    if (!g) return;
    const body = inviteBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", issues: body.error.issues });
    const { email: rawEmail, role, grants, revokes, ttl } = body.data;
    const check = checkInvite(g.actor, g.site.id, { role, grants, revokes });
    if (!check.ok) return reply.status(403).send({ error: "FORBIDDEN", message: check.reason });

    const email = normalizeEmail(rawEmail);
    const [already] = await db
      .select({ id: siteMembers.id })
      .from(siteMembers)
      .innerJoin(user, eq(user.id, siteMembers.userId))
      .where(and(eq(siteMembers.siteId, g.site.id), eq(sql`lower(${user.email})`, email)));
    if (already) return reply.status(409).send({ error: "ALREADY_MEMBER", message: "Essa pessoa já tem acesso a este site." });

    // Re-inviting the same e-mail replaces the previous pending invite.
    await db
      .update(siteInvitations)
      .set({ status: "revoked" })
      .where(and(eq(siteInvitations.siteId, g.site.id), eq(siteInvitations.email, email), eq(siteInvitations.status, "pending")));

    const { token, hash } = newInviteToken();
    const expiresAt = inviteExpiry(ttl);
    const [invite] = await db
      .insert(siteInvitations)
      .values({ siteId: g.site.id, email, role, grants, revokes, tokenHash: hash, invitedBy: g.user.id, expiresAt })
      .returning({ id: siteInvitations.id });
    await sendInviteMail({ to: email, token, siteName: g.site.name, inviter: g.user.name, role, expiresAt });
    await log({ organizationId: g.site.organizationId, siteId: g.site.id, actorId: g.user.id, action: "member.invited", targetType: "invitation", targetId: invite!.id, meta: { email, role } });
    return reply.status(201).send({ id: invite!.id, expiresAt });
  });

  app.post<{ Params: { siteId: string; inviteId: string } }>("/api/sites/:siteId/invitations/:inviteId/resend", async (request, reply) => {
    const g = await guard(request, reply, request.params.siteId, "members.invite");
    if (!g) return;
    const ttl = z.object({ ttl: z.enum(Object.keys(INVITE_TTL_HOURS) as [InviteTtl, ...InviteTtl[]]).default("7d") }).parse(request.body ?? {}).ttl;
    const [inv] = await db
      .select()
      .from(siteInvitations)
      .where(and(eq(siteInvitations.id, request.params.inviteId), eq(siteInvitations.siteId, g.site.id)));
    if (!inv || inv.status === "accepted" || inv.status === "revoked") return reply.status(404).send({ error: "NOT_FOUND" });
    const { token, hash } = newInviteToken(); // old link stops working
    const expiresAt = inviteExpiry(ttl);
    await db.update(siteInvitations).set({ tokenHash: hash, expiresAt, status: "pending" }).where(eq(siteInvitations.id, inv.id));
    await sendInviteMail({ to: inv.email, token, siteName: g.site.name, inviter: g.user.name, role: inv.role, expiresAt });
    await log({ organizationId: g.site.organizationId, siteId: g.site.id, actorId: g.user.id, action: "member.invite_resent", targetType: "invitation", targetId: inv.id });
    return { expiresAt };
  });

  app.delete<{ Params: { siteId: string; inviteId: string } }>("/api/sites/:siteId/invitations/:inviteId", async (request, reply) => {
    const g = await guard(request, reply, request.params.siteId, "members.invite");
    if (!g) return;
    await db
      .update(siteInvitations)
      .set({ status: "revoked" })
      .where(and(eq(siteInvitations.id, request.params.inviteId), eq(siteInvitations.siteId, g.site.id)));
    await log({ organizationId: g.site.organizationId, siteId: g.site.id, actorId: g.user.id, action: "member.invite_revoked", targetType: "invitation", targetId: request.params.inviteId });
    return reply.status(204).send();
  });

  app.patch<{ Params: { siteId: string; memberId: string } }>("/api/sites/:siteId/members/:memberId", async (request, reply) => {
    const g = await guard(request, reply, request.params.siteId, "members.invite");
    if (!g) return;
    const body = accessBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", issues: body.error.issues });
    const [target] = await db
      .select()
      .from(siteMembers)
      .where(and(eq(siteMembers.id, request.params.memberId), eq(siteMembers.siteId, g.site.id)));
    if (!target) return reply.status(404).send({ error: "NOT_FOUND" });
    if (target.userId === g.user.id && !g.actor.isOrgOwner) return reply.status(403).send({ error: "FORBIDDEN", message: "Você não pode mudar o próprio acesso." });
    if (target.role === "owner" && !g.actor.isOrgOwner && g.actor.sites[g.site.id]?.role !== "owner")
      return reply.status(403).send({ error: "FORBIDDEN", message: "Só donos podem alterar outro dono." });
    const check = checkInvite(g.actor, g.site.id, body.data);
    if (!check.ok) return reply.status(403).send({ error: "FORBIDDEN", message: check.reason });
    await db.update(siteMembers).set(body.data).where(eq(siteMembers.id, target.id));
    invalidateAccess(target.userId); // new permissions apply on their next request
    await log({ organizationId: g.site.organizationId, siteId: g.site.id, actorId: g.user.id, action: "member.access_changed", targetType: "user", targetId: target.userId, meta: body.data });
    return { ok: true };
  });

  app.delete<{ Params: { siteId: string; memberId: string } }>("/api/sites/:siteId/members/:memberId", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const [target] = await db
      .select()
      .from(siteMembers)
      .where(and(eq(siteMembers.id, request.params.memberId), eq(siteMembers.siteId, request.params.siteId)));
    if (!target) return reply.status(404).send({ error: "NOT_FOUND" });
    // Anyone may leave; removing someone else needs members.invite.
    const g = target.userId === u.id ? await guard(request, reply, request.params.siteId, "site.view") : await guard(request, reply, request.params.siteId, "members.invite");
    if (!g) return;
    if (target.role === "owner" && target.userId !== u.id && !g.actor.isOrgOwner && g.actor.sites[g.site.id]?.role !== "owner")
      return reply.status(403).send({ error: "FORBIDDEN", message: "Só donos podem remover outro dono." });
    await db.delete(siteMembers).where(eq(siteMembers.id, target.id));
    invalidateAccess(target.userId); // removed = no access from the next request on
    await db.delete(notificationPrefs).where(and(eq(notificationPrefs.siteId, g.site.id), eq(notificationPrefs.userId, target.userId)));
    await log({
      organizationId: g.site.organizationId,
      siteId: g.site.id,
      actorId: u.id,
      action: target.userId === u.id ? "member.left" : "member.removed",
      targetType: "user",
      targetId: target.userId,
    });
    return reply.status(204).send();
  });

  /* ───────────── accepting an invite (by token) ───────────── */

  async function findInvite(token: string) {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return undefined;
    const [row] = await db
      .select({ inv: siteInvitations, siteName: sites.name, organizationId: sites.organizationId, inviterName: user.name })
      .from(siteInvitations)
      .innerJoin(sites, eq(sites.id, siteInvitations.siteId))
      .innerJoin(user, eq(user.id, siteInvitations.invitedBy))
      .where(eq(siteInvitations.tokenHash, hashInviteToken(token)));
    return row;
  }

  // Public preview: enough to decide, never the full e-mail.
  app.get<{ Params: { token: string } }>("/api/invitations/:token", async (request, reply) => {
    const row = await findInvite(request.params.token);
    if (!row) return reply.status(404).send({ error: "NOT_FOUND" });
    const u = await sessionUser(request);
    const verdict = u ? checkAccept(row.inv, u) : null;
    const expired = row.inv.expiresAt <= new Date();
    return {
      siteName: row.siteName,
      inviterName: row.inviterName,
      role: row.inv.role,
      permissions: [...effectivePermissions({ role: row.inv.role, grants: row.inv.grants as Permission[], revokes: row.inv.revokes as Permission[] })],
      emailHint: maskEmail(row.inv.email),
      status: row.inv.status === "pending" && expired ? "expired" : row.inv.status,
      expiresAt: row.inv.expiresAt,
      signedInAs: u ? u.email : null,
      canAccept: verdict?.ok ?? false,
      blocker: verdict && !verdict.ok ? verdict.code : null,
    };
  });

  app.post<{ Params: { token: string } }>("/api/invitations/:token/accept", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const row = await findInvite(request.params.token);
    const verdict = checkAccept(row?.inv, u);
    if (!verdict.ok) return reply.status(verdict.code === "NOT_FOUND" ? 404 : 403).send({ error: verdict.code });
    const { inv, organizationId } = row!;

    await db.transaction(async (tx) => {
      // Join the organization as a plain member (sites decide what they actually see).
      const [m] = await tx
        .select({ id: member.id })
        .from(member)
        .where(and(eq(member.organizationId, organizationId), eq(member.userId, u.id)));
      if (!m) await tx.insert(member).values({ id: crypto.randomUUID(), organizationId, userId: u.id, role: "member" });
      await tx
        .insert(siteMembers)
        .values({ siteId: inv.siteId, userId: u.id, role: inv.role, grants: inv.grants, revokes: inv.revokes, invitedBy: inv.invitedBy })
        .onConflictDoUpdate({ target: [siteMembers.siteId, siteMembers.userId], set: { role: inv.role, grants: inv.grants, revokes: inv.revokes } });
      await tx.insert(notificationPrefs).values({ userId: u.id, siteId: inv.siteId }).onConflictDoNothing();
      await tx.update(siteInvitations).set({ status: "accepted" }).where(eq(siteInvitations.id, inv.id));
      await tx.insert(activityLog).values({ organizationId, siteId: inv.siteId, actorId: u.id, action: "member.joined", targetType: "user", targetId: u.id, meta: { role: inv.role } });
    });
    invalidateAccess(u.id);
    return { siteId: inv.siteId };
  });
}
