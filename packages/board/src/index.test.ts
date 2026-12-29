import { describe, expect, it } from "vitest";
import {
  collapseActivity,
  describeActivity,
  canDeleteComment,
  canEditComment,
  canViewComments,
  canWriteComment,
  mentionRecipients,
  canEnterColumn,
  cardKey,
  effectsOfMove,
  extractCardRefs,
  makePrefix,
  parseMentions,
  positionBetween,
  rebalance,
  shouldAutoCreateCard,
} from "./index";

describe("card keys", () => {
  it("derives a short prefix from the site name", () => {
    expect(makePrefix("Loja do João")).toBe("LOJA");
    expect(makePrefix("Meu SaaS")).toBe("MS");
    expect(makePrefix("blog")).toBe("BLOG");
    expect(makePrefix("Construtora")).toBe("CONST");
    expect(makePrefix("!!!")).toBe("SITE");
    expect(cardKey("LOJA", 12)).toBe("LOJA-12");
  });

  it("finds card references in branches, PR titles and commits", () => {
    expect(extractCardRefs("loja-12-corrige-cpu", "LOJA")).toEqual([12]);
    expect(extractCardRefs("Fixes LOJA-12 and LOJA-7", "LOJA")).toEqual([12, 7]);
    expect(extractCardRefs("BLOG-3 and xloja-9", "LOJA")).toEqual([]);
    expect(extractCardRefs("LOJA-120", "LOJA")).toEqual([120]);
  });
});

describe("ordering", () => {
  it("places cards between neighbours without renumbering", () => {
    expect(positionBetween(null, null)).toBe(1024);
    expect(positionBetween(1024, null)).toBe(2048);
    expect(positionBetween(null, 1024)).toBe(0);
    expect(positionBetween(1024, 2048)).toBe(1536);
  });

  it("asks for a rebalance when the gap runs out", () => {
    expect(positionBetween(1, 1 + 1e-9)).toBeNull();
    expect(rebalance(3)).toEqual([1024, 2048, 3072]);
  });
});

describe("flow", () => {
  it("respects the WIP limit", () => {
    expect(canEnterColumn({ wipLimit: 3 }, 2)).toBe(true);
    expect(canEnterColumn({ wipLimit: 3 }, 3)).toBe(false);
    expect(canEnterColumn({ wipLimit: null }, 99)).toBe(true);
  });

  it("finishing an incident's card resolves it; pulling it back reopens", () => {
    expect(effectsOfMove({ incidentId: "inc" }, "review", "done")).toEqual([{ type: "resolve_incident", incidentId: "inc" }]);
    expect(effectsOfMove({ incidentId: "inc" }, "done", "doing")).toEqual([{ type: "reopen_incident", incidentId: "inc" }]);
    expect(effectsOfMove({ incidentId: null }, "review", "done")).toEqual([]);
    expect(effectsOfMove({ incidentId: "inc" }, "todo", "doing")).toEqual([]);
  });
});

describe("Claude auto-cards", () => {
  const base = { severity: "critical" as const, incidentHasCard: false, aiBudgetLeft: true };
  it("follows the site setting and severity", () => {
    expect(shouldAutoCreateCard({ ...base, setting: "critical" })).toBe(true);
    expect(shouldAutoCreateCard({ ...base, setting: "critical", severity: "warning" })).toBe(false);
    expect(shouldAutoCreateCard({ ...base, setting: "warning", severity: "warning" })).toBe(true);
    expect(shouldAutoCreateCard({ ...base, setting: "off" })).toBe(false);
  });

  it("never duplicates and stops when the AI budget is spent", () => {
    expect(shouldAutoCreateCard({ ...base, setting: "critical", incidentHasCard: true })).toBe(false);
    expect(shouldAutoCreateCard({ ...base, setting: "critical", aiBudgetLeft: false })).toBe(false);
  });
});

