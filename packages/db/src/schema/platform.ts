import { sql } from "drizzle-orm";
// Monitoring domain. Every row is scoped to an organization (multi-tenant ready).
import { boolean, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "./auth";

export const provider = pgEnum("provider", ["aws", "azure", "cloudflare", "supabase", "mongodb-atlas", "render", "http", "github", "oracle"]);
export const health = pgEnum("health", ["healthy", "sleeping", "degraded", "down", "unknown"]);
export const severity = pgEnum("severity", ["info", "warning", "critical"]);
export const incidentStatus = pgEnum("incident_status", ["open", "acknowledged", "resolved"]);
export const actionStatus = pgEnum("action_status", ["proposed", "approved", "rejected", "running", "succeeded", "failed", "expired"]);

const orgId = () =>
  text()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/** Credentials are stored as an Envelope from @aero/crypto, never plaintext. */
export const integrations = pgTable(
  "integrations",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    provider: provider().notNull(),
    name: text().notNull(),
    credentials: jsonb().notNull(),
    /** Separate, optional write-scoped credentials used only for approved actions. */
    actionCredentials: jsonb(),
    status: health().notNull().default("unknown"),
    pollIntervalSec: integer().notNull().default(60),
    lastSyncAt: timestamp({ withTimezone: true }),
    lastError: text(),
    /**
     * Site where it was connected. People with integrations.manage on that site manage it; the
     * organization owner manages all. No FK on purpose (sites live in sharing.ts, which imports
     * this file): a deleted site just leaves the integration to the owner.
     */
    siteId: uuid(),
    /** Non-secret extras: account label, last cost summary, auto-link of new resources. */
    meta: jsonb(),
    /** End of the last metric window collected (next sync starts here; no duplicated samples). */
    metricsCursor: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId), index().on(t.siteId)],
);

export const resources = pgTable(
  "resources",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    integrationId: uuid()
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    externalId: text().notNull(),
    kind: text().notNull(),
    name: text().notNull(),
    region: text(),
    status: health().notNull().default("unknown"),
    meta: jsonb(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Last time the collector checked it (uptime scheduling). */
    lastCheckAt: timestamp({ withTimezone: true }),
    /** When Aero first saw it (monthly report: "new"). Null for resources from before 06/12/2026. */
    createdAt: timestamp({ withTimezone: true }).defaultNow(),
  },
  (t) => [uniqueIndex().on(t.integrationId, t.externalId), index().on(t.organizationId), index().on(t.kind)],
);

/**
 * Raw samples, kept for 7 days (see `retention.ts`). A TimescaleDB hypertable when the extension
 * exists (migrations/0001_timescale.sql); a plain table otherwise (e.g. Supabase). No PK by design.
 */
export const metrics = pgTable(
  "metrics",
  {
    ts: timestamp({ withTimezone: true }).notNull(),
    resourceId: uuid()
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    name: text().notNull(),
    value: doublePrecision().notNull(),
  },
  (t) => [index().on(t.resourceId, t.name, t.ts.desc())],
);

/** Hourly rollup of `metrics`, kept for 90 days and included in backups. Upserted by the worker. */
export const metricsHourly = pgTable(
  "metrics_hourly",
  {
    bucket: timestamp({ withTimezone: true }).notNull(),
    resourceId: uuid()
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    name: text().notNull(),
    avg: doublePrecision().notNull(),
    min: doublePrecision().notNull(),
    max: doublePrecision().notNull(),
    p95: doublePrecision().notNull(),
    samples: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.resourceId, t.name, t.bucket] }), index().on(t.bucket)],
);

export const events = pgTable(
  "events",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    resourceId: uuid().references(() => resources.id, { onDelete: "set null" }),
    type: text().notNull(),
    summary: text().notNull(),
    actor: text(),
    raw: jsonb(),
    ts: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.organizationId, t.ts.desc())],
);

