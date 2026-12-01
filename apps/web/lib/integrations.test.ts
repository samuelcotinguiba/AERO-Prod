import { describe, expect, it } from "vitest";
import { POLL_CHOICES, cloudCost, cloudProviderCards, pollLabel, type CloudCard, type CloudOverview } from "./integrations";

const card = (over: Partial<CloudCard>): CloudCard => ({
  siteId: "loja",
  integrationId: "cf1",
  provider: "cloudflare",
  name: "Cloudflare",
  resources: 1,
  resourceIds: ["z1"],
  status: "healthy",
  headline: "1 zona",
  issues: 0,
  region: "global",
  spark: [1, 2, 3],
  lastSyncAt: null,
  ...over,
});

describe("overview cards from real clouds", () => {
  it("keeps only sites in scope", () => {
    const out = cloudProviderCards([card({}), card({ siteId: "blog", integrationId: "cf2" })], new Set(["loja"]), "loja");
    expect(out.map((c) => c.key)).toEqual(["cf1"]);
    // The card opens that provider's resources, on the one site in view.
    expect(out[0]!.href).toBe("/recursos?provedor=cloudflare&site=loja");
  });
  it("with every site in view, the link isn't tied to one site", () => {
    const out = cloudProviderCards([card({}), card({ siteId: "blog" })], new Set(["loja", "blog"]), "loja");
    expect(out[0]!.href).toBe("/recursos?provedor=cloudflare");
  });
  it("one integration in two sites = one card: shared resources counted once, worst status leads", () => {
    const out = cloudProviderCards(
      [card({ resourceIds: ["z1", "z2"], spark: [1, 1] }), card({ siteId: "blog", resourceIds: ["z2"], status: "degraded", headline: "blog · com problemas", issues: 1, spark: [2, 2] })],
      new Set(["loja", "blog"]),
      "loja",
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ resources: 2, status: "degraded", headline: "blog · com problemas", issues: 1, spark: [3, 3] });
  });
});

describe("real cost", () => {
  const costs: CloudOverview["costs"] = [
    { integrationId: "a", siteIds: ["saas"], cost: { currency: "USD", monthToDate: 20, forecast: 30, byService: [], period: { start: "", end: "" }, fetchedAt: "" } },
    { integrationId: "b", siteIds: ["loja", "saas"], cost: { currency: "USD", monthToDate: 5.5, forecast: null, byService: [], period: { start: "", end: "" }, fetchedAt: "" } },
  ];
  it("adds each AWS account once, only where costs.view is held", () => {
    expect(cloudCost(costs, new Set(["saas"]))).toEqual({ amount: 25.5, forecast: null, currency: "USD", accounts: 2 });
    expect(cloudCost(costs, new Set(["loja"]))).toMatchObject({ amount: 5.5, accounts: 1 });
    expect(cloudCost(costs, new Set(["blog"]))).toBeNull();
  });
});

describe("poll choices on screen", () => {
  it("match what the API accepts (POLL_INTERVALS)", async () => {
    const { POLL_INTERVALS } = await import("@aero/connectors/cloud");
    expect(POLL_CHOICES.map((c) => c.value)).toEqual([...POLL_INTERVALS]);
    expect(pollLabel(600)).toBe("10 min");
  });
});
