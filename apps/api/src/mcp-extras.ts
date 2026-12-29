/**
 * The database side of the MCP-only tools (Parte 6d): list_sites, list_incidents, get_incident_history,
 * get_alert_setup, get_uptime, list_actions, propose_action and submit_diagnosis. Every read is limited to the token's scope
 * (sites where its person has claude.ask, in the organizations the token allows) and to that person's
 * permissions on each site; the handlers in @aero/mcp cap and shape the answers.
 */
import { and, asc, desc, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import { normalizeUrl, submitSchema, summaryLine, verify } from "@aero/ai/diagnosis";
import { PROPOSAL_TTL_MS, actionDef, isActionId, ACTION_STATUS_PT } from "@aero/connectors/actions/catalog";
import { schema, type Db } from "@aero/db";
import { actionOptions, checkProposal, minute, type McpExtras, type McpScope, type McpSite, type Proposal } from "@aero/mcp";
import { DEFAULT_PREF } from "@aero/notify";
import { describeActivity } from "@aero/board";
import { availability, incidentStats, maintenanceHours, minutesPt, monthRange } from "./report-view";

const {
  incidents,
  sites,
  siteResources,
  resources,
  aiActions,
  aiDiagnoses,
  activityLog,
  comments,
  user,
  alertRules,
  alertState,
  maintenanceWindows,
  notificationPrefs,
  pushSubscriptions,
  metricsHourly,
  docSnippets,
  providerFacts,
} = schema;

/** Suggestions one token may make in 24 h: a looping conversation can't flood the approvers' phones. */
export const MAX_MCP_PROPOSALS_PER_DAY = 10;
/** Diagnoses one person may save from Claude Code/Desktop in 24 h, and on one incident per hour. */
export const MAX_MCP_DIAGNOSES_PER_DAY = 20;
export const MAX_MCP_DIAGNOSES_PER_INCIDENT_HOUR = 3;

/** Label stored as the diagnosis "model": the client, e.g. "claude-code 2.1.3" (Claude Code on the subscription). */
export const mcpModelLabel = (client: string | null) => (client ? client.slice(0, 60) : "Claude Code/Desktop");

export interface TokenContext {
  userId: string;
  tokenId: string;
  /** "claude-code 2.1.3", from the client's initialize (null when unknown). */
  client: string | null;
}

const short = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : s);
const has = (site: McpSite | undefined, p: string) => !!site?.permissions.includes(p as never);