export const alertRules = pgTable(
  "alert_rules",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    /** The site whose resources this rule watches (no FK: sharing.ts imports this file). */
    siteId: uuid(),
    /** Default rule this row came from ("down", "degraded", "cpu"...): one per site, see @aero/notify/alerts. */
    key: text(),
    name: text().notNull(),
    /** threshold | absence | state_change | cost | ssl_expiry */
    type: text().notNull(),
    /** Rule-specific config, e.g. { metric, op, value, forSec } or { maxSilenceSec }. */
    config: jsonb().notNull(),
    /** Optional resource filter: { resourceIds?, kinds?, providers? }. */
    scope: jsonb(),
    severity: severity().notNull().default("warning"),
    enabled: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.siteId, t.key)],
);

export const incidents = pgTable(
  "incidents",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    ruleId: uuid().references(() => alertRules.id, { onDelete: "set null" }),
    resourceId: uuid().references(() => resources.id, { onDelete: "set null" }),
    /** Dedup key: one open incident per rule+resource. */
    fingerprint: text().notNull(),
    /** Site whose rule opened it: only that site's people are notified. */
    siteId: uuid(),
    title: text().notNull(),
    /** What happened, in plain language. */
    detail: text(),
    severity: severity().notNull(),
    status: incidentStatus().notNull().default("open"),
    aiSummary: text(),
    openedAt: createdAt(),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.organizationId, t.status),
    index().on(t.fingerprint),
    index().on(t.siteId, t.openedAt.desc()),
    // Never two live incidents for the same rule + resource, even if two evaluations race.
    uniqueIndex("incidents_live_fingerprint")
      .on(t.fingerprint)
      .where(sql`status <> 'resolved'`),
  ],
);

/**
 * The alert engine's memory per rule + resource: since when the condition holds, and whether it
 * already fired. A manually resolved incident is not reopened until the condition clears first.
 */
export const alertState = pgTable(
  "alert_state",
  {
    ruleId: uuid()
      .notNull()
      .references(() => alertRules.id, { onDelete: "cascade" }),
    resourceId: uuid()
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    since: timestamp({ withTimezone: true }).notNull(),
    incidentId: uuid().references(() => incidents.id, { onDelete: "set null" }),
    fired: boolean().notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.resourceId] })],
);

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid().primaryKey().defaultRandom(),
  userId: text()
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  endpoint: text().notNull().unique(),
  keys: jsonb().notNull(),
  userAgent: text(),
  createdAt: createdAt(),
});

export const aiSessions = pgTable("ai_sessions", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: orgId(),
  userId: text().references(() => user.id, { onDelete: "set null" }),
  incidentId: uuid().references(() => incidents.id, { onDelete: "set null" }),
  model: text().notNull(),
  messages: jsonb().notNull().default([]),
  inputTokens: integer().notNull().default(0),
  outputTokens: integer().notNull().default(0),
  createdAt: createdAt(),
});

/**
 * Every action Claude proposes is recorded here and only runs after human approval (Parte 6c):
 * proposed → approved (a person with claude.approve) → running → succeeded | failed;
 * or rejected, or expired (nobody answered in time, or the incident was resolved first).
 * The worker runs it with the integration's separate write credential (integrations.action_credentials).
 */
export const aiActions = pgTable(
  "ai_actions",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    sessionId: uuid().references(() => aiSessions.id, { onDelete: "set null" }),
    integrationId: uuid()
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    /** Catalog id (@aero/connectors/actions), e.g. render.restart. */
    actionId: text().notNull(),
    params: jsonb().notNull(),
    /** Why Claude proposes it (pt-BR, shown before approving). */
    rationale: text().notNull(),
    status: actionStatus().notNull().default("proposed"),
    decidedBy: text().references(() => user.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }),
    /** { message, ref? } on success; { error } on failure (pt-BR, never a secret). */
    result: jsonb(),
    createdAt: createdAt(),
    incidentId: uuid().references(() => incidents.id, { onDelete: "cascade" }),
    diagnosisId: uuid().references(() => aiDiagnoses.id, { onDelete: "set null" }),
    resourceId: uuid().references(() => resources.id, { onDelete: "cascade" }),
    /** Site of the incident: approval is checked against claude.approve here. */
    siteId: uuid(),
    /** Whose diagnosis proposed it. */
    proposedBy: text().references(() => user.id, { onDelete: "set null" }),
    expiresAt: timestamp({ withTimezone: true }),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    /** When the "Claude sugere" push went out (null = not yet; proposals made through MCP are pushed by the worker). */
    notifiedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.incidentId, t.createdAt),
    index("ai_actions_approved").on(t.createdAt).where(sql`status = 'approved'`),
    // The same action on the same resource is never pending twice for one incident.
    uniqueIndex("ai_actions_live").on(t.incidentId, t.actionId, t.resourceId).where(sql`status in ('proposed', 'approved', 'running')`),
  ],
);

