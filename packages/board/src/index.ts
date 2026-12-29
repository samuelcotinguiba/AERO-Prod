/**
 * Development board rules (collaborators). Pure functions shared by API, worker and web.
 * One board per site; cards get a human key like LOJA-12 that also links branches and PRs.
 */

export type ColumnKind = "backlog" | "todo" | "doing" | "review" | "done";
export type Priority = "low" | "medium" | "high" | "urgent";
export type Severity = "info" | "warning" | "critical";
export type AutoCardSetting = "off" | "critical" | "warning";

export interface ColumnSeed {
  name: string;
  kind: ColumnKind;
  wipLimit: number | null;
}

/** Every new board starts with these; owners (board.manage) can rename, add, reorder and limit. */
export const DEFAULT_COLUMNS: readonly ColumnSeed[] = [
  { name: "Ideias", kind: "backlog", wipLimit: null },
  { name: "A fazer", kind: "todo", wipLimit: null },
  { name: "Fazendo", kind: "doing", wipLimit: 3 },
  { name: "Revisão", kind: "review", wipLimit: null },
  { name: "Feito", kind: "done", wipLimit: null },
];

/** Label colors are limited to the design system (no rainbow): status hues + supporting tones. */
export const LABEL_COLORS = {
  mint: "#b8f3e0",
  teal: "#6e9e9a",
  lime: "#d5e6a5",
  amber: "#eec25e",
  ember: "#ff784f",
  gray: "#9aa9a4",
} as const;
export type LabelColor = keyof typeof LABEL_COLORS;

/* ───────────── keys: LOJA-12 ───────────── */

/** "Loja do João" → "LOJA", "Meu SaaS" → "MS", "blog" → "BLOG". 2–5 letters, A–Z only. */
export function makePrefix(siteName: string): string {
  const words = siteName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["DO", "DA", "DE", "DOS", "DAS", "E", "O", "A", "THE", "OF"].includes(w));
  if (!words.length) return "SITE";
  const first = words[0]!;
  if (words.length === 1 || first.length >= 4) return first.replace(/[0-9]/g, "").slice(0, 5) || "SITE";
  return words
    .map((w) => w[0])
    .join("")
    .slice(0, 5);
}

export function cardKey(prefix: string, n: number): string {
  return `${prefix}-${n}`;
}

/** Finds card numbers referenced in a branch name, PR title or commit message: "loja-12-fix", "Fixes LOJA-12". */
export function extractCardRefs(text: string, prefix: string): number[] {
  const re = new RegExp(`(?:^|[^A-Za-z0-9])${prefix}-(\\d{1,6})(?![0-9])`, "gi");
  const found = new Set<number>();
  for (const m of text.matchAll(re)) found.add(Number(m[1]));
  return [...found];
}

/** A board's card code: 2 to 6 letters/digits, starting with a letter (TARC → TARC-12). */
export const PREFIX_RE = /^[A-Z][A-Z0-9]{1,5}$/;

export function checkPrefix(input: string): { ok: true; prefix: string } | { ok: false; error: string } {
  const prefix = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
  if (!PREFIX_RE.test(prefix)) return { ok: false, error: "Use de 2 a 6 letras ou números, começando por letra (ex.: TARC)." };
  return { ok: true, prefix };
}

/** Card numbers mentioned with the board's code or any code it had before (old branches keep linking). */
export function extractCardRefsAny(text: string, prefixes: readonly string[]): number[] {
  return [...new Set(prefixes.flatMap((p) => extractCardRefs(text, p)))];
}

/** History after a rename: the old code is remembered, the new one never appears twice. */
export function renamePrefixHistory(history: readonly string[], oldPrefix: string, newPrefix: string): string[] {
  return [...new Set([...history, oldPrefix])].filter((p) => p !== newPrefix);
}

/**
 * A branch name that links itself to the card: "loja-3-validar-cep-antes-do-frete".
 * Lowercase, no accents, at most ~50 characters of title.
 */
export function branchName(prefix: string, n: number, title: string): string {
  const slug = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  return `${prefix.toLowerCase()}-${n}${slug ? `-${slug}` : ""}`;
}

/* ───────────── ordering ───────────── */

/** Archived cards are deleted for good this many days after archiving (worker, every hour). */
export const ARCHIVE_DAYS = 30;

/** Cut-off: cards archived before this instant are deleted. */
export function archivePurgeBefore(now: Date, days = ARCHIVE_DAYS): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

const STEP = 1024;
const MIN_GAP = 1e-6;

/**
 * Position for a card dropped between two neighbours (fractional indexing: no renumbering).
 * Returns null when the gap is exhausted — the caller then rebalances the column with `rebalance`.
 */
export function positionBetween(before: number | null, after: number | null): number | null {
  if (before === null && after === null) return STEP;
  if (before === null) return after! - STEP;
  if (after === null) return before + STEP;
  if (after - before < MIN_GAP) return null;
  return before + (after - before) / 2;
}

