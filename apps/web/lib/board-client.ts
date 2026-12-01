"use client";

import { canEnterColumn, effectsOfMove, makePrefix, positionBetween, type AutoCardSetting, type ColumnKind, type LabelColor, type Priority } from "@aero/board";
import { ALL_PERMISSIONS, type Permission } from "@aero/permissions";
import { ApiError, api } from "./api";

export interface BoardColumn {
  id: string;
  name: string;
  kind: ColumnKind;
  position: number;
  wipLimit: number | null;
}
export interface BoardLabel {
  id: string;
  name: string;
  color: LabelColor;
}
export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}
export interface BoardCard {
  id: string;
  number: number;
  columnId: string;
  title: string;
  description: string;
  priority: Priority;
  dueAt: string | null;
  position: number;
  labelIds: string[];
  checklist: ChecklistItem[];
  incident: { id: string; title: string; severity: "info" | "warning" | "critical"; status: "open" | "acknowledged" | "resolved" } | null;
  createdByClaude: boolean;
  assignees: string[];
  links: { kind: "branch" | "pull_request" | "commit" | "deploy"; state: string | null; url: string; title: string | null }[];
}
export interface BoardData {
  site: { id: string; name: string };
  board: { prefix: string; claudeAutoCards: AutoCardSetting };
  /** GitHub on this site: the open card offers to connect it when it isn't. */
  github?: { connected: boolean; canConnect: boolean };
  me: { userId: string; permissions: Permission[] };
  columns: BoardColumn[];
  labels: BoardLabel[];
  people: { userId: string; name: string }[];
  cards: BoardCard[];
}
export type CardPatch = Partial<Pick<BoardCard, "title" | "description" | "priority" | "dueAt" | "labelIds" | "checklist" | "assignees">>;

/** Archived cards of one board (GET /board/archived). Deleted for good `days` after archiving. */
export interface ArchivedCards {
  canRestore: boolean;
  days: number;
  cards: { id: string; key: string; title: string; column: string; dueAt: string | null; archivedAt: string; deleteAt: string }[];
}

const DEMO = process.env.NEXT_PUBLIC_DEMO === "1" && process.env.NODE_ENV !== "production";

/* ───────────── real API ───────────── */
const real = {
  load: (siteId: string) => api<BoardData>(`/api/sites/${siteId}/board`),
  createCard: (siteId: string, columnId: string, title: string) => api<BoardCard>(`/api/sites/${siteId}/board/cards`, { method: "POST", json: { columnId, title } }),
  updateCard: (siteId: string, cardId: string, patch: CardPatch) => api(`/api/sites/${siteId}/board/cards/${cardId}`, { method: "PATCH", json: patch }),
  moveCard: (siteId: string, cardId: string, columnId: string, beforeId: string | null, afterId: string | null) =>
    api<{ position: number; renumbered?: { id: string; position: number }[] }>(`/api/sites/${siteId}/board/cards/${cardId}/move`, { method: "POST", json: { columnId, beforeId, afterId } }),
  archiveCard: (siteId: string, cardId: string) => api(`/api/sites/${siteId}/board/cards/${cardId}/archive`, { method: "POST" }),
  archived: (siteId: string) => api<ArchivedCards>(`/api/sites/${siteId}/board/archived`),
  restoreCard: (siteId: string, cardId: string) => api(`/api/sites/${siteId}/board/cards/${cardId}/restore`, { method: "POST" }),
  saveSettings: (siteId: string, columns: Omit<BoardColumn, "position">[], claudeAutoCards: AutoCardSetting, prefix?: string) =>
    api(`/api/sites/${siteId}/board/settings`, { method: "PUT", json: { columns: columns.map(({ id, name, kind, wipLimit }) => ({ id: id.startsWith("new-") ? undefined : id, name, kind, wipLimit })), claudeAutoCards, prefix } }),
};

/* ───────────── demo (in-memory, dev only) ───────────── */
const day = 86_400_000;
const demoSites: Record<string, string> = { loja: "Loja do João", blog: "Blog da Ana", saas: "Meu SaaS" };
const store = new Map<string, BoardData>();
const demoArchive = new Map<string, { siteId: string; card: BoardCard; at: string }>();