/**
 * Claude, per person (decision 30/11): each account uses its own Anthropic API key, so each person
 * pays for and controls their own use. The key is an Envelope from @aero/crypto (never plaintext,
 * never returned); `keyHint` is only its last 4 characters, to recognize it on screen.
 */
export const aiSettings = pgTable("ai_settings", {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /**
   * How this person uses Claude in Aero: subscription (Claude Code/Desktop via the MCP tokens, no key) | api (own
   * key, Aero calls Claude) | both. Null = not chosen yet (nothing is blocked; the screen shows the choice).
   */
  mode: text(),
  apiKey: jsonb(),
  keyHint: text(),
  keySavedAt: timestamp({ withTimezone: true }),
  /** claude-opus-5-5 | claude-sonnet-5-5 | claude-haiku-5-5 */
  model: text().notNull().default("claude-opus-5-5"),
  /** low | medium | high */
  effort: text().notNull().default("medium"),
  /** Search official provider docs (allowed domains only); each search costs US$ 0,01. */
  webSearch: boolean().notNull().default(true),
  maxSearches: integer().notNull().default(2),
  /** off | critical: diagnose new critical incidents on their own (with this person's key). */
  autoDiagnose: text().notNull().default("off"),
  /** Aero stops calling Claude for this person once the month's spend reaches this. */
  monthlyBudgetUsd: doublePrecision().notNull().default(5),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** One row per Claude call: tokens and cost as the API reported them (the month's spend is the sum). */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    incidentId: uuid().references(() => incidents.id, { onDelete: "set null" }),
    kind: text().notNull(), // diagnosis | auto_diagnosis
    model: text().notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cacheReadTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    webSearches: integer().notNull().default(0),
    costUsd: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt.desc())],
);

/**
 * One Claude diagnosis of an incident (Parte 6a). The API inserts it as `queued`; the worker claims it
 * (`running`), runs Claude with the requester's own key and aero-mcp tools, and stores the structured
 * answer in `result` (`done`) or a reason in `error` (`failed`). At most one live diagnosis per incident.
 */
export const aiDiagnoses = pgTable(
  "ai_diagnoses",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    incidentId: uuid()
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    requestedBy: text().references(() => user.id, { onDelete: "set null" }),
    /** manual | auto (API key, run by the worker) | mcp (made in Claude Code/Desktop on the subscription, saved by submit_diagnosis) */
    kind: text().notNull().default("manual"),
    /** queued | running | done | failed */
    status: text().notNull().default("queued"),
    /** The validated answer, with sources marked verified or not (see @aero/ai diagnosis.ts). */
    result: jsonb(),
    /** Plain-language reason shown on screen when it failed (never the key, never a stack). */
    error: text(),
    model: text(),
    turns: integer().notNull().default(0),
    costUsd: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.incidentId, t.createdAt.desc()),
    index("ai_diagnoses_queued").on(t.createdAt).where(sql`status = 'queued'`),
    // Never two diagnoses of the same incident running at once (double click, two people).
    uniqueIndex("ai_diagnoses_live_incident")
      .on(t.incidentId)
      .where(sql`status in ('queued', 'running')`),
  ],
);

/**
 * Excerpts of official provider docs that Claude cited in a diagnosis (Parte 6b). Served back by the
 * `search_docs_cache` tool so a repeated question costs no new web search. Public documentation only
 * (allowed domains), shared by every organization; the search query that found it is kept for matching
 * and never returned. Expires after 7 days.
 */