export function rebalance(count: number): number[] {
  return Array.from({ length: count }, (_, i) => (i + 1) * STEP);
}

/* ───────────── flow ───────────── */

export function canEnterColumn(column: { wipLimit: number | null }, cardsAlreadyThere: number): boolean {
  return column.wipLimit === null || cardsAlreadyThere < column.wipLimit;
}

export type MoveEffect = { type: "resolve_incident"; incidentId: string } | { type: "reopen_incident"; incidentId: string };

/** Side effects of moving a card: finishing an incident's card resolves it; pulling it back reopens. */
export function effectsOfMove(card: { incidentId: string | null }, from: ColumnKind, to: ColumnKind): MoveEffect[] {
  if (!card.incidentId || from === to) return [];
  if (to === "done") return [{ type: "resolve_incident", incidentId: card.incidentId }];
  if (from === "done") return [{ type: "reopen_incident", incidentId: card.incidentId }];
  return [];
}

/* ───────────── Claude: incident → card ───────────── */

const RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

/**
 * Should Claude open a card for this incident on its own?
 * Never twice for the same incident, never when the site turned it off, and within the monthly AI budget.
 */
export function shouldAutoCreateCard(input: { setting: AutoCardSetting; severity: Severity; incidentHasCard: boolean; aiBudgetLeft: boolean }): boolean {
  if (input.setting === "off" || input.incidentHasCard || !input.aiBudgetLeft) return false;
  return RANK[input.severity] >= RANK[input.setting];
}

/* ───────────── mentions ───────────── */

export interface Mentionable {
  userId: string;
  name: string;
  email: string;
}

/** "@joao", "@ana.lima" → handle from first name (no accents) or e-mail local part. */
export function handlesFor(m: Mentionable): string[] {
  const clean = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "");
  const first = clean(m.name.split(/\s+/)[0] ?? "");
  const local = clean(m.email.split("@")[0] ?? "");
  return [...new Set([first, local].filter(Boolean))];
}

/** Returns the userIds mentioned in a comment, only among people with access to the site. */
export function parseMentions(body: string, members: readonly Mentionable[]): string[] {
  const tokens = new Set([...body.matchAll(/(?:^|\s)@([a-z0-9._-]{2,40})/gi)].map((m) => m[1]!.toLowerCase().replace(/[.,;:!?]+$/, "")));
  if (!tokens.size) return [];
  return members.filter((m) => handlesFor(m).some((h) => tokens.has(h))).map((m) => m.userId);
}

/* ───────────── comments (cards and incidents share one system) ───────────── */

export type CommentTarget = "card" | "incident";
type Perms = ReadonlySet<string> | readonly string[];
const has = (perms: Perms, p: string) => (Array.isArray(perms) ? perms.includes(p) : (perms as ReadonlySet<string>).has(p));

/** Permission needed to read the thread of each kind of target. */
export const COMMENT_VIEW: Record<CommentTarget, string> = { card: "board.view", incident: "incidents.view" };
/** Permission needed to write in it. */
/** One "comment" permission for both; on cards it also needs board.view (checked in canWriteComment). */
export const COMMENT_WRITE: Record<CommentTarget, string> = { card: "incidents.comment", incident: "incidents.comment" };
/** Who may delete anyone's comment (moderation). */
export const COMMENT_MODERATE: Record<CommentTarget, string> = { card: "board.manage", incident: "incidents.manage" };

export const COMMENT_MAX_LENGTH = 5000;
/** Authors can fix a comment for a while; after that it stays as written. */
export const COMMENT_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function canViewComments(target: CommentTarget, perms: Perms): boolean {
  return has(perms, COMMENT_VIEW[target]);
}

export function canWriteComment(target: CommentTarget, perms: Perms): boolean {
  return canViewComments(target, perms) && has(perms, COMMENT_WRITE[target]);
}

interface CommentRef {
  targetType: CommentTarget;
  authorKind: "user" | "claude" | "system";
  userId: string | null;
  createdAt: Date | string;
}

/** Only the human author edits, inside the edit window, and only while still allowed to write. */
export function canEditComment(c: CommentRef, actorId: string, perms: Perms, now = Date.now()): boolean {
  if (c.authorKind !== "user" || c.userId !== actorId) return false;
  if (!canWriteComment(c.targetType, perms)) return false;
  return now - new Date(c.createdAt).getTime() <= COMMENT_EDIT_WINDOW_MS;
}

/** The author removes their own; moderators remove anyone's (including Claude's and system notes). */
export function canDeleteComment(c: CommentRef, actorId: string, perms: Perms): boolean {
  if (!canViewComments(c.targetType, perms)) return false;
  if (c.authorKind === "user" && c.userId === actorId) return true;
  return has(perms, COMMENT_MODERATE[c.targetType]);
}

/**
 * Who gets a notification for a new comment: people mentioned who can read the thread,
 * never the author themselves. `accessOf` returns the permissions each person holds on the site.
 */