describe("mentions", () => {
  const members = [
    { userId: "joao", name: "João Pereira", email: "jp@exemplo.com" },
    { userId: "ana", name: "Ana Lima", email: "ana.lima@exemplo.com" },
  ];
  it("matches first name (accent-free) or e-mail handle, only among members", () => {
    expect(parseMentions("@joao pode olhar?", members)).toEqual(["joao"]);
    expect(parseMentions("cc @ana.lima e @jp.", members)).toEqual(["joao", "ana"]);
    expect(parseMentions("@carla você viu?", members)).toEqual([]);
    expect(parseMentions("email joao@exemplo.com não é menção", members)).toEqual([]);
  });
});

describe("comments", () => {
  const viewer = ["site.view", "incidents.view", "incidents.comment", "activity.view"];
  const operator = [...viewer, "incidents.manage", "board.view"];
  const developer = [...operator, "board.edit", "board.move"];
  const owner = [...developer, "board.manage"];
  const now = Date.parse("2026-11-26T12:00:00Z");
  const mine = { targetType: "card" as const, authorKind: "user" as const, userId: "me", createdAt: new Date(now - 60_000) };

  it("reads and writes by target", () => {
    expect(canViewComments("card", viewer)).toBe(false);
    expect(canViewComments("card", operator)).toBe(true);
    expect(canWriteComment("card", operator)).toBe(true);
    expect(canWriteComment("card", developer)).toBe(true);
    expect(canWriteComment("card", viewer)).toBe(false); // can't see the board
    expect(canWriteComment("card", operator.filter((p) => p !== "incidents.comment"))).toBe(false);
    expect(canWriteComment("incident", viewer)).toBe(true);
    expect(canWriteComment("incident", viewer.filter((p) => p !== "incidents.comment"))).toBe(false);
  });

  it("edits only own comment, inside the window", () => {
    expect(canEditComment(mine, "me", developer, now)).toBe(true);
    expect(canEditComment(mine, "joao", owner, now)).toBe(false);
    expect(canEditComment({ ...mine, createdAt: new Date(now - 25 * 3_600_000) }, "me", developer, now)).toBe(false);
    expect(canEditComment({ ...mine, authorKind: "claude", userId: null }, "me", owner, now)).toBe(false);
    expect(canEditComment(mine, "me", viewer, now)).toBe(false); // lost board.view
  });

  it("deletes own, or anyone's with moderation", () => {
    expect(canDeleteComment(mine, "me", developer)).toBe(true);
    expect(canDeleteComment(mine, "joao", developer)).toBe(false);
    expect(canDeleteComment(mine, "joao", owner)).toBe(true);
    expect(canDeleteComment({ ...mine, targetType: "incident" }, "joao", operator)).toBe(true);
    expect(canDeleteComment({ ...mine, targetType: "incident" }, "joao", viewer)).toBe(false);
  });

  it("notifies mentioned people who can read the thread, never the author", () => {
    const access: Record<string, string[]> = { me: owner, joao: developer, ana: viewer };
    expect(mentionRecipients(["joao", "ana", "me", "joao", "ghost"], "me", "card", (id) => access[id]).sort()).toEqual(["joao"]);
    expect(mentionRecipients(["joao", "ana"], "me", "incident", (id) => access[id]).sort()).toEqual(["ana", "joao"]);
  });
});

