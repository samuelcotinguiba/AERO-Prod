"use client";

import { handlesFor, parseMentions, type ActivityEntry, type CommentTarget } from "@aero/board";
import { api } from "./api";

export interface ThreadComment {
  id: string;
  authorKind: "user" | "claude" | "system";
  userId: string | null;
  authorName: string;
  body: string;
  mentions: string[];
  createdAt: string;
  editedAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
}
export interface Mentionable {
  userId: string;
  name: string;
  handle: string;
}
export interface Thread {
  canWrite: boolean;
  mentionable: Mentionable[];
  comments: ThreadComment[];
}
export type Activity = ActivityEntry & { targetType: string | null; targetId: string | null; ts: string };

const DEMO = process.env.NEXT_PUBLIC_DEMO === "1" && process.env.NODE_ENV !== "production";
const qs = (t: CommentTarget, id: string) => `targetType=${t}&targetId=${encodeURIComponent(id)}`;

const real = {
  thread: (siteId: string, t: CommentTarget, id: string) => api<Thread>(`/api/sites/${siteId}/comments?${qs(t, id)}`),
  add: (siteId: string, t: CommentTarget, id: string, body: string) => api<ThreadComment>(`/api/sites/${siteId}/comments`, { method: "POST", json: { targetType: t, targetId: id, body } }),
  edit: (siteId: string, commentId: string, body: string) => api<ThreadComment>(`/api/sites/${siteId}/comments/${commentId}`, { method: "PATCH", json: { body } }),
  remove: (siteId: string, commentId: string) => api<void>(`/api/sites/${siteId}/comments/${commentId}`, { method: "DELETE" }),
  activity: (siteId: string, t: CommentTarget, id: string) => api<Activity[]>(`/api/sites/${siteId}/activity?${qs(t, id)}`),
};

/* ───────────── demo (in-memory, dev only) ───────────── */
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const demoPeople = [
  { userId: "me", name: "Samuel Cotinguiba", email: "voce@exemplo.com" },
  { userId: "joao", name: "João Pereira", email: "joao@exemplo.com" },
  { userId: "bruno", name: "Bruno Alves", email: "bruno@exemplo.com" },
];
const threads = new Map<string, ThreadComment[]>([
  [
    "blog-card-5",
    [
      { id: "d1", authorKind: "claude", userId: null, authorName: "Claude", body: "Abri este cartão a partir do INC-142. A chave de API do Atlas foi rotacionada há 2 dias e perdeu a permissão de leitura de métricas.", mentions: [], createdAt: ago(180), editedAt: null, canEdit: false, canDelete: true },
      { id: "d2", authorKind: "user", userId: "joao", authorName: "João Pereira", body: "@samuel conferi a chave, já está com a permissão certa. Falta reautorizar o IP do coletor.", mentions: ["me"], createdAt: ago(42), editedAt: null, canEdit: false, canDelete: true },
    ],
  ],
]);
const activityLog = new Map<string, Activity[]>();
const entry = (action: string, actorName: string, meta: unknown, min: number): Activity => ({ id: crypto.randomUUID(), action, actorName, meta, ts: ago(min), targetType: "card", targetId: null });
const demoActivity = (id: string): Activity[] => {
  if (!activityLog.has(id))
    activityLog.set(id, [
      entry("card.moved", "João Pereira", { from: "A fazer", to: "Fazendo" }, 60),
      entry("card.updated", "Samuel Cotinguiba", { fields: ["assignees", "dueAt"] }, 300),
      entry("card.created", id.includes("blog-card-5") ? "Aero" : "Samuel Cotinguiba", {}, 1440),
    ]);
  return activityLog.get(id)!;
};
const wait = () => new Promise((r) => setTimeout(r, 120));

const demo: typeof real = {
  async thread(_siteId, _t, id) {
    await wait();
    return { canWrite: true, mentionable: demoPeople.map((p) => ({ userId: p.userId, name: p.name, handle: handlesFor(p)[0]! })), comments: [...(threads.get(id) ?? [])] };
  },
  async add(_siteId, _t, id, body) {
    await wait();
    const mentions = parseMentions(body, demoPeople).filter((u) => u !== "me");
    const c: ThreadComment = { id: crypto.randomUUID(), authorKind: "user", userId: "me", authorName: "Samuel Cotinguiba", body, mentions, createdAt: new Date().toISOString(), editedAt: null, canEdit: true, canDelete: true };
    threads.set(id, [...(threads.get(id) ?? []), c]);
    demoActivity(id).unshift({ ...entry("comment.created", "Samuel Cotinguiba", { mentions }, 0) });
    return c;
  },
  async edit(_siteId, commentId, body) {
    await wait();
    for (const list of threads.values()) {
      const c = list.find((x) => x.id === commentId);
      if (c) return Object.assign(c, { body, editedAt: new Date().toISOString() });
    }
    throw new Error("not found");
  },
  async remove(_siteId, commentId) {
    await wait();
    for (const [k, list] of threads) threads.set(k, list.filter((c) => c.id !== commentId));
  },
  async activity(_siteId, _t, id) {
    await wait();
    return [...demoActivity(id)];
  },
};

export const commentsApi = DEMO ? demo : real;