export function mcpExtras(db: Db, ctx: TokenContext): McpExtras {
  const siteOf = (scope: McpScope, id: string | null) => (id ? scope.sites.find((s) => s.id === id) : undefined);

  async function visibleIncident(scope: McpScope, id: string) {
    const [inc] = await db.select().from(incidents).where(eq(incidents.id, id));
    return inc && scope.organizationIds.includes(inc.organizationId) && inc.siteId && scope.siteIds.includes(inc.siteId) ? inc : null;
  }

  return {
    async siteSummaries(scope) {
      const ids = [...scope.siteIds];
      const [open, byStatus] = await Promise.all([
        db
          .select({ siteId: incidents.siteId, n: sql<number>`count(*)::int` })
          .from(incidents)
          .where(and(inArray(incidents.siteId, ids), ne(incidents.status, "resolved")))
          .groupBy(incidents.siteId),
        db
          .select({ siteId: siteResources.siteId, status: sql<string>`${resources.status}::text`, n: sql<number>`count(*)::int` })
          .from(siteResources)
          .innerJoin(resources, eq(resources.id, siteResources.resourceId))
          .where(inArray(siteResources.siteId, ids))
          .groupBy(siteResources.siteId, resources.status),
      ]);
      return new Map(
        ids.map((id) => [
          id,
          {
            openIncidents: open.find((o) => o.siteId === id)?.n ?? 0,
            resources: Object.fromEntries(
              byStatus
                .filter((r) => r.siteId === id)
                .sort((a, b) => a.status.localeCompare(b.status))
                .map((r) => [r.status, r.n]),
            ),
          },
        ]),
      );
    },

    async listIncidents(scope, f) {
      const ids = f.siteId ? [f.siteId] : [...scope.siteIds];
      if (!ids.length) return [];
      const since = new Date(scope.now.getTime() - f.sinceDays * 86_400_000);
      return db
        .select({ id: incidents.id, site: sites.name, siteId: sites.id, title: incidents.title, severity: incidents.severity, status: incidents.status, openedAt: incidents.openedAt, resolvedAt: incidents.resolvedAt })
        .from(incidents)
        .innerJoin(sites, eq(sites.id, incidents.siteId))
        .where(
          and(
            inArray(incidents.organizationId, [...scope.organizationIds]),
            inArray(incidents.siteId, ids),
            f.status === "open" ? ne(incidents.status, "resolved") : f.status === "resolved" ? eq(incidents.status, "resolved") : undefined,
            f.status === "open" ? undefined : gte(incidents.openedAt, since),
            f.severity ? eq(incidents.severity, f.severity) : undefined,
          ),
        )
        .orderBy(desc(incidents.openedAt), asc(incidents.id))
        .limit(f.limit);
    },

    async incidentHistory(scope, id) {
      const inc = await visibleIncident(scope, id);
      if (!inc) return null;
      const site = siteOf(scope, inc.siteId);
      // Comments and the activity log follow what the incident page shows: whoever sees incidents.
      const seesPeople = has(site, "incidents.view");
      const [diagnoses, actions, notes, activity] = await Promise.all([
        db
          .select({ kind: aiDiagnoses.kind, status: aiDiagnoses.status, result: aiDiagnoses.result, error: aiDiagnoses.error, createdAt: aiDiagnoses.createdAt, model: aiDiagnoses.model })
          .from(aiDiagnoses)
          .where(eq(aiDiagnoses.incidentId, inc.id))
          .orderBy(desc(aiDiagnoses.createdAt))
          .limit(3),
        db
          .select({ actionId: aiActions.actionId, status: aiActions.status, rationale: aiActions.rationale, params: aiActions.params, result: aiActions.result, createdAt: aiActions.createdAt, decidedAt: aiActions.decidedAt, decidedBy: user.name, resource: resources.name })
          .from(aiActions)
          .leftJoin(user, eq(user.id, aiActions.decidedBy))
          .leftJoin(resources, eq(resources.id, aiActions.resourceId))
          .where(eq(aiActions.incidentId, inc.id))
          .orderBy(desc(aiActions.createdAt))
          .limit(10),
        seesPeople
          ? db
              .select({ body: comments.body, kind: comments.authorKind, author: user.name, createdAt: comments.createdAt })
              .from(comments)
              .leftJoin(user, eq(user.id, comments.userId))
              .where(and(eq(comments.targetType, "incident"), eq(comments.targetId, inc.id)))
              .orderBy(desc(comments.createdAt))
              .limit(10)
          : Promise.resolve(null),
        seesPeople
          ? db
              .select({ action: activityLog.action, meta: activityLog.meta, ts: activityLog.ts, actor: user.name })
              .from(activityLog)
              .leftJoin(user, eq(user.id, activityLog.actorId))
              .where(and(eq(activityLog.targetType, "incident"), eq(activityLog.targetId, inc.id)))
              .orderBy(desc(activityLog.ts))
              .limit(15)
          : Promise.resolve(null),
      ]);
      return {
        incident: { id: inc.id, title: inc.title, status: inc.status, opened_at: minute(inc.openedAt), resolved_at: inc.resolvedAt ? minute(inc.resolvedAt) : null, site: site?.name ?? null },
        diagnoses: diagnoses.map((d) => {
          const r = d.result as { summary?: string; probableCause?: string; confidence?: string; steps?: string[]; sources?: { url: string; verified: boolean }[]; unknowns?: string[] } | null;
          return {
            at: minute(d.createdAt),
            kind: d.kind === "auto" ? "automático" : d.kind === "mcp" ? "Claude Code (assinatura)" : "pedido",
            status: d.status,
            ...(r
              ? {
                  summary: short(r.summary, 400),
                  probable_cause: short(r.probableCause, 400),
                  confidence: r.confidence,
                  steps: (r.steps ?? []).slice(0, 5).map((s) => short(s, 200)),
                  sources: (r.sources ?? []).slice(0, 5),
                  unknowns: (r.unknowns ?? []).slice(0, 3).map((s) => short(s, 200)),
                }
              : {}),
            ...(d.error ? { error: short(d.error, 200) } : {}),
          };
        }),
        actions: actions.map((a) => {
          const res = (a.result ?? {}) as { message?: string; error?: string };
          const via = (a.params as { via?: string } | null)?.via === "mcp" ? "Claude Code/Desktop" : "diagnóstico no Aero";
          return {
            action: isActionId(a.actionId) ? actionDef(a.actionId).label : a.actionId,
            resource: a.resource,
            status: a.status,
            status_pt: ACTION_STATUS_PT[a.status as keyof typeof ACTION_STATUS_PT] ?? a.status,
            proposed_at: minute(a.createdAt),
            proposed_via: via,
            rationale: short(a.rationale, 300),
            ...(a.decidedAt ? { decided_at: minute(a.decidedAt), decided_by: a.decidedBy } : {}),
            ...(res.message ? { result: short(res.message, 200) } : {}),
            ...(res.error ? { error: short(res.error, 200) } : {}),
          };
        }),
        comments: notes
          ? notes.map((c) => ({ at: minute(c.createdAt), author: c.kind === "user" ? (c.author ?? "pessoa removida") : "Aero", text: short(c.body, 300) }))
          : "hidden: this person cannot view incidents on this site",
        activity: activity ? activity.map((e) => ({ at: minute(e.ts), by: e.actor ?? "Aero", what: describeActivity({ action: e.action, meta: e.meta }) })) : "hidden: this person cannot view incidents on this site",
      };
    },

    async alertSetup(scope, site) {
      const seesRules = has(site, "incidents.view");
      const since = new Date(scope.now.getTime() - 7 * 86_400_000);
      const [rules, holding, windows, [pref], [devices]] = await Promise.all([
        seesRules
          ? db.select().from(alertRules).where(eq(alertRules.siteId, site.id)).orderBy(asc(alertRules.name))
          : Promise.resolve(null),
        seesRules
          ? db
              .select({ rule: alertRules.name, resource: resources.name, since: alertState.since, fired: alertState.fired })
              .from(alertState)
              .innerJoin(alertRules, eq(alertRules.id, alertState.ruleId))
              .innerJoin(resources, eq(resources.id, alertState.resourceId))
              .where(eq(alertRules.siteId, site.id))
              .orderBy(asc(alertState.since))
              .limit(20)
          : Promise.resolve(null),
        seesRules
          ? db
              .select({ startsAt: maintenanceWindows.startsAt, endsAt: maintenanceWindows.endsAt, reason: maintenanceWindows.reason })
              .from(maintenanceWindows)
              .where(and(eq(maintenanceWindows.siteId, site.id), gte(maintenanceWindows.endsAt, since)))
              .orderBy(desc(maintenanceWindows.startsAt))
              .limit(10)
          : Promise.resolve(null),
        db
          .select()
          .from(notificationPrefs)
          .where(and(eq(notificationPrefs.userId, scope.userId), eq(notificationPrefs.siteId, site.id))),
        db.select({ n: sql<number>`count(*)::int` }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, scope.userId)),
      ]);
      const p = pref ?? { ...DEFAULT_PREF };
      const hidden = "hidden: this person cannot view incidents on this site";
      return {
        rules: rules
          ? rules.map((r) => {
              const c = (r.config ?? {}) as { metric?: string; op?: string; value?: number; forSec?: number; maxSilenceSec?: number; status?: string };
              return {
                name: r.name,
                enabled: r.enabled,
                severity: r.severity,
                type: r.type,
                ...(c.metric ? { when: `${c.metric} ${c.op ?? ">"} ${c.value}` } : {}),
                ...(c.status ? { when: `status = ${c.status}` } : {}),
                ...(c.maxSilenceSec ? { when: `sem dados por ${Math.round(c.maxSilenceSec / 60)} min` } : {}),
                wait_minutes: Math.round((c.forSec ?? 0) / 60),
              };
            })
          : hidden,
        conditions_now: holding ? holding.map((h) => ({ rule: h.rule, resource: h.resource, since: minute(h.since), incident_opened: h.fired })) : hidden,
        maintenance: windows
          ? windows.map((w) => ({ from: minute(w.startsAt), to: minute(w.endsAt), active: w.startsAt <= scope.now && w.endsAt > scope.now, reason: short(w.reason, 120) ?? null }))
          : hidden,
        your_notifications: {
          can_receive: has(site, "notifications.receive"),
          push_on: p.push,
          min_severity: p.minSeverity,
          email_digest: p.emailDigest,
          devices_with_push: devices?.n ?? 0,
          where_to_change: "Aero → Alertas (preferências por site); aparelho: abrir o Aero no celular e ativar as notificações.",
        },
      };
    },

    async uptime(scope, list, month) {
      const range = monthRange(month)!;
      const until = range.end > scope.now ? scope.now : range.end;
      const ids = list.map((s) => s.id);
      const incSites = list.filter((s) => has(s, "incidents.view")).map((s) => s.id);
      const [endpoints, incs, windows] = await Promise.all([
        db
          .select({ siteId: siteResources.siteId, id: resources.id, name: resources.name })
          .from(siteResources)
          .innerJoin(resources, eq(resources.id, siteResources.resourceId))
          .where(and(inArray(siteResources.siteId, ids), eq(resources.kind, "http.endpoint"))),
        incSites.length
          ? db
              .select({ siteId: incidents.siteId, severity: incidents.severity, openedAt: incidents.openedAt, resolvedAt: incidents.resolvedAt })
              .from(incidents)
              .where(and(inArray(incidents.siteId, incSites), gte(incidents.openedAt, range.start), lt(incidents.openedAt, range.end)))
          : Promise.resolve([]),
        incSites.length
          ? db
              .select({ siteId: maintenanceWindows.siteId, startsAt: maintenanceWindows.startsAt, endsAt: maintenanceWindows.endsAt })
              .from(maintenanceWindows)
              .where(and(inArray(maintenanceWindows.siteId, incSites), lt(maintenanceWindows.startsAt, range.end), gte(maintenanceWindows.endsAt, range.start)))
          : Promise.resolve([]),
      ]);
      const epIds = [...new Set(endpoints.map((e) => e.id))];
      const hours = epIds.length
        ? await db
            .select({ id: metricsHourly.resourceId, avg: metricsHourly.avg, samples: metricsHourly.samples })
            .from(metricsHourly)
            .where(and(inArray(metricsHourly.resourceId, epIds), eq(metricsHourly.name, "http.up"), gte(metricsHourly.bucket, range.start), lt(metricsHourly.bucket, until)))
        : [];
      const sitesOut = list.map((s) => {
        const eps = endpoints.filter((e) => e.siteId === s.id);
        const all = availability(hours.filter((h) => eps.some((e) => e.id === h.id)));
        const per = eps
          .map((e) => {
            const a = availability(hours.filter((h) => h.id === e.id));
            return { name: e.name, pct: a.pct, down: minutesPt(a.downMinutes) };
          })
          .sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101) || a.name.localeCompare(b.name))
          .slice(0, 5);
        const sees = incSites.includes(s.id);
        return {
          site: s.name,
          availability_pct: all.pct,
          downtime: minutesPt(all.downMinutes),
          endpoints: eps.length ? per : "no uptime checks on this site",
          incidents: sees ? incidentStats(incs.filter((i) => i.siteId === s.id) as never) : "hidden",
          maintenance_hours: sees ? maintenanceHours(windows.filter((w) => w.siteId === s.id), range) : "hidden",
        };
      });
      return { until: minute(until), sites: sitesOut };
    },

    async listActions(scope, incidentId) {
      const inc = await visibleIncident(scope, incidentId);
      if (!inc) return null;
      if (inc.status === "resolved") return [];
      return actionOptions(db, inc.siteId!);
    },

    async propose(scope, input) {
      const inc = await visibleIncident(scope, input.incidentId);
      if (!inc) return { ok: false, content: JSON.stringify({ error: "NOT_FOUND", message: "Incident not found or not visible to this user." }) };
      if (inc.status === "resolved") return { ok: false, content: JSON.stringify({ error: "RESOLVED", message: "This incident is already resolved; nothing to propose." }) };
      const dayAgo = new Date(scope.now.getTime() - 86_400_000);
      const [options, open, [today]] = await Promise.all([
        actionOptions(db, inc.siteId!),
        db
          .select({ actionId: aiActions.actionId, resourceId: aiActions.resourceId, rationale: aiActions.rationale })
          .from(aiActions)
          .where(and(eq(aiActions.incidentId, inc.id), sql`${aiActions.status} in ('proposed', 'approved', 'running')`)),
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(aiActions)
          .where(and(sql`${aiActions.params}->>'tokenId' = ${ctx.tokenId}`, gte(aiActions.createdAt, dayAgo))),
      ]);
      if ((today?.n ?? 0) >= MAX_MCP_PROPOSALS_PER_DAY)
        return { ok: false, content: JSON.stringify({ error: "DAILY_LIMIT", message: `Este token já fez ${MAX_MCP_PROPOSALS_PER_DAY} sugestões nas últimas 24 h. Não sugira mais; diga à pessoa para decidir na página do incidente.` }) };
      // Duplicates and more than 2 waiting on this incident are refused (same rule as in a diagnosis).
      const already: Proposal[] = open.map((o) => ({ actionId: o.actionId, resourceId: o.resourceId ?? "", rationale: o.rationale }));
      const c = checkProposal(options, { action_id: input.actionId, resource_id: input.resourceId, rationale: input.rationale }, already);
      if (!c.ok) return c;
      const opt = options.find((o) => o.actionId === input.actionId && o.resourceId === input.resourceId)!;
      const [row] = await db
        .insert(aiActions)
        .values({
          organizationId: inc.organizationId,
          integrationId: opt.integrationId,
          actionId: opt.actionId,
          params: { via: "mcp", tokenId: ctx.tokenId, ...(ctx.client ? { client: ctx.client } : {}) },
          rationale: c.proposal.rationale,
          incidentId: inc.id,
          resourceId: opt.resourceId,
          siteId: inc.siteId,
          proposedBy: ctx.userId,
          expiresAt: new Date(scope.now.getTime() + PROPOSAL_TTL_MS),
          // notifiedAt stays null: the worker sends the "Claude sugere" push on its next tick.
        })
        .onConflictDoNothing()
        .returning({ id: aiActions.id });
      if (!row) return { ok: false, content: JSON.stringify({ error: "DUPLICATE", message: "This action is already waiting for a decision on this incident." }) };
      await db.insert(activityLog).values({
        organizationId: inc.organizationId,
        siteId: inc.siteId,
        actorId: ctx.userId,
        action: "action.proposed",
        targetType: "incident",
        targetId: inc.id,
        meta: { actionId: opt.actionId, label: isActionId(opt.actionId) ? actionDef(opt.actionId).label : opt.actionId, resource: opt.resourceName, aiActionId: row.id, via: "mcp" },
      });
      return c;
    },

    async submitDiagnosis(scope, incidentId, answer) {
      const err = (error: string, message: string) => ({ ok: false, content: JSON.stringify({ error, message }) });
      const parsed = submitSchema.safeParse(answer);
      if (!parsed.success) {
        const i = parsed.error.issues[0];
        return err("INVALID_INPUT", `Campo ${i?.path.join(".") || "?"}: ${i?.message ?? "inválido"}. Mande summary, probable_cause, confidence (low|medium|high), evidence, steps, sources e unknowns.`);
      }
      const inc = await visibleIncident(scope, incidentId);
      if (!inc) return err("NOT_FOUND", "Incident not found or not visible to this user.");
      const dayAgo = new Date(scope.now.getTime() - 86_400_000);
      const hourAgo = new Date(scope.now.getTime() - 3_600_000);
      // A source is verified only if Aero's own tools handed it out (official cache), as in the in-app check.
      const urls = [...new Set([...parsed.data.sources, ...parsed.data.evidence.filter((e) => e.kind === "doc").map((e) => e.ref)].flatMap((u) => [u.trim(), normalizeUrl(u)]).filter((u): u is string => !!u))].slice(0, 60);
      const [[mine], [onIncident], seen] = await Promise.all([
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(aiDiagnoses)
          .where(and(eq(aiDiagnoses.requestedBy, ctx.userId), eq(aiDiagnoses.kind, "mcp"), gte(aiDiagnoses.createdAt, dayAgo))),
        db
          .select({ n: sql<number>`count(*)::int` })
          .from(aiDiagnoses)
          .where(and(eq(aiDiagnoses.incidentId, inc.id), eq(aiDiagnoses.kind, "mcp"), gte(aiDiagnoses.createdAt, hourAgo))),
        urls.length
          ? Promise.all([
              db.selectDistinct({ url: docSnippets.url }).from(docSnippets).where(inArray(docSnippets.url, urls)),
              db.selectDistinct({ url: providerFacts.sourceUrl }).from(providerFacts).where(inArray(providerFacts.sourceUrl, urls)),
            ]).then(([a, b]) => new Set([...a, ...b].map((r) => r.url)))
          : Promise.resolve(new Set<string>()),
      ]);
      if ((mine?.n ?? 0) >= MAX_MCP_DIAGNOSES_PER_DAY)
        return err("DAILY_LIMIT", `Você já salvou ${MAX_MCP_DIAGNOSES_PER_DAY} diagnósticos pelo Claude Code nas últimas 24 h. Não salve mais hoje; mostre o diagnóstico só na conversa.`);
      if ((onIncident?.n ?? 0) >= MAX_MCP_DIAGNOSES_PER_INCIDENT_HOUR)
        return err("INCIDENT_LIMIT", "Este incidente já recebeu vários diagnósticos pelo Claude Code na última hora. Não salve de novo; mostre o diagnóstico só na conversa.");
      const diagnosis = verify(parsed.data, seen, 0);
      const now = scope.now;
      const [row] = await db
        .insert(aiDiagnoses)
        .values({ organizationId: inc.organizationId, incidentId: inc.id, requestedBy: ctx.userId, kind: "mcp", status: "done", result: diagnosis, model: mcpModelLabel(ctx.client), costUsd: 0, createdAt: now, startedAt: now, finishedAt: now })
        .returning({ id: aiDiagnoses.id });
      await Promise.all([
        db.update(incidents).set({ aiSummary: summaryLine(diagnosis) }).where(eq(incidents.id, inc.id)),
        db.insert(activityLog).values({
          organizationId: inc.organizationId,
          siteId: inc.siteId,
          actorId: ctx.userId,
          action: "incident.diagnosed",
          targetType: "incident",
          targetId: inc.id,
          meta: { diagnosisId: row!.id, confidence: diagnosis.confidence, via: "mcp" },
        }),
      ]);
      const unverified = diagnosis.sources.filter((x) => !x.verified).length + diagnosis.evidence.filter((e) => e.verified === false).length;
      return {
        ok: true,
        content: JSON.stringify({
          saved: true,
          diagnosis_id: row!.id,
          confidence: diagnosis.confidence,
          ...(diagnosis.confidenceLowered ? { note: `Confiança baixada para low: ${unverified} fonte(s) não estão no cache oficial do Aero e ficaram como 'não verificada'. Diga isso à pessoa.` } : {}),
          message: "Diagnóstico salvo na página do incidente no Aero. Diga à pessoa que foi salvo e que nada foi executado.",
        }),
      };
    },
  };
}
