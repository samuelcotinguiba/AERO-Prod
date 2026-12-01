// Development board (collaborators): one board per site, custom columns, cards, comments.
import { boolean, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { incidents } from "./platform";
import { sites } from "./sharing";

export const columnKind = pgEnum("column_kind", ["backlog", "todo", "doing", "review", "done"]);
export const priority = pgEnum("priority", ["low", "medium", "high", "urgent"]);
export const autoCardSetting = pgEnum("auto_card_setting", ["off", "critical", "warning"]);
export const commentTarget = pgEnum("comment_target", ["incident", "card"]);
export const authorKind = pgEnum("author_kind", ["user", "claude", "system"]);
export const linkKind = pgEnum("card_link_kind", ["branch", "pull_request", "commit", "deploy"]);

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const boards = pgTable("boards", {
  id: uuid().primaryKey().defaultRandom(),
  siteId: uuid()
    .notNull()
    .unique()
    .references(() => sites.id, { onDelete: "cascade" }),
  /** Card key prefix, e.g. LOJA → LOJA-12. Changeable in Quadro → Configurar. */
  prefix: text().notNull(),
  /** Codes the board had before a rename: branches and PRs named with them keep linking. */
  prefixHistory: jsonb().$type<string[]>().notNull().default([]),
  /** Next card number (incremented atomically when a card is created). */
  nextNumber: integer().notNull().default(1),
  /** Claude opens cards for incidents on its own: off / critical only / attention and above. */
  claudeAutoCards: autoCardSetting().notNull().default("critical"),
  /** GitHub moves cards on its own: PR opened → review column, PR merged → done column. */
  githubAutoMove: boolean().notNull().default(true),
  createdAt: createdAt(),
});

/** Kind drives automations (done resolves the incident; review ← approved PR), name is free. */
export const boardColumns = pgTable(
  "board_columns",
  {
    id: uuid().primaryKey().defaultRandom(),
    boardId: uuid()
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    name: text().notNull(),
    kind: columnKind().notNull(),
    position: doublePrecision().notNull(),
    wipLimit: integer(),
  },
  (t) => [index().on(t.boardId, t.position)],
);

export const boardLabels = pgTable(
  "board_labels",
  {
    id: uuid().primaryKey().defaultRandom(),
    boardId: uuid()
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** One of LABEL_COLORS in @aero/board (design-system palette only). */
    color: text().notNull(),
  },
  (t) => [uniqueIndex().on(t.boardId, t.name)],
);

export const cards = pgTable(
  "cards",
  {
    id: uuid().primaryKey().defaultRandom(),
    boardId: uuid()
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    columnId: uuid()
      .notNull()
      .references(() => boardColumns.id),
    number: integer().notNull(),
    title: text().notNull(),
    /** Markdown. */
    description: text().notNull().default(""),
    priority: priority().notNull().default("medium"),
    dueAt: timestamp({ withTimezone: true }),
    position: doublePrecision().notNull(),
    labelIds: jsonb().$type<string[]>().notNull().default([]),
    checklist: jsonb().$type<{ id: string; text: string; done: boolean }[]>().notNull().default([]),
    incidentId: uuid().references(() => incidents.id, { onDelete: "set null" }),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdByClaude: boolean().notNull().default(false),
    archivedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex().on(t.boardId, t.number), index().on(t.columnId, t.position), index().on(t.incidentId)],
);

export const cardAssignees = pgTable(
  "card_assignees",
  {
    cardId: uuid()
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.userId] }), index().on(t.userId)],
);

/** Branches, PRs, commits and deploys attached to a card (filled by the GitHub / deploy integrations). */
export const cardLinks = pgTable(
  "card_links",
  {
    id: uuid().primaryKey().defaultRandom(),
    cardId: uuid()
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    kind: linkKind().notNull(),
    provider: text().notNull(), // github, render, vercel, cloudflare-pages
    externalId: text().notNull(),
    url: text().notNull(),
    title: text(),
    state: text(), // open / merged / closed / building / live / failed
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.cardId, t.provider, t.kind, t.externalId)],
);

/** One comment system for incidents and cards (with @mentions). Claude can author comments too. */
export const comments = pgTable(
  "comments",
  {
    id: uuid().primaryKey().defaultRandom(),
    siteId: uuid()
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    targetType: commentTarget().notNull(),
    targetId: uuid().notNull(),
    authorKind: authorKind().notNull().default("user"),
    userId: text().references(() => user.id, { onDelete: "set null" }),
    body: text().notNull(),
    mentions: jsonb().$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    editedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.targetType, t.targetId, t.createdAt), index().on(t.siteId)],
);
