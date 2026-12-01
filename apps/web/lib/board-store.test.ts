import { beforeEach, describe, expect, it } from "vitest";
import type { BoardData } from "./board-client";
import { applyMove, applyServerPositions, removeCard } from "./board-ops";
import { MAX_AGE_MS, clearBoardCache, enqueue, forgetBoard, pendingChanges, readBoard, settled, writeBoard } from "./board-store";

const board = (userId = "u1"): BoardData => ({
  site: { id: "s1", name: "Loja" },
  board: { prefix: "LOJA", claudeAutoCards: "off" as never },
  me: { userId, permissions: [] },
  columns: [
    { id: "todo", name: "A fazer", kind: "todo", position: 1, wipLimit: null },
    { id: "done", name: "Feito", kind: "done", position: 2, wipLimit: null },
  ],
  labels: [],
  people: [],
  cards: [
    {
      id: "a",
      number: 1,
      columnId: "todo",
      title: "A",
      description: "",
      priority: "medium",
      dueAt: null,
      position: 1024,
      labelIds: [],
      checklist: [],
      incident: { id: "i1", title: "x", severity: "critical", status: "open" },
      createdByClaude: false,
      assignees: [],
      links: [],
    },
    {
      id: "b",
      number: 2,
      columnId: "todo",
      title: "B",
      description: "",
      priority: "medium",
      dueAt: null,
      position: 2048,
      labelIds: [],
      checklist: [],
      incident: null,
      createdByClaude: false,
      assignees: [],
      links: [],
    },
  ],
});

// Tests run in Node: pretend to be a browser tab (the cache refuses to work on the server).
beforeEach(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
  clearBoardCache();
});

describe("RAM cache (security)", () => {
  it("only serves a copy to the user it was saved for", () => {
    writeBoard("s1", "u1", board("u1"));
    expect(readBoard("s1", "u1")).not.toBeNull();
    expect(readBoard("s1", "u2")).toBeNull();
    // …and the other user's request also wiped it
    expect(readBoard("s1", "u1")).toBeNull();
  });
  it("refuses to store data the server attributed to someone else", () => {
    writeBoard("s1", "u1", board("intruso"));
    expect(readBoard("s1", "u1")).toBeNull();
  });
  it("expires old copies and is wiped on sign-out / lost access", () => {
    writeBoard("s1", "u1", board(), 0);
    expect(readBoard("s1", "u1", MAX_AGE_MS + 1)).toBeNull();
    writeBoard("s1", "u1", board());
    forgetBoard("s1");
    expect(readBoard("s1", "u1")).toBeNull();
    writeBoard("s1", "u1", board());
    clearBoardCache();
    expect(readBoard("s1", "u1")).toBeNull();
  });
  it("never stores on the server (where it would be shared by every user)", () => {
    const g = globalThis as { window?: unknown };
    const w = g.window;
    delete g.window;
    try {
      writeBoard("s1", "u1", board());
      expect(readBoard("s1", "u1")).toBeNull();
    } finally {
      g.window = w;
    }
  });
  it("is memory only: nothing touches web storage", () => {
    expect(typeof globalThis.localStorage === "undefined" || globalThis.localStorage.length === 0).toBe(true);
  });
});

describe("ordered changes", () => {
  it("runs one at a time, in order, even if an earlier one fails", async () => {
    const log: string[] = [];
    const slow =
      (name: string, ms: number, fail = false) =>
      () =>
        new Promise<string>((res, rej) =>
          setTimeout(() => {
            log.push(name);
            fail ? rej(new Error(name)) : res(name);
          }, ms),
        );
    const a = enqueue("s1", slow("1", 30));
    const b = enqueue("s1", slow("2", 5, true));
    const c = enqueue("s1", slow("3", 1));
    expect(pendingChanges("s1")).toBe(3);
    await expect(a).resolves.toBe("1");
    await expect(b).rejects.toThrow("2");
    await expect(c).resolves.toBe("3");
    expect(log).toEqual(["1", "2", "3"]);
    await settled("s1");
    expect(pendingChanges("s1")).toBe(0);
  });
  it("settled() returns at once when nothing is pending", async () => {
    await settled("vazio");
    expect(pendingChanges("vazio")).toBe(0);
  });
});

describe("optimistic moves", () => {
  it("moves at once, between the neighbours", () => {
    const next = applyMove(board(), "b", "todo", null, "a");
    expect(next.cards.find((c) => c.id === "b")!.position).toBeLessThan(1024);
  });
  it("mirrors the server: done resolves the incident, leaving done reopens", () => {
    const done = applyMove(board(), "a", "done", null, null);
    expect(done.cards.find((c) => c.id === "a")!.incident!.status).toBe("resolved");
    expect(applyMove(done, "a", "todo", null, null).cards.find((c) => c.id === "a")!.incident!.status).toBe("open");
  });
  it("ignores unknown cards or columns (stale screen) instead of breaking", () => {
    const b = board();
    expect(applyMove(b, "nope", "todo", null, null)).toBe(b);
    expect(applyMove(b, "a", "nope", null, null)).toBe(b);
  });
  it("the server's positions win, including renumbered cards", () => {
    const next = applyServerPositions(board(), "a", 4096, [{ id: "b", position: 1024 }]);
    expect(next.cards.map((c) => [c.id, c.position])).toEqual([
      ["a", 4096],
      ["b", 1024],
    ]);
  });
  it("archive removes from the screen", () => {
    expect(removeCard(board(), "a").cards.map((c) => c.id)).toEqual(["b"]);
  });
});
