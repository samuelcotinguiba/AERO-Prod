import { describe, expect, it } from "vitest";
import { AUTO_GRACE_MS, AUTO_LOOKBACK_MS, autoDue, pickPayer, type AutoCandidate } from "./auto";

const c = (over: Partial<AutoCandidate>): AutoCandidate => ({ userId: "u", isOrgOwner: false, spentUsd: 0, budgetUsd: 5, estimateUsd: 0.05, ...over });

describe("pickPayer", () => {
  it("nobody with auto on: nothing is asked", () => {
    expect(pickPayer([])).toBeNull();
  });
  it("the organization owner pays first, then whoever has the most budget left", () => {
    expect(pickPayer([c({ userId: "ana", budgetUsd: 50 }), c({ userId: "dono", isOrgOwner: true })])).toBe("dono");
    expect(pickPayer([c({ userId: "ana", budgetUsd: 5 }), c({ userId: "bruno", budgetUsd: 20, spentUsd: 10 })])).toBe("bruno");
  });
  it("skips who is over the cap or would pass it with a typical diagnosis", () => {
    expect(pickPayer([c({ userId: "dono", isOrgOwner: true, spentUsd: 5 }), c({ userId: "ana" })])).toBe("ana");
    expect(pickPayer([c({ userId: "ana", spentUsd: 4.98, estimateUsd: 0.05 })])).toBeNull();
  });
  it("ties are broken by id, so two workers pick the same person", () => {
    expect(pickPayer([c({ userId: "b" }), c({ userId: "a" })])).toBe("a");
  });
});

describe("autoDue", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  const inc = (over: Partial<Parameters<typeof autoDue>[0]> = {}) => ({ severity: "critical", status: "open", openedAt: new Date(now.getTime() - 2 * 60_000), hasDiagnosis: false, ...over });
  it("a critical incident open past the grace period is due", () => {
    expect(autoDue(inc(), now)).toBe(true);
    expect(autoDue(inc({ status: "acknowledged" }), now)).toBe(true);
  });
  it("not warnings, not resolved, not already diagnosed", () => {
    expect(autoDue(inc({ severity: "warning" }), now)).toBe(false);
    expect(autoDue(inc({ status: "resolved" }), now)).toBe(false);
    expect(autoDue(inc({ hasDiagnosis: true }), now)).toBe(false);
  });
  it("waits the grace period and gives up on old incidents", () => {
    expect(autoDue(inc({ openedAt: new Date(now.getTime() - AUTO_GRACE_MS + 1000) }), now)).toBe(false);
    expect(autoDue(inc({ openedAt: new Date(now.getTime() - AUTO_LOOKBACK_MS - 1000) }), now)).toBe(false);
  });
});