export const docSnippets = pgTable(
  "doc_snippets",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** aws | azure | cloudflare | supabase | mongodb-atlas | render (from the URL's domain) */
    provider: text().notNull(),
    url: text().notNull(),
    title: text().notNull().default(""),
    snippet: text().notNull(),
    /** md5 of the snippet, so the same excerpt is stored once per URL. */
    snippetHash: text().notNull(),
    query: text().notNull().default(""),
    fetchedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex().on(t.url, t.snippetHash), index().on(t.provider, t.expiresAt)],
);

/**
 * Known provider limits and behaviors, each with the official page that states it (Parte 6b), served by
 * `get_provider_limits`. Seeded by migration 0017 after checking every page; `checkedAt` says when.
 */
export const providerFacts = pgTable(
  "provider_facts",
  {
    id: uuid().primaryKey().defaultRandom(),
    provider: text().notNull(),
    /** free | any | … */
    plan: text().notNull(),
    topic: text().notNull(),
    fact: text().notNull(),
    sourceUrl: text().notNull(),
    checkedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex().on(t.provider, t.plan, t.topic)],
);

/**
 * Google Agenda, per person: the Aero writes incidents and card due dates into a calendar of its own
 * ("Aero"), created with the calendar.app.created scope, so it never sees or touches the rest of the agenda.
 */
export const calendarLinks = pgTable("calendar_links", {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  provider: text().notNull().default("google"),
  /** The Google account that authorized (shown on screen; not necessarily the login e-mail). */
  accountEmail: text(),
  /** Refresh token, encrypted with @aero/crypto (secretContext.calendar). */
  refreshToken: jsonb().notNull(),
  /** Id of the "Aero" calendar; null until created (or after it was deleted on Google). */
  calendarId: text(),
  /** ok | revoked (needs reconnect) | error (lastError says why) */
  status: text().notNull().default("ok"),
  lastError: text(),
  lastSyncAt: timestamp({ withTimezone: true }),
  /** off | critical | warning: which open incidents become events. */
  incidents: text().notNull().default("critical"),
  /** off | mine | all: cards with a due date (assigned to me, or all on the board). */
  cards: text().notNull().default("mine"),
  /** Only these sites (null = every site the person sees). */
  siteIds: jsonb().$type<string[] | null>(),
  connectedAt: createdAt(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Events the Aero put in someone's calendar, to update or remove them later (one per incident/card). */
export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** incident | card */
    source: text().notNull(),
    sourceId: uuid().notNull(),
    eventId: text().notNull(),
    /** Hash of what was last sent: unchanged → no call to Google. */
    hash: text().notNull(),
    /** A resolved incident's event is history: never changed or removed again. */
    final: boolean().notNull().default(false),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.userId, t.source, t.sourceId)],
);

/** "Mexendo na loja das 22h às 23h": while active, the site's rules don't open incidents (or push). */
export const maintenanceWindows = pgTable(
  "maintenance_windows",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: orgId(),
    siteId: uuid().notNull(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    reason: text(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.siteId, t.endsAt)],
);

/**
 * Personal access tokens for aero-mcp (Parte 6d): Claude Code / Claude Desktop reach /api/mcp with one.
 * Only the SHA-256 of the token is stored (shown once at creation). A token acts as its person, with exactly the
 * permissions that person has on each site at call time, in the organizations it allows (null = all, including
 * sites shared with them later).
 */
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Null = every organization where the person sees a site (also ones shared later). */
    organizationIds: text().array(),
    name: text().notNull(),
    tokenHash: text().notNull(),
    /** First characters, to recognize it on screen ("aero_mcp_AbC1…"). */
    prefix: text().notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp({ withTimezone: true }),
    /** Null = no expiry. */
    expiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    /** The MCP client that last connected with it ("claude-code 2.1.3"), from its initialize request. */
    lastClient: text(),
    /** When the "vence em 7 dias" push went out (sent once). */
    expiryWarnedAt: timestamp({ withTimezone: true }),
  },
  (t) => [uniqueIndex().on(t.tokenHash), index().on(t.userId)],
);
