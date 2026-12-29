"use client";

import type { Permission, Role } from "@aero/permissions";

export interface SiteSummary {
  id: string;
  name: string;
  url: string | null;
  members: number;
  myRole: Role | null;
  isOrgOwner: boolean;
}

export interface SiteMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  grants: Permission[];
  revokes: Permission[];
  createdAt: string;
}

export interface SiteInvite {
  id: string;
  email: string;
  role: Role;
  grants: Permission[];
  revokes: Permission[];
  status: "pending" | "expired";
  expiresAt: string;
  createdAt: string;
}

export interface SitePeople {
  site: { id: string; name: string; url: string | null };
  me: { userId: string; permissions: Permission[]; isOrgOwner: boolean };
  members: SiteMember[];
  invites: SiteInvite[];
}

export interface InvitePreview {
  siteName: string;
  inviterName: string;
  role: Role;
  permissions: Permission[];
  emailHint: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  signedInAs: string | null;
  canAccept: boolean;
  blocker: null | "EMAIL_MISMATCH" | "EMAIL_NOT_VERIFIED" | "EXPIRED" | "REVOKED" | "ALREADY_ACCEPTED" | "NOT_FOUND";
}

export interface SiteNotificationPref {
  siteId: string;
  name: string;
  push: boolean;
  minSeverity: "info" | "warning" | "critical";
  emailDigest: "off" | "daily" | "weekly";
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

const DEMO = process.env.NEXT_PUBLIC_DEMO === "1" && process.env.NODE_ENV !== "production";

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  if (DEMO) return demo<T>(path, init);
  const res = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { ...(init?.json !== undefined ? { "content-type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "ERROR", data.message);
  return data as T;
}

/* ───────────── demo data (dev only, NEXT_PUBLIC_DEMO=1) ───────────── */
const day = 86_400_000;
const demoPeople: SitePeople = {
  site: { id: "loja", name: "Loja do João", url: "https://lojadojoao.com.br" },
  me: { userId: "me", permissions: [], isOrgOwner: true },
  members: [
    { id: "m1", userId: "me", name: "Samuel Cotinguiba", email: "voce@exemplo.com", image: null, role: "owner", grants: [], revokes: [], createdAt: new Date(Date.now() - 40 * day).toISOString() },
    {
      id: "m2",
      userId: "joao",
      name: "João Pereira",
      email: "joao@exemplo.com",
      image: null,
      role: "operator",
      grants: ["costs.view"],
      revokes: [],
      createdAt: new Date(Date.now() - 12 * day).toISOString(),
    },
    {
      id: "m3",
      userId: "ana",
      name: "Ana Lima",
      email: "ana@exemplo.com",
      image: null,
      role: "viewer",
      grants: [],
      revokes: ["incidents.comment"],
      createdAt: new Date(Date.now() - 3 * day).toISOString(),
    },
  ],
  invites: [
    {
      id: "i1",
      email: "bruno@exemplo.com",
      role: "viewer",
      grants: [],
      revokes: [],
      status: "pending",
      expiresAt: new Date(Date.now() + 5 * day).toISOString(),
      createdAt: new Date(Date.now() - 2 * day).toISOString(),
    },
    {
      id: "i2",
      email: "carla@exemplo.com",
      role: "operator",
      grants: [],
      revokes: [],
      status: "expired",
      expiresAt: new Date(Date.now() - day).toISOString(),
      createdAt: new Date(Date.now() - 9 * day).toISOString(),
    },
  ],
};

async function demo<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  await new Promise((r) => setTimeout(r, 250));
  const method = init?.method ?? "GET";
  if (path === "/api/sites" && method === "GET")
    return [
      { id: "loja", name: "Loja do João", url: "https://lojadojoao.com.br", members: 3, myRole: "owner", isOrgOwner: true },
      { id: "blog", name: "Blog da Ana", url: "https://blogdaana.dev", members: 2, myRole: "owner", isOrgOwner: true },
      { id: "saas", name: "Meu SaaS", url: null, members: 1, myRole: "owner", isOrgOwner: true },
    ] satisfies SiteSummary[] as T;
  if (path.startsWith("/api/sites/") && path.endsWith("/members") && method === "GET") {
    const { ALL_PERMISSIONS } = await import("@aero/permissions");
    return { ...demoPeople, me: { ...demoPeople.me, permissions: [...ALL_PERMISSIONS] } } as T;
  }
  if (path === "/api/me/notifications" && method === "GET")
    return [
      { siteId: "blog", name: "Blog da Ana", push: true, minSeverity: "warning", emailDigest: "weekly" },
      { siteId: "loja", name: "Loja do João", push: true, minSeverity: "critical", emailDigest: "daily" },
      { siteId: "saas", name: "Meu SaaS", push: false, minSeverity: "warning", emailDigest: "off" },
    ] satisfies SiteNotificationPref[] as T;
  if (path === "/api/me/push" && method === "GET") return { publicKey: null, devices: 0 } satisfies PushInfo as T;
  if (path === "/api/me/ai" && method === "GET")
    return {
      mode: null,
      settings: { model: "claude-opus-5-5", effort: "medium", webSearch: true, maxSearches: 2, autoDiagnose: "off", monthlyBudgetUsd: 5 },
      key: { saved: false, hint: null, savedAt: null },
      month: { spentUsd: 0, calls: 0 },
      criticalLast30d: 4,
      canAsk: true,
      sites: 3,
      subscription: { tokens: 0, lastUsedAt: null, lastClient: null, diagnosesThisMonth: 0 },
    } satisfies AiInfo as T;
  if (path === "/api/me/ai/key" && method === "PUT") return { saved: true, hint: "sk-ant-…demo", savedAt: new Date().toISOString() } as T;
  if (path.startsWith("/api/me/ai")) return { ok: true } as T;
  if (path === "/api/me/calendar" && method === "GET")
    return {
      configured: true,
      link: {
        accountEmail: "voce@gmail.com",
        status: "ok",
        lastError: null,
        lastSyncAt: new Date(Date.now() - 70_000).toISOString(),
        connectedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        hasCalendar: true,
        incidents: "critical",
        cards: "mine",
        siteIds: null,
        events: 2,
      },
      agenda: {
        events: [
          { kind: "incident", label: "Serviço fora do ar", when: new Date(Date.now() - 40 * 60_000).toISOString(), final: false, href: "/incidentes" },
          { kind: "card", label: "LOJA-12 · Renovar domínio", when: "2026-12-05", final: false, href: "/quadro" },
        ],
        leftOut: [{ label: "BLOG-3 · Revisar textos", when: "2026-12-08", reason: "atribuído a outra pessoa" }],
      },
      sites: [
        { id: "blog", name: "Blog da Ana", incidents: true, board: true },
        { id: "loja", name: "Loja do João", incidents: true, board: true },
        { id: "saas", name: "Meu SaaS", incidents: true, board: true },
      ],
    } satisfies CalendarInfo as T;
  if (path.startsWith("/api/me/calendar")) return { ok: true } as T;
  if (path === "/api/me/summary") return { account: "Pessoal", sites: 3, integrations: 7, collector: { lastRunAt: new Date(Date.now() - 32_000).toISOString() } } satisfies MeSummary as T;
  if (path.startsWith("/api/me/search")) return { results: [] } as T;
  if (path.endsWith("/github") && method === "GET")
    return {
      canManage: true,
      prefix: "LOJA",
      integration: { account: "joao", hint: "github_pat_…demo", classic: false, status: "healthy", lastSyncAt: new Date(Date.now() - 40_000).toISOString(), lastError: null, autoMove: true, repos: [{ fullName: "joao/loja", private: true }], truncated: 0, linkedCards: 2 },
    } as T;
  if (path.includes("/github")) return { ok: true } as T;
  if (path.endsWith("/alert-rules") && method === "GET") {
    const { DEFAULT_RULES } = await import("@aero/notify/alerts");
    return {
      canEdit: true,
      rules: DEFAULT_RULES.map((d) => {
        const c = d.config as { metric?: string; op?: string; value?: number; forSec?: number; status?: string };
        return {
          id: d.key,
          key: d.key,
          name: d.name,
          type: d.type,
          severity: d.severity,
          enabled: true,
          metric: c.metric ?? null,
          op: c.op ?? null,
          value: c.value ?? null,
          status: c.status ?? null,
          forSec: c.forSec ?? 0,
        };
      }),
    } satisfies SiteAlertRules as T;
  }
  if (path.startsWith("/api/invitations/") && method === "GET")
    return {
      siteName: "Loja do João",
      inviterName: "Samuel Cotinguiba",
      role: "operator",
      permissions: ["site.view", "metrics.view", "incidents.view", "notifications.receive", "incidents.comment", "activity.view", "incidents.manage", "claude.ask"],
      emailHint: "jo••@exemplo.com",
      status: "pending",
      expiresAt: new Date(Date.now() + 6 * day).toISOString(),
      signedInAs: null,
      canAccept: false,
      blocker: null,
    } satisfies InvitePreview as T;
  return { ok: true, id: "demo", siteId: "loja", expiresAt: new Date(Date.now() + 7 * day).toISOString() } as T;
}

export function relativeTime(iso: string): string {
  const diff = new Date(iso).getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < day) return rtf.format(Math.round(diff / 3_600_000), "hour");
  return rtf.format(Math.round(diff / day), "day");
}

/* ───────────── alerts & push ───────────── */
/** Conta → Claude (GET /api/me/ai). The key itself never comes back, only its last 4 characters. */
/** How a person uses Claude in Aero (Conta → Claude): only the plan, only an API key, or both. */
export type AiMode = "subscription" | "api" | "both";

export interface AiInfo {
  /** Null until the person chooses. */
  mode: AiMode | null;
  settings: { model: string; effort: "low" | "medium" | "high"; webSearch: boolean; maxSearches: number; autoDiagnose: "off" | "critical"; monthlyBudgetUsd: number };
  key: { saved: boolean; hint: string | null; savedAt: string | null };
  month: { spentUsd: number; calls: number };
  criticalLast30d: number;
  canAsk: boolean;
  sites: number;
  /** Claude Code/Desktop on the person's plan: live tokens, last use, diagnoses saved this month. */
  subscription: { tokens: number; lastUsedAt: string | null; lastClient: string | null; diagnosesThisMonth: number };
}

/** Conta → Google Agenda (GET /api/me/calendar). Only the "Aero" calendar is ever touched. */
export interface CalendarInfo {
  /** The server has a Google OAuth client (GOOGLE_CLIENT_ID/SECRET). */
  configured: boolean;
  link: {
    accountEmail: string | null;
    status: "ok" | "revoked" | "error";
    lastError: string | null;
    lastSyncAt: string | null;
    connectedAt: string;
    hasCalendar: boolean;
    incidents: "off" | "critical" | "warning";
    cards: "off" | "mine" | "all";
    siteIds: string[] | null;
    events: number;
  } | null;
  /** What is in the calendar now, and cards with a due date that aren't, with the reason. */
  agenda: {
    events: { kind: "card" | "incident"; label: string; when: string; final: boolean; href: string }[];
    leftOut: { label: string; when: string; reason: string }[];
  } | null;
  sites: { id: string; name: string; incidents: boolean; board: boolean }[];
}

/** GET /api/me/traffic: requests from the connected providers + worst uptime p95 (null = no data, a gap). */
export interface TrafficData {
  range: "24h" | "7d" | "30d";
  stepHours?: number;
  sources: string[];
  /** Services connected in scope that report requests (with or without data yet). */
  available: string[];
  endpoints: number;
  slowMs: number | null;
  stepMinutes?: number;
  points: { ts: string; label: string; full: string; bySource: Record<string, number>; requests: number | null; latency: number | null; down: boolean; reqSlot: boolean }[];
}

/** GET /api/me/search */
export interface SearchResult {
  type: "card" | "incident" | "resource" | "site";
  title: string;
  subtitle: string;
  href: string;
}

/** GET /api/me/summary: the sidebar's account line and the collector's last real run. */
export interface MeSummary {
  account: string;
  sites: number;
  integrations: number | null;
  collector: { lastRunAt: string | null };
}

export interface PushInfo {
  /** VAPID public key (null = push not configured on the server yet). */
  publicKey: string | null;
  devices: number;
}

export interface AlertRuleView {
  id: string;
  key: string | null;
  name: string;
  type: "state" | "threshold" | "absence";
  severity: "info" | "warning" | "critical";
  enabled: boolean;
  metric: string | null;
  op: string | null;
  value: number | null;
  status: string | null;
  forSec: number;
}

export interface SiteAlertRules {
  canEdit: boolean;
  rules: AlertRuleView[];
}
