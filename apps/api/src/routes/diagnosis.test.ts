import { describe, expect, it } from "vitest";
import { blockReason, diagnosisOut } from "./diagnosis";

const ok = { canAsk: true, hasKey: true, spentUsd: 1, budgetUsd: 5, live: false };

describe("who may ask for a diagnosis", () => {
  it("allowed with permission, key, room in the cap and nothing running", () => {
    expect(blockReason(ok)).toBeNull();
  });
  it("blocks in order: permission, key, cap, already running", () => {
    expect(blockReason({ ...ok, canAsk: false })?.code).toBe("FORBIDDEN");
    expect(blockReason({ ...ok, hasKey: false })?.code).toBe("NO_KEY");
    expect(blockReason({ ...ok, spentUsd: 5 })?.code).toBe("OVER_BUDGET");
    expect(blockReason({ ...ok, live: true })?.code).toBe("RUNNING");
    expect(blockReason({ ...ok, canAsk: false, hasKey: false })?.code).toBe("FORBIDDEN");
  });
  it("respects the chosen way of using Claude", () => {
    expect(blockReason({ ...ok, mode: "subscription" })?.code).toBe("SUBSCRIPTION_ONLY");
    expect(blockReason({ ...ok, mode: "subscription", hasKey: false })?.code).toBe("SUBSCRIPTION_ONLY");
    expect(blockReason({ ...ok, mode: "api" })).toBeNull();
    expect(blockReason({ ...ok, mode: "both" })).toBeNull();
    expect(blockReason({ ...ok, mode: null })).toBeNull();
    expect(blockReason({ ...ok, mode: "subscription", canAsk: false })?.code).toBe("FORBIDDEN");
  });
});

describe("diagnosis as the page sees it", () => {
  const row = {
    id: "d1",
    organizationId: "o",
    incidentId: "i",
    requestedBy: "ana",
    kind: "manual",
    status: "done",
    result: { summary: "ok" },
    error: "should not show",
    model: "claude-opus-5-5",
    turns: 2,
    costUsd: 0.031,
    createdAt: new Date("2026-12-03T10:00:00Z"),
    startedAt: null,
    finishedAt: new Date("2026-12-03T10:00:20Z"),
  };
  it("the cost is shown only to whoever paid for it", () => {
    expect(diagnosisOut(row, "ana", "Ana").costUsd).toBe(0.031);
    expect(diagnosisOut(row, "bruno", "Ana")).toMatchObject({ costUsd: null, mine: false, requestedBy: "Ana", kind: "manual" });
    expect(diagnosisOut({ ...row, kind: "auto" }, "bruno", "Ana").kind).toBe("auto");
  });
  it("result only when done, error only when failed", () => {
    expect(diagnosisOut(row, "ana", "Ana")).toMatchObject({ result: { summary: "ok" }, error: null });
    expect(diagnosisOut({ ...row, status: "failed" }, "ana", "Ana")).toMatchObject({ result: null, error: "should not show" });
    expect(diagnosisOut({ ...row, status: "running" }, "ana", "Ana")).toMatchObject({ result: null, error: null });
  });
});