export function mentionRecipients(mentioned: readonly string[], authorId: string | null, target: CommentTarget, accessOf: (userId: string) => Perms | undefined): string[] {
  return [...new Set(mentioned)].filter((id) => {
    if (id === authorId) return false;
    const perms = accessOf(id);
    return perms ? canViewComments(target, perms) : false;
  });
}

/* ───────────── activity history ───────────── */

export interface ActivityEntry {
  id: string;
  action: string;
  actorName: string;
  meta: unknown;
  ts: string | Date;
}

const FIELD_LABEL: Record<string, string> = {
  title: "título",
  description: "descrição",
  priority: "prioridade",
  dueAt: "prazo",
  labelIds: "etiquetas",
  checklist: "checklist",
  assignees: "responsáveis",
};

const list = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`);

/** One line in plain Portuguese, without the actor ("moveu de A fazer para Fazendo"). */
export function describeActivity(e: Pick<ActivityEntry, "action" | "meta">): string {
  const m = (e.meta ?? {}) as Record<string, unknown>;
  switch (e.action) {
    case "card.created":
      return "criou o cartão";
    case "card.updated": {
      const fields = ((m.fields as string[] | undefined) ?? []).map((f) => FIELD_LABEL[f] ?? f);
      return fields.length ? `editou ${list([...new Set(fields)])}` : "editou o cartão";
    }
    case "card.moved":
      return `moveu de ${m.from} para ${m.to}${m.pr ? ` · PR ${m.pr}` : ""}`;
    case "card.completed":
      return `concluiu (${m.from} → ${m.to})${m.pr ? ` · PR ${m.pr}` : ""}`;
    case "card.reopened":
      return `reabriu (${m.from} → ${m.to})`;
    case "card.archived":
      return "arquivou o cartão";
    case "comment.created": {
      const n = ((m.mentions as string[] | undefined) ?? []).length;
      return n ? `comentou e mencionou ${n === 1 ? "1 pessoa" : `${n} pessoas`}` : "comentou";
    }
    case "comment.deleted":
      return m.ownComment ? "apagou um comentário próprio" : "apagou um comentário";
    case "maintenance.created":
      return `marcou manutenção${m.reason ? ` (${m.reason})` : ""}`;
    case "maintenance.ended":
      return "encerrou a manutenção";
    case "maintenance.cancelled":
      return "cancelou uma manutenção agendada";
    case "incident.resolved":
      return m.viaCard ? `resolveu o incidente ao concluir ${m.viaCard}` : "resolveu o incidente";
    case "incident.reopened":
      return m.viaCard ? `reabriu o incidente ao tirar ${m.viaCard} de Concluído` : "reabriu o incidente";
    case "incident.diagnosed":
      return m.via === "mcp" ? "salvou um diagnóstico feito no Claude Code (assinatura)" : "pediu um diagnóstico ao Claude";
    case "incident.diagnosis_failed":
      return "pediu um diagnóstico ao Claude, que não terminou";
    // Parte 6c: actions proposed by Claude, decided by a person.
    case "action.proposed":
      return `recebeu do Claude a sugestão "${m.label}" em ${m.resource}`;
    case "action.approved":
      return `aprovou "${m.label}" em ${m.resource}`;
    case "action.rejected":
      return `recusou "${m.label}" em ${m.resource}`;
    case "action.succeeded":
      return `"${m.label}" em ${m.resource} foi feita`;
    case "action.failed":
      return `"${m.label}" em ${m.resource} falhou${m.error ? `: ${m.error}` : ""}`;
    case "action.expired":
      return `a sugestão "${m.label}" em ${m.resource} expirou sem resposta`;
    case "integration.actions_updated":
      return "mudou as ações do Claude de uma integração";
    case "mcp.token_created":
      return `criou o token "${m.name}" para o Claude Code / Desktop`;
    case "mcp.token_revoked":
      return `revogou o token "${m.name}" do Claude Code / Desktop`;
    default:
      return e.action;
  }
}

/**
 * Autosave logs one "card.updated" per change; the history merges consecutive edits
 * by the same person within `windowMs` into one line. Input and output newest first.
 */
export function collapseActivity<T extends ActivityEntry>(entries: readonly T[], windowMs = 10 * 60 * 1000): T[] {
  const out: T[] = [];
  for (const e of entries) {
    const prev = out.at(-1);
    if (
      prev &&
      prev.action === "card.updated" &&
      e.action === "card.updated" &&
      prev.actorName === e.actorName &&
      new Date(prev.ts).getTime() - new Date(e.ts).getTime() <= windowMs
    ) {
      const fields = [...((e.meta as { fields?: string[] })?.fields ?? []), ...((prev.meta as { fields?: string[] })?.fields ?? [])];
      out[out.length - 1] = { ...prev, meta: { fields: [...new Set(fields)] } };
      continue;
    }
    out.push(e);
  }
  return out;
}
