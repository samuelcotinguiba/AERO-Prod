/**
 * Glue between the database and @aero/notify's pure rules:
 *  - notifyIncident: push fan-out for one incident, only to people who may and want to hear it;
 *  - runDigest: daily / weekly e-mail summaries, one per person, only with their sites.
 */
import { and, count, eq, gte, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "@aero/db";
import { approvalRecipients, buildDigest, pushRecipients, type Digest, type NotificationPref, type Person, type Severity, type SiteStats } from "@aero/notify";
import { pushFor, pushForProposal, type PushPayload } from "@aero/notify/alerts";
import { sendMail } from "@aero/notify/mailer";
import { logPush, type PushSender } from "@aero/notify/push";
import type { Permission, Role } from "@aero/permissions";

const { sites, siteResources, siteMembers, member, notificationPrefs, incidents, pushSubscriptions, user } = schema;

/** Everyone who could possibly hear about these sites: org owners + site members, with their prefs. */
async function peopleForSites(db: Db, siteRows: { id: string; organizationId: string }[]): Promise<(Person & { name: string; email: string })[]> {
  if (!siteRows.length) return [];
  const orgIds = [...new Set(siteRows.map((s) => s.organizationId))];
  const siteIds = siteRows.map((s) => s.id);
  const owners = await db
    .select({ userId: member.userId, orgId: member.organizationId })
    .from(member)
    .where(and(inArray(member.organizationId, orgIds), eq(member.role, "owner")));
  const members = await db.select().from(siteMembers).where(inArray(siteMembers.siteId, siteIds));
  const userIds = [...new Set([...owners.map((o) => o.userId), ...members.map((m) => m.userId)])];
  if (!userIds.length) return [];
  const prefs = await db
    .select()
    .from(notificationPrefs)
    .where(and(inArray(notificationPrefs.userId, userIds), inArray(notificationPrefs.siteId, siteIds)));
  const users = await db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(inArray(user.id, userIds));

  return users.map((u) => ({
    userId: u.id,
    name: u.name,
    email: u.email,
    ownsOrgOf: new Set(owners.filter((o) => o.userId === u.id).map((o) => o.orgId)),
    memberships: Object.fromEntries(members.filter((m) => m.userId === u.id).map((m) => [m.siteId, { role: m.role as Role, grants: m.grants as Permission[], revokes: m.revokes as Permission[] }])),
    prefs: Object.fromEntries(prefs.filter((p) => p.userId === u.id).map((p) => [p.siteId, { push: p.push, minSeverity: p.minSeverity, emailDigest: p.emailDigest } satisfies NotificationPref])),
  }));
}

/** Push fan-out for one incident: only the people of the site whose rule opened it, who may and want to hear it. */
export async function notifyIncident(db: Db, incidentId: string, kind: "opened" | "resolved" = "opened", send: PushSender = logPush) {
  const [inc] = await db.select().from(incidents).where(eq(incidents.id, incidentId));
  if (!inc) return { recipients: [] as string[], sent: 0 };
  // Incidents from a site's rule go to that site only; older ones (no site) to every site with the resource.
  const siteRows = inc.siteId
    ? await db.select({ id: sites.id, organizationId: sites.organizationId, name: sites.name }).from(sites).where(eq(sites.id, inc.siteId))
    : inc.resourceId
      ? await db
          .select({ id: sites.id, organizationId: sites.organizationId, name: sites.name })
          .from(siteResources)
          .innerJoin(sites, eq(sites.id, siteResources.siteId))
          .where(eq(siteResources.resourceId, inc.resourceId))
      : [];
  if (!siteRows.length) return { recipients: [] as string[], sent: 0 };
  const people = await peopleForSites(db, siteRows);
  const recipients = pushRecipients(people, { severity: inc.severity as Severity, sites: siteRows.map((s) => ({ siteId: s.id, organizationId: s.organizationId })) });
  if (!recipients.length) return { recipients, sent: 0 };

  const subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, recipients));
  const payload = pushFor(kind, { id: inc.id, title: inc.title, severity: inc.severity as Severity }, siteRows.map((s) => s.name).join(", "), siteRows[0]!.id);
  return { recipients, sent: await deliver(db, subs, payload, send) };
}

/** "Claude sugere" (Parte 6c): one push per incident to the people who may approve on its site. */
export async function notifyActionProposed(db: Db, inc: { id: string; siteId: string; severity: string }, proposals: readonly { label: string; resourceName: string }[], send: PushSender = logPush) {
  if (!proposals.length) return { recipients: [] as string[], sent: 0 };
  const [site] = await db.select({ id: sites.id, organizationId: sites.organizationId, name: sites.name }).from(sites).where(eq(sites.id, inc.siteId));
  if (!site) return { recipients: [] as string[], sent: 0 };
  const people = await peopleForSites(db, [site]);
  const recipients = approvalRecipients(people, { siteId: site.id, organizationId: site.organizationId });
  if (!recipients.length) return { recipients, sent: 0 };
  const subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, recipients));
  return { recipients, sent: await deliver(db, subs, pushForProposal({ id: inc.id, severity: inc.severity as Severity }, site.name, proposals), send) };
}

/** Sends to each subscription; ones the browser dropped (404/410) are deleted. Returns how many went out. */
export async function deliver(db: Db, subs: { id: string; endpoint: string; keys: unknown }[], payload: PushPayload, send: PushSender) {
  const results = await Promise.allSettled(subs.map((s) => send(s, payload)));
  const gone = subs.filter((_, i) => results[i]!.status === "fulfilled" && (results[i] as PromiseFulfilledResult<{ gone: boolean }>).value.gone).map((s) => s.id);
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
  for (const r of results) if (r.status === "rejected") console.error(`[push] ${(r.reason as Error).message}`);
  return results.filter((r) => r.status === "fulfilled" && !r.value.gone).length;
}

export async function runDigest(db: Db, frequency: Exclude<Digest, "off">, now = new Date()) {
  const since = new Date(now.getTime() - (frequency === "daily" ? 1 : 7) * 86_400_000);
  const siteRows = await db.select({ id: sites.id, organizationId: sites.organizationId, name: sites.name }).from(sites);
  if (!siteRows.length) return { sent: 0 };

  // Per-site incident counts in the period (uptime & cost join here once connectors feed metrics/costs).
  const opened = await db
    .select({ siteId: siteResources.siteId, n: count() })
    .from(incidents)
    .innerJoin(siteResources, eq(siteResources.resourceId, incidents.resourceId))
    .where(gte(incidents.openedAt, since))
    .groupBy(siteResources.siteId);
  const resolved = await db
    .select({ siteId: siteResources.siteId, n: count() })
    .from(incidents)
    .innerJoin(siteResources, eq(siteResources.resourceId, incidents.resourceId))
    .where(and(gte(incidents.resolvedAt, since), sql`${incidents.resolvedAt} is not null`))
    .groupBy(siteResources.siteId);

  const stats: SiteStats[] = siteRows.map((s) => ({
    siteId: s.id,
    organizationId: s.organizationId,
    name: s.name,
    uptime: 100, // TODO(phase 2): from metrics_5m http.up
    incidentsOpened: opened.find((o) => o.siteId === s.id)?.n ?? 0,
    incidentsResolved: resolved.find((o) => o.siteId === s.id)?.n ?? 0,
  }));

  let sent = 0;
  for (const p of await peopleForSites(db, siteRows)) {
    const mail = buildDigest(p, frequency, stats);
    if (!mail) continue;
    await sendMail({ to: p.email, subject: mail.subject, text: mail.text });
    sent++;
  }
  return { sent };
}