describe("activity history", () => {
  it("describes actions in Portuguese", () => {
    expect(describeActivity({ action: "card.moved", meta: { from: "A fazer", to: "Fazendo" } })).toBe("moveu de A fazer para Fazendo");
    expect(describeActivity({ action: "incident.diagnosed", meta: { model: "claude-opus-5-5" } })).toBe("pediu um diagnóstico ao Claude");
    expect(describeActivity({ action: "incident.diagnosed", meta: { via: "mcp" } })).toBe("salvou um diagnóstico feito no Claude Code (assinatura)");
    expect(describeActivity({ action: "incident.diagnosis_failed", meta: {} })).toMatch(/não terminou/);
    expect(describeActivity({ action: "card.updated", meta: { fields: ["title", "dueAt", "assignees"] } })).toBe("editou título, prazo e responsáveis");
    expect(describeActivity({ action: "comment.created", meta: { mentions: ["a", "b"] } })).toBe("comentou e mencionou 2 pessoas");
    expect(describeActivity({ action: "incident.resolved", meta: { viaCard: "BLOG-5" } })).toBe("resolveu o incidente ao concluir BLOG-5");
  });

  it("merges consecutive edits by the same person", () => {
    const t = (min: number) => new Date(Date.UTC(2026, 10, 26, 12, min)).toISOString();
    const rows = [
      { id: "1", action: "card.updated", actorName: "Ana", meta: { fields: ["title"] }, ts: t(9) },
      { id: "2", action: "card.updated", actorName: "Ana", meta: { fields: ["dueAt", "title"] }, ts: t(5) },
      { id: "3", action: "card.updated", actorName: "João", meta: { fields: ["priority"] }, ts: t(4) },
      { id: "4", action: "card.moved", actorName: "Ana", meta: { from: "A", to: "B" }, ts: t(3) },
      { id: "5", action: "card.updated", actorName: "Ana", meta: { fields: ["checklist"] }, ts: t(2) },
      { id: "6", action: "card.updated", actorName: "Ana", meta: { fields: ["labelIds"] }, ts: t(-30) },
    ];
    const out = collapseActivity(rows);
    expect(out.map((r) => r.id)).toEqual(["1", "3", "4", "5", "6"]);
    expect(describeActivity(out[0]!)).toBe("editou prazo e título");
  });
});

describe("archivePurgeBefore", () => {
  it("is 30 days before now", async () => {
    const { archivePurgeBefore, ARCHIVE_DAYS } = await import("./index");
    expect(ARCHIVE_DAYS).toBe(30);
    expect(archivePurgeBefore(new Date("2026-12-31T12:00:00Z")).toISOString()).toBe("2026-12-01T12:00:00.000Z");
  });
});

describe("describeActivity · GitHub", () => {
  it("says which PR moved the card", async () => {
    const { describeActivity } = await import("./index");
    expect(describeActivity({ action: "card.moved", meta: { from: "Em andamento", to: "Revisão", pr: "#7 aberto" } })).toBe("moveu de Em andamento para Revisão · PR #7 aberto");
    expect(describeActivity({ action: "card.completed", meta: { from: "Revisão", to: "Feito", pr: "#7 mergeado" } })).toBe("concluiu (Revisão → Feito) · PR #7 mergeado");
  });
});

describe("branchName", () => {
  it("lowercase, no accents, links back to the card", async () => {
    const { branchName, extractCardRefs } = await import("./index");
    const b = branchName("LOJA", 3, "Checkout: validar CEP antes do frete!");
    expect(b).toBe("loja-3-checkout-validar-cep-antes-do-frete");
    expect(extractCardRefs(b, "LOJA")).toEqual([3]);
    expect(branchName("LOJA", 4, "Ação rápida")).toBe("loja-4-acao-rapida");
    expect(branchName("LOJA", 5, "!!!")).toBe("loja-5");
    expect(branchName("LOJA", 6, "a".repeat(80)).length).toBeLessThanOrEqual(57);
  });
});

describe("prefix rename", () => {
  it("checks and normalizes the code", async () => {
    const { checkPrefix } = await import("./index");
    expect(checkPrefix(" tarc ")).toEqual({ ok: true, prefix: "TARC" });
    expect(checkPrefix("Lojã2")).toEqual({ ok: true, prefix: "LOJA2" });
    expect(checkPrefix("T")).toMatchObject({ ok: false });
    expect(checkPrefix("2LOJA")).toMatchObject({ ok: false });
    expect(checkPrefix("LOJA-X")).toMatchObject({ ok: false });
    expect(checkPrefix("ABCDEFG")).toMatchObject({ ok: false });
  });

  it("old branches keep linking after a rename", async () => {
    const { extractCardRefsAny, renamePrefixHistory } = await import("./index");
    expect(extractCardRefsAny("loja-3-chaves e TARC-4", ["TARC", "LOJA"]).sort()).toEqual([3, 4]);
    expect(renamePrefixHistory([], "LOJA", "TARC")).toEqual(["LOJA"]);
    // Back to an old code: it leaves the history (it's current again).
    expect(renamePrefixHistory(["LOJA"], "TARC", "LOJA")).toEqual(["TARC"]);
  });
});
