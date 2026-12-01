// Sites & sharing: invite friends to a site (group of resources) with a role + fine-tuning.
import { boolean, index, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "./auth";
import { resources, severity } from "./platform";

export const siteRole = pgEnum("site_role", ["owner", "developer", "operator", "viewer"]);
export const inviteStatus = pgEnum("invite_status", ["pending", "accepted", "revoked", "expired"]);
export const digestFrequency = pgEnum("digest_frequency", ["off", "daily", "weekly"]);

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/** A site = a named group of resources across providers ("Loja do João"). The unit of sharing. */
export const sites = pgTable(
  "sites",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text().notNull(),
    slug: text().notNull(),
    url: text(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.slug)],
);

/** Many-to-many: a resource (e.g. a shared Cloudflare zone) can belong to more than one site. */
export const siteResources = pgTable(
  "site_resources",
  {
    siteId: uuid()
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    resourceId: uuid()
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.resourceId] }), index().on(t.resourceId)],
);

/** effective permissions = role ∪ grants − revokes (see @aero/permissions). */
export const siteMembers = pgTable(
  "site_members",
  {
    id: uuid().primaryKey().defaultRandom(),
    siteId: uuid()
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: siteRole().notNull(),
    grants: jsonb().$type<string[]>().notNull().default([]),
    revokes: jsonb().$type<string[]>().notNull().default([]),
    invitedBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.siteId, t.userId), index().on(t.userId)],
);

/** Only a hash of the invite token is stored; the raw token travels once, in the e-mail link. */
export const siteInvitations = pgTable(
  "site_invitations",
  {
    id: uuid().primaryKey().defaultRandom(),
    siteId: uuid()
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    email: text().notNull(),
    role: siteRole().notNull(),
    grants: jsonb().$type<string[]>().notNull().default([]),
    revokes: jsonb().$type<string[]>().notNull().default([]),
    tokenHash: text().notNull().unique(),
    status: inviteStatus().notNull().default("pending"),
    invitedBy: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.email)],
);

/** Append-only audit trail: who did what, on which site. */
export const activityLog = pgTable(
  "activity_log",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    siteId: uuid().references(() => sites.id, { onDelete: "set null" }),
    actorId: text().references(() => user.id, { onDelete: "set null" }),
    /** "incident.resolved", "action.approved", "member.invited", "integration.updated"... */
    action: text().notNull(),
    targetType: text(),
    targetId: text(),
    meta: jsonb(),
    ts: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.siteId, t.ts.desc()), index().on(t.organizationId, t.ts.desc())],
);

/** Per user, per site: what reaches them. Push only for sites they can see (enforced on fan-out). */
export const notificationPrefs = pgTable(
  "notification_prefs",
  {
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    siteId: uuid()
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    minSeverity: severity().notNull().default("warning"),
    push: boolean().notNull().default(true),
    emailDigest: digestFrequency().notNull().default("weekly"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.siteId] })],
);