function seed(siteId: string): BoardData {
  const name = demoSites[siteId] ?? "Site";
  const cols: BoardColumn[] = [
    { id: `${siteId}-c1`, name: "Ideias", kind: "backlog", position: 1024, wipLimit: null },
    { id: `${siteId}-c2`, name: "A fazer", kind: "todo", position: 2048, wipLimit: null },
    { id: `${siteId}-c3`, name: "Fazendo", kind: "doing", position: 3072, wipLimit: 3 },
    { id: `${siteId}-c4`, name: "Revisão", kind: "review", position: 4096, wipLimit: null },
    { id: `${siteId}-c5`, name: "Feito", kind: "done", position: 5120, wipLimit: null },
  ];
  const labels: BoardLabel[] = [
    { id: "l-front", name: "front", color: "mint" },
    { id: "l-infra", name: "infra", color: "teal" },
    { id: "l-bug", name: "bug", color: "ember" },
    { id: "l-melhoria", name: "melhoria", color: "lime" },
  ];
  const people = [
    { userId: "me", name: "Samuel Cotinguiba" },
    { userId: "joao", name: "João Pereira" },
    { userId: "bruno", name: "Bruno Alves" },
  ];
  const c = (n: number, col: number, pos: number, rest: Partial<BoardCard> & { title: string }): BoardCard => ({
    id: `${siteId}-card-${n}`,
    number: n,
    columnId: cols[col]!.id,
    description: "",
    priority: "medium",
    dueAt: null,
    position: pos,
    labelIds: [],
    checklist: [],
    incident: null,
    createdByClaude: false,
    assignees: [],
    links: [],
    ...rest,
  });
  const lojaCards: BoardCard[] = [
    c(1, 0, 1024, { title: "Página de rastreio de pedido", labelIds: ["l-front", "l-melhoria"], priority: "low" }),
    c(2, 0, 2048, { title: "Trocar imagens por WebP/AVIF", labelIds: ["l-front"], priority: "low" }),
    c(3, 1, 1024, { title: "Cache na rota /api/catalog", labelIds: ["l-infra"], priority: "high", assignees: ["bruno"], dueAt: new Date(Date.now() + 2 * day).toISOString(), description: "Diminuir a carga no Postgres nos picos.\n\n- TTL de 60 s\n- invalidar quando o estoque muda" }),
    c(4, 1, 2048, { title: "Checkout: validar CEP antes do frete", labelIds: ["l-front", "l-bug"], assignees: ["joao"] }),
    c(6, 2, 2048, { title: "Menu mobile com busca", labelIds: ["l-front"], assignees: ["joao", "bruno"], dueAt: new Date(Date.now() - day).toISOString(), links: [{ kind: "branch", state: "open", url: "#", title: "loja-6-menu-mobile" }] }),
    c(7, 3, 1024, { title: "Banner de frete grátis", labelIds: ["l-front", "l-melhoria"], assignees: ["joao"], links: [{ kind: "pull_request", state: "open", url: "#", title: "Banner de frete grátis" }] }),
    c(8, 4, 1024, { title: "Configurar domínio no Cloudflare", labelIds: ["l-infra"], assignees: ["me"], checklist: [{ id: "a", text: "DNS", done: true }, { id: "b", text: "SSL", done: true }] }),
  ];
  const blogCards: BoardCard[] = [
    c(1, 0, 1024, { title: "Newsletter semanal", labelIds: ["l-melhoria"], priority: "low" }),
    c(2, 1, 1024, { title: "Renovar SSL de status.seudominio.dev", labelIds: ["l-infra"], priority: "high", dueAt: new Date(Date.now() + 3 * day).toISOString(), assignees: ["me"] }),
    c(5, 2, 1024, {
      title: "Corrigir: cluster analytics sem métricas",
      labelIds: ["l-infra", "l-bug"],
      priority: "urgent",
      createdByClaude: true,
      assignees: ["me"],
      incident: { id: "inc-142", title: "Cluster parou de enviar métricas", severity: "critical", status: "open" },
      description: "Criado pelo Claude a partir do INC-142.\n\nProvável causa: chave de API do Atlas sem permissão após rotação.",
      checklist: [
        { id: "a", text: "Conferir a chave de API no Atlas", done: true },
        { id: "b", text: "Reautorizar o IP do coletor", done: false },
        { id: "c", text: "Confirmar métricas chegando", done: false },
      ],
    }),
    c(3, 4, 1024, { title: "Modo escuro nos posts", labelIds: ["l-front"], assignees: ["joao"] }),
  ];
  const saasCards: BoardCard[] = [
    c(1, 0, 1024, { title: "Plano anual com desconto", labelIds: ["l-melhoria"] }),
    c(4, 1, 1024, {
      title: "Escalar api-prod para 3 instâncias",
      labelIds: ["l-infra"],
      priority: "high",
      createdByClaude: true,
      incident: { id: "inc-141", title: "CPU acima de 85% por 10 min", severity: "warning", status: "acknowledged" },
      description: "Criado pelo Claude a partir do INC-141 (diagnóstico: carga real, 2,4× mais requisições).",
    }),
    c(2, 2, 1024, { title: "Migrar sessões para Redis", labelIds: ["l-infra"], assignees: ["bruno"], links: [{ kind: "pull_request", state: "open", url: "#", title: "Sessões no Redis" }] }),
    c(3, 3, 1024, { title: "Onboarding com tour guiado", labelIds: ["l-front"], assignees: ["joao"] }),
  ];
  const cards = siteId === "blog" ? blogCards : siteId === "saas" ? saasCards : lojaCards;
  return {
    site: { id: siteId, name },
    board: { prefix: makePrefix(name), claudeAutoCards: "critical" },
    me: { userId: "me", permissions: [...ALL_PERMISSIONS] },
    columns: cols,
    labels,
    people,
    cards,
  };
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const get = (siteId: string) => {
  if (!store.has(siteId)) store.set(siteId, seed(siteId));
  return store.get(siteId)!;
};
const wait = () => new Promise((r) => setTimeout(r, 120));

const demo: typeof real = {
  async load(siteId) {
    await wait();
    return clone(get(siteId));
  },
  async createCard(siteId, columnId, title) {
    await wait();
    const b = get(siteId);
    const col = b.columns.find((c) => c.id === columnId)!;
    if (!canEnterColumn(col, b.cards.filter((c) => c.columnId === columnId).length)) throw new ApiError(409, "WIP_LIMIT", `${col.name} está no limite (${col.wipLimit}).`);
    const last = b.cards.filter((c) => c.columnId === columnId).sort((x, y) => y.position - x.position)[0];
    const card: BoardCard = {
      id: `${siteId}-card-${Date.now()}`,
      number: Math.max(0, ...b.cards.map((c) => c.number)) + 1,
      columnId,
      title,
      description: "",
      priority: "medium",
      dueAt: null,
      position: positionBetween(last?.position ?? null, null)!,
      labelIds: [],
      checklist: [],
      incident: null,
      createdByClaude: false,
      assignees: [],
      links: [],
    };
    b.cards.push(card);
    return clone(card);
  },
  async updateCard(siteId, cardId, patch) {
    await wait();
    const card = get(siteId).cards.find((c) => c.id === cardId)!;
    Object.assign(card, patch);
    return { ok: true };
  },
  async moveCard(siteId, cardId, columnId, beforeId, afterId) {
    await wait();
    const b = get(siteId);
    const card = b.cards.find((c) => c.id === cardId)!;
    const from = b.columns.find((c) => c.id === card.columnId)!;
    const to = b.columns.find((c) => c.id === columnId)!;
    if (from.id !== to.id && !canEnterColumn(to, b.cards.filter((c) => c.columnId === to.id).length)) throw new ApiError(409, "WIP_LIMIT", `${to.name} está no limite (${to.wipLimit}).`);
    const pos = (id: string | null) => (id ? (b.cards.find((c) => c.id === id)?.position ?? null) : null);
    card.position = positionBetween(pos(beforeId), pos(afterId)) ?? (pos(beforeId) ?? 0) + 0.5;
    card.columnId = to.id;
    for (const e of effectsOfMove({ incidentId: card.incident?.id ?? null }, from.kind, to.kind)) if (card.incident) card.incident.status = e.type === "resolve_incident" ? "resolved" : "open";
    return { position: card.position };
  },
  async archiveCard(siteId, cardId) {
    await wait();
    const b = get(siteId);
    const card = b.cards.find((c) => c.id === cardId);
    if (card) demoArchive.set(cardId, { siteId, card, at: new Date().toISOString() });
    b.cards = b.cards.filter((c) => c.id !== cardId);
    return undefined;
  },
  async archived(siteId) {
    await wait();
    const b = get(siteId);
    const cards = [...demoArchive.entries()]
      .filter(([, a]) => a.siteId === siteId)
      .map(([id, a]) => ({
        id,
        key: `${b.board.prefix}-${a.card.number}`,
        title: a.card.title,
        column: b.columns.find((c) => c.id === a.card.columnId)?.name ?? "",
        dueAt: a.card.dueAt,
        archivedAt: a.at,
        deleteAt: new Date(new Date(a.at).getTime() + 30 * day).toISOString(),
      }));
    return { canRestore: true, days: 30, cards };
  },
  async restoreCard(siteId, cardId) {
    await wait();
    const a = demoArchive.get(cardId);
    if (a) get(siteId).cards.push(a.card);
    demoArchive.delete(cardId);
    return { ok: true };
  },
  async saveSettings(siteId, columns, claudeAutoCards, prefix) {
    await wait();
    const b = get(siteId);
    const removed = b.columns.filter((c) => !columns.some((n) => n.id === c.id));
    const blocked = removed.find((c) => b.cards.some((card) => card.columnId === c.id));
    if (blocked) throw new ApiError(409, "COLUMN_NOT_EMPTY", `Mova os cartões de "${blocked.name}" antes de removê-la.`);
    b.columns = columns.map((c, i) => ({ ...c, id: c.id.startsWith("new-") ? `${siteId}-c${Date.now()}-${i}` : c.id, position: (i + 1) * 1024 }));
    b.board.claudeAutoCards = claudeAutoCards;
    if (prefix) b.board.prefix = prefix;
    return { ok: true };
  },
};

export const boardApi = DEMO ? demo : real;
