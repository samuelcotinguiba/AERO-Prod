import { describe, expect, it } from "vitest";
import { POLL_CHOICES, cloudCost, cloudProviderCards, fmtUsd, pollEstimate, pollLabel, pollPhrase, type CloudCard, type CloudOverview } from "./integrations";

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
    // Reais are never added to dollars.
    const brl = { ...costs[0]!, integrationId: "az", siteIds: ["saas"], cost: { ...costs[0]!.cost, currency: "BRL", monthToDate: 100 } };
    expect(cloudCost([brl, ...costs], new Set(["saas"]))).toMatchObject({ amount: 25.5, currency: "USD", accounts: 2, others: [{ currency: "BRL", amount: 100 }] });
  });
});

describe("poll choices on screen", () => {
  it("match what the API accepts (POLL_INTERVALS)", async () => {
    const { POLL_INTERVALS } = await import("@aero/connectors/cloud");
    expect(POLL_CHOICES.map((c) => c.value)).toEqual([...POLL_INTERVALS]);
    expect(pollLabel(600)).toBe("10 min");
  }, 20_000); // loads the cloud SDKs: slow on a busy machine
});

describe("what each poll interval costs", () => {
  it("Azure is free up to 1 million metric calls a month, then US$ 0.01 per 1,000", () => {
    expect(pollEstimate("azure", 300, { azureMetricCalls: 10 }).short).toBe("grátis"); // 86,400 calls
    // 200 calls × 8,640 reads = 1,728,000 → 728,000 paid.
    expect(pollEstimate("azure", 300, { azureMetricCalls: 200 }).usd).toBeCloseTo(7.28, 2);
    expect(pollEstimate("azure", 0, { azureMetricCalls: 200 }).usd).toBe(0);
  });
  it("AWS: CloudWatch per 5-min window at most + Cost Explorer every 12 h at most", () => {
    const u = { cloudwatchMetrics: 30, costExplorerRequests: 1 };
    const five = pollEstimate("aws", 300, u);
    // 8,640 windows × 30 metrics × US$ 0.00001 = US$ 2.592; 60 cost reads × US$ 0.01 = US$ 0.60
    expect(five.usd).toBeCloseTo(3.192, 3);
    expect(five.short).toBe("≈ US$ 3,19/mês");
    // 1 min is no dearer than 5 min for metrics: the windows are still 5 min
    expect(pollEstimate("aws", 60, u).usd).toBeCloseTo(five.usd, 6);
    const day = pollEstimate("aws", 86400, u);
    expect(day.usd).toBeCloseTo(30 * 30 * 0.00001 + 30 * 0.01, 6);
    const manual = pollEstimate("aws", 0, u);
    expect(manual.short).toBe("≈ US$ 0,01 por coleta");
    expect(manual.lines.join(" ")).toMatch(/por coleta/);
  });
  it("AWS before the first sync: says when the number comes", () => {
    expect(pollEstimate("aws", 300, null).short).toBe("custo após a 1ª coleta");
  });
  it("Oracle: Object Storage once an hour at most, against the 50,000 free", () => {
    expect(pollEstimate("oracle", 300, { objectStorageRequests: 7 }).lines.join(" ")).toMatch(/≈ 5 mil de 50 mil requisições grátis/);
    expect(pollEstimate("oracle", 300, { objectStorageRequests: 7 }).short).toBe("grátis");
    expect(pollEstimate("oracle", 86400, { objectStorageRequests: 7 }).lines.join(" ")).toMatch(/≈ 210 de 50 mil/);
    expect(pollEstimate("oracle", 300, { objectStorageRequests: 80 }).lines.join(" ")).toMatch(/passa da cota grátis/);
  });
  it("Cloudflare: R2 bucket list every sync, free under 1 million; others free", () => {
    const one = pollEstimate("cloudflare", 60, { r2ListRequests: 1 });
    expect(one.short).toBe("grátis");
    expect(one.lines.join(" ")).toMatch(/43,2 mil listagens/);
    expect(pollEstimate("cloudflare", 60, { r2ListRequests: 30 }).usd).toBeCloseTo(((1_296_000 - 1_000_000) / 1e6) * 4.5, 6);
    expect(pollEstimate("render", 60, null).short).toBe("grátis");
  });
  it("small amounts stay readable", () => {
    expect(fmtUsd(0.0003)).toBe("US$ 0,0003");
    expect(pollPhrase(0)).toBe("coleta manual");
    expect(pollPhrase(10800)).toBe("a cada 3 h");
  });
});
