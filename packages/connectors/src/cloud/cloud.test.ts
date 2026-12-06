import { describe, expect, it } from "vitest";
import { awsConnector, awsError, costPeriod, mapAws, metricBatchSize, metricQueries, parseAwsCreds, summarizeCosts, type AwsApi } from "./aws";
import { cloudflareConnector, mapTraffic, parseCloudflareCreds } from "./cloudflare";
import { bytesPt, latestSizes, mapR2Metrics, opClass } from "./cloudflare-r2";
import * as fx from "./fixtures";
import { mapRequests, parseRenderCreds, renderConnector, serviceVerdict, type RenderService } from "./render";
import { mapApiCounts, mapProjects, parseSupabaseCreds, restSchemas, supabaseConnector, withHealth } from "./supabase";
import { ConnectorError, MAX_BACKFILL_SEC, POLL_INTERVALS, collectWindow, maskSecret, pool } from "./types";
import { oracleConnector } from "./oracle";

const awsCreds = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  regions: ["us-east-1"],
};
const window = {
  start: new Date("2026-11-27T12:00:00Z"),
  end: new Date("2026-11-27T12:10:00Z"),
};

function fakeAws(overrides: Partial<AwsApi> = {}): AwsApi & { calls: string[] } {
  const calls: string[] = [];
  const api: AwsApi = {
    identity: async () => (calls.push("identity"), { account: fx.AWS_ACCOUNT }),
    ec2: async (r) => (calls.push(`ec2:${r}`), fx.awsEc2),
    rds: async (r) => (calls.push(`rds:${r}`), fx.awsRds),
    lambda: async (r) => (calls.push(`lambda:${r}`), fx.awsLambda),
    loadBalancers: async (r) => (calls.push(`lbs:${r}`), fx.awsLbs),
    metricData: async (r, q) => (calls.push(`metrics:${r}:${q.length}`), fx.awsMetricResults),
    costs: async (s, e) => (calls.push(`costs:${s}:${e}`), fx.awsCosts),
    ...overrides,
  };
  return Object.assign(api, { calls });
}

/** fetch replacement that answers from a route table and records what was asked. */
function fakeFetch(routes: Record<string, unknown | ((init?: RequestInit) => { status: number; body: unknown })>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key)
      return new Response(JSON.stringify({ message: "not found" }), {
        status: 404,
      });
    const r = routes[key];
    const { status, body } = typeof r === "function" ? (r as (i?: RequestInit) => { status: number; body: unknown })(init) : { status: 200, body: r };
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { impl, calls };
}

describe("collectWindow", () => {
  const c = { stepSec: 300, lagSec: 300, maxBackfillSec: 3600 };
  it("first run backfills up to the limit, ending at the last finished period", () => {
    const w = collectWindow(null, new Date("2026-11-27T12:13:00Z"), c);
    expect(w).toEqual({
      start: new Date("2026-11-27T11:05:00Z"),
      end: new Date("2026-11-27T12:05:00Z"),
    });
  });
  it("continues exactly where the last one ended (no overlap, no gap)", () => {
    const w = collectWindow(new Date("2026-11-27T12:05:00Z"), new Date("2026-11-27T12:24:00Z"), c);
    expect(w).toEqual({
      start: new Date("2026-11-27T12:05:00Z"),
      end: new Date("2026-11-27T12:15:00Z"),
    });
  });
  it("returns null when no new period has finished", () => {
    expect(collectWindow(new Date("2026-11-27T12:05:00Z"), new Date("2026-11-27T12:12:00Z"), c)).toBeNull();
  });
  it("after a long downtime, never asks for more than the backfill limit", () => {
    const w = collectWindow(new Date("2026-11-20T00:00:00Z"), new Date("2026-11-27T12:13:00Z"), c)!;
    expect(w.end.getTime() - w.start.getTime()).toBe(3600_000);
  });
});

describe("helpers", () => {
  it("masks secrets, keeping only the ends", () => {
    expect(maskSecret("123456789012")).toBe("1234…9012");
    expect(maskSecret("short")).toBe("••••");
  });
  it("pool keeps order and respects the limit", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await pool([1, 2, 3, 4, 5], 2, async (n) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(peak).toBe(2);
  });
});

describe("AWS", () => {
  it("validates the typed credentials with actionable messages", () => {
    expect(parseAwsCreds({ ...awsCreds, regions: "us-east-1, sa-east-1" })).toEqual({
      ok: true,
      value: { ...awsCreds, regions: ["us-east-1", "sa-east-1"] },
    });
    expect(parseAwsCreds({ ...awsCreds, accessKeyId: "nope" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("AKIA"),
    });
    expect(parseAwsCreds({ ...awsCreds, accessKeyId: "ASIAIOSFODNN7EXAMPLE" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("temporárias"),
    });
    expect(parseAwsCreds({ ...awsCreds, secretAccessKey: "x" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("40"),
    });
    expect(parseAwsCreds({ ...awsCreds, regions: "brasil" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("brasil"),
    });
  });

  it("maps EC2, RDS, Lambda and ALB; skips terminated; stopped = sleeping", () => {
    const r = mapAws("us-east-1", fx.AWS_ACCOUNT, {
      ec2: fx.awsEc2,
      rds: fx.awsRds,
      lambda: fx.awsLambda,
      lbs: fx.awsLbs,
    });
    expect(r.map((x) => [x.kind, x.name, x.status])).toEqual([
      ["ec2.instance", "api-prod", "healthy"],
      ["ec2.instance", "i-0stopped000000001", "sleeping"],
      ["rds.instance", "loja-db", "healthy"],
      ["lambda.function", "resize-image", "healthy"],
      ["lambda.function", "legacy-cron", "healthy"],
      ["elb.alb", "loja-alb", "healthy"],
    ]);
    expect(r[0]!.externalId).toBe(`arn:aws:ec2:us-east-1:${fx.AWS_ACCOUNT}:instance/i-0abc1234def567890`);
    expect(r[5]!.meta?.id).toBe("app/loja-alb/50dc6c495c0c9188");
  });

  it("asks CloudWatch only for running resources, with the right dimensions", () => {
    const r = mapAws("us-east-1", fx.AWS_ACCOUNT, {
      ec2: fx.awsEc2,
      rds: fx.awsRds,
    });
    const { queries } = metricQueries(r);
    expect(queries.map((q) => `${q.MetricStat?.Metric?.MetricName}:${q.MetricStat?.Metric?.Dimensions?.[0]?.Value}`)).toEqual([
      "CPUUtilization:i-0abc1234def567890",
      "CPUUtilization:loja-db",
      "DatabaseConnections:loja-db",
    ]);
  });

  it("sync: discovery + metrics + cost, all from fixtures", async () => {
    const api = fakeAws();
    const res = await awsConnector(() => api).sync(awsCreds, {
      window,
      wantCost: true,
      now: new Date("2026-11-27T15:00:00Z"),
    });
    expect(res.account).toBe("conta 1234…9012");
    expect(res.resources).toHaveLength(6);
    expect(res.warnings).toEqual([]);
    expect(res.incomplete).toBe(false);
    // what this sync spent, for the monthly estimate: every metric query once + one Cost Explorer request
    expect(res.usage?.costExplorerRequests).toBe(1);
    expect(res.usage?.cloudwatchMetrics).toBeGreaterThan(0);
    const cpu = res.metrics.filter((m) => m.name === "cpu.percent");
    expect(cpu.map((m) => m.value)).toEqual([41.5, 47.25, 12]);
    expect(res.metrics.find((m) => m.name === "db.connections")?.value).toBe(7);
    expect(res.cost).toMatchObject({
      monthToDate: 29.6,
      currency: "USD",
      byService: [{ amount: 18.4 }, { amount: 11.2 }],
    });
    expect(api.calls).toContain("costs:2026-11-01:2026-11-28");
  });

  it("sync without a window = discovery only (connect screen); no paid calls", async () => {
    const api = fakeAws();
    const res = await awsConnector(() => api).sync(awsCreds, { window: null });
    expect(res.metrics).toEqual([]);
    expect(api.calls.some((c) => c.startsWith("metrics") || c.startsWith("costs"))).toBe(false);
  });

  it("a wrong key stops the sync with a clear message", async () => {
    const api = fakeAws({
      identity: async () => Promise.reject(Object.assign(new Error("x"), { name: "InvalidClientTokenId" })),
    });
    await expect(awsConnector(() => api).sync(awsCreds, { window })).rejects.toMatchObject({
      kind: "auth",
      message: expect.stringContaining("recusou a chave"),
    });
  });

  it("one missing permission becomes a warning; the rest keeps working", async () => {
    const denied = Object.assign(new Error("x"), {
      name: "AccessDeniedException",
    });
    const api = fakeAws({
      lambda: async () => Promise.reject(denied),
      costs: async () => Promise.reject(Object.assign(new Error("x"), { name: "AccessDeniedException" })),
    });
    const res = await awsConnector(() => api).sync(awsCreds, {
      window,
      wantCost: true,
    });
    expect(res.resources.filter((r) => r.kind === "lambda.function")).toHaveLength(0);
    expect(res.resources.length).toBe(4);
    expect(res.warnings).toEqual(["Sem permissão para listar funções Lambda em us-east-1 (lambda:ListFunctions).", "Sem permissão para ver custos (ce:GetCostAndUsage)."]);
    expect(res.incomplete).toBe(true); // Lambdas not read must not look deleted
    expect(res.cost).toBeNull();
  });

  it("translates SDK errors", () => {
    expect(awsError(Object.assign(new Error(), { name: "UnauthorizedOperation" }), "ec2:DescribeInstances", "sa-east-1").message).toContain("ec2:DescribeInstances em sa-east-1");
    expect(awsError(Object.assign(new Error(), { name: "ExpiredToken" }), "x").kind).toBe("auth");
    expect(awsError(Object.assign(new Error(), { cause: { code: "ENOTFOUND" } }), "x").kind).toBe("network");
  });

  it("cost period is month-to-date in UTC; forecast only after 2 days", () => {
    expect(costPeriod(new Date("2026-11-30T23:00:00Z"))).toEqual({
      start: "2026-11-01",
      end: "2026-12-01",
    });
    expect(costPeriod(new Date("2026-11-01T00:30:00Z"))).toEqual({
      start: "2026-11-01",
      end: "2026-11-02",
    });
    expect(summarizeCosts(fx.awsCosts, new Date("2026-11-01T12:00:00Z")).forecast).toBeNull();
    // 29.60 over 15 days of a 30-day month → 59.20
    expect(summarizeCosts(fx.awsCosts, new Date("2026-11-16T00:00:00Z")).forecast).toBe(59.2);
  });
});

describe("Cloudflare", () => {
  it("rejects the Global API Key and malformed tokens", () => {
    expect(
      parseCloudflareCreds({
        apiToken: "c2547eb745079dac9320b638f5e225cf483cc",
      }),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("Global API Key"),
    });
    expect(parseCloudflareCreds({ apiToken: "abc" }).ok).toBe(false);
    expect(
      parseCloudflareCreds({
        apiToken: " Y8sdj3kKAo0Pq1Z2x3c4v5b6n7m8L9k0J1h2G3f4 ",
      }),
    ).toEqual({
      ok: true,
      value: { apiToken: "Y8sdj3kKAo0Pq1Z2x3c4v5b6n7m8L9k0J1h2G3f4" },
    });
  });

  it("maps hourly traffic: requests, cache %, threats and edge 5xx", () => {
    const m = mapTraffic(fx.cfTraffic);
    const at10 = m.filter((x) => x.ts.toISOString() === "2026-11-27T10:00:00.000Z");
    expect(Object.fromEntries(at10.map((x) => [x.name, x.value]))).toEqual({
      "cf.requests": 1200,
      "cf.cached_requests": 780,
      "cf.threats": 3,
      "cf.errors_5xx": 30,
      "cf.cache_hit_pct": 65,
    });
    // An hour with no requests has no cache % (not 0%).
    expect(m.some((x) => x.ts.toISOString().startsWith("2026-11-27T11") && x.name === "cf.cache_hit_pct")).toBe(false);
  });

  it("sync: zones + traffic only for live zones, token sent as Bearer", async () => {
    const f = fakeFetch({
      "/zones": {
        success: true,
        result: fx.cfZones,
        result_info: { page: 1, total_pages: 1 },
      },
      "/graphql": fx.cfTraffic,
    });
    const res = await cloudflareConnector(f.impl).sync({ apiToken: "tok" }, { window });
    expect(res.resources.map((r) => [r.name, r.status])).toEqual([
      ["lojadojoao.com.br", "healthy"],
      ["blogdaana.dev", "degraded"],
      ["antigo.com", "sleeping"],
    ]);
    expect(res.account).toBe("3 zonas");
    const gql = f.calls.find((c) => c.url.endsWith("/graphql"))!;
    expect(JSON.parse(String(gql.init?.body)).variables.zones).toEqual(["023e105f4ecef8ad9ca31a8372d0c353", "9a7806061c88ada191ed06f989cc3dac"]);
    expect((gql.init?.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(res.metrics.length).toBeGreaterThan(0);
  });

  it("an invalid token is an auth error; missing Analytics permission is a warning", async () => {
    const bad = fakeFetch({
      "/zones": () => ({
        status: 401,
        body: {
          success: false,
          errors: [{ code: 1000, message: "Invalid API Token" }],
        },
      }),
    });
    await expect(cloudflareConnector(bad.impl).sync({ apiToken: "x" }, { window })).rejects.toMatchObject({ kind: "auth" });

    const noAnalytics = fakeFetch({
      "/zones": { success: true, result: fx.cfZones.slice(0, 1) },
      "/graphql": {
        data: null,
        errors: [{ message: "not authorized for that zone" }],
      },
    });
    const res = await cloudflareConnector(noAnalytics.impl).sync({ apiToken: "x" }, { window });
    expect(res.resources).toHaveLength(1);
    expect(res.warnings[0]).toContain("Analytics → Read");
  });
});

describe("Cloudflare R2", () => {
  const acc = "acc123";
  const r2Gql = {
    data: {
      viewer: {
        accounts: [
          {
            storage: [
              { dimensions: { bucketName: "fotos", datetimeHour: "2026-11-27T08:00:00Z" }, max: { objectCount: 10, payloadSize: 1000, metadataSize: 24 } },
              { dimensions: { bucketName: "fotos", datetimeHour: "2026-11-27T10:00:00Z" }, max: { objectCount: 12, payloadSize: 2048, metadataSize: 0 } },
            ],
            ops: [
              { dimensions: { bucketName: "fotos", actionType: "GetObject", datetimeHour: "2026-11-27T10:00:00Z" }, sum: { requests: 40 } },
              { dimensions: { bucketName: "fotos", actionType: "HeadObject", datetimeHour: "2026-11-27T10:00:00Z" }, sum: { requests: 2 } },
              { dimensions: { bucketName: "fotos", actionType: "PutObject", datetimeHour: "2026-11-27T10:00:00Z" }, sum: { requests: 5 } },
              { dimensions: { bucketName: "fotos", actionType: "DeleteObject", datetimeHour: "2026-11-27T10:00:00Z" }, sum: { requests: 9 } },
              { dimensions: { bucketName: "fotos", actionType: "GetObject", datetimeHour: "2026-11-27T07:00:00Z" }, sum: { requests: 99 } },
            ],
          },
        ],
      },
    },
  };
  const w = { start: new Date("2026-11-27T10:00:00Z"), end: new Date("2026-11-27T11:00:00Z") };

  it("latest snapshot wins for size; operations add up per class, deletes are free, outside the window is skipped", () => {
    expect(latestSizes(r2Gql.data.viewer.accounts[0]!.storage).get("fotos")).toEqual({ bytes: 2048, objects: 12, at: "2026-11-27T10:00:00Z" });
    const m = mapR2Metrics(acc, r2Gql, w);
    const by = Object.fromEntries(m.map((x) => [x.name, x.value]));
    expect(by).toEqual({ "r2.storage_bytes": 2048, "r2.objects": 12, "r2.class_b": 42, "r2.class_a": 5 });
    expect(m.every((x) => x.externalId === "r2:acc123:fotos")).toBe(true);
    expect(opClass("DeleteObject")).toBeNull();
    expect(bytesPt(2048)).toBe("2 KB");
    expect(bytesPt(1.5 * 1024 ** 3)).toBe("1,5 GB");
  });

  const routes = (zones: unknown, buckets: unknown) => ({
    "/zones": zones,
    "/accounts?": { success: true, result: [{ id: acc, name: "Minha conta" }] },
    "/r2/buckets": buckets,
    "/graphql": (init?: RequestInit) => ({ status: 200, body: String(init?.body).includes("AeroR2") ? r2Gql : fx.cfTraffic }),
  });
  const denied = () => ({ status: 403, body: { success: false, errors: [{ code: 9109, message: "Unauthorized to access requested resource" }] } });
  const bucketList = { success: true, result: { buckets: [{ name: "fotos", location: "SAM", creation_date: "2026-01-01T00:00:00Z" }, { name: "backup", location: "ENAM" }] } };

  it("a token with only R2 permissions works: buckets with size, no zone warning", async () => {
    const f = fakeFetch(routes(denied, bucketList));
    const res = await cloudflareConnector(f.impl).sync({ apiToken: "tok" }, { window: w, now: new Date("2026-11-27T11:10:00Z") });
    expect(res.account).toBe("2 buckets R2");
    expect(res.warnings).toEqual([]);
    expect(res.resources.map((r) => [r.kind, r.name, r.region, r.status])).toEqual([
      ["cloudflare.r2_bucket", "fotos", "América do Sul", "healthy"],
      ["cloudflare.r2_bucket", "backup", "leste da América do Norte", "healthy"],
    ]);
    expect(res.resources[0]!.meta).toMatchObject({ sizeBytes: 2048, objects: 12 });
    expect(res.metrics.some((m) => m.name === "r2.class_b")).toBe(true);
  });

  it("zones + R2 together; a token without R2 permission keeps working silently", async () => {
    const zones = { success: true, result: fx.cfZones.slice(0, 1), result_info: { page: 1, total_pages: 1 } };
    const both = await cloudflareConnector(fakeFetch(routes(zones, bucketList)).impl).sync({ apiToken: "tok" }, { window: w });
    expect(both.account).toBe("1 zona · 2 buckets R2");
    const zonesOnly = await cloudflareConnector(fakeFetch(routes(zones, denied)).impl).sync({ apiToken: "tok" }, { window: w });
    expect(zonesOnly.account).toBe("1 zona");
    expect(zonesOnly.warnings).toEqual([]);
  });

  it("no zone and no R2 access is an error; missing R2 analytics is a warning", async () => {
    await expect(cloudflareConnector(fakeFetch(routes(denied, denied)).impl).sync({ apiToken: "tok" }, { window: w })).rejects.toBeInstanceOf(ConnectorError);
    const f = fakeFetch({ ...routes(denied, bucketList), "/graphql": { data: null, errors: [{ message: "not authorized for that account" }] } });
    const res = await cloudflareConnector(f.impl).sync({ apiToken: "tok" }, { window: w });
    expect(res.resources).toHaveLength(2);
    expect(res.warnings[0]).toContain("Account Analytics → Read");
  });
});

describe("Supabase", () => {
  it("accepts sbp_ tokens and explains project keys are the wrong thing", () => {
    expect(
      parseSupabaseCreds({
        accessToken: "sbp_0123456789abcdef0123456789abcdef01234567",
      }).ok,
    ).toBe(true);
    expect(parseSupabaseCreds({ accessToken: "eyJhbGciOiJIUzI1NiJ9.x.y" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("anon/service_role"),
    });
  });

  it("health makes a healthy project worse; database down = project down", () => {
    expect(withHealth("healthy", fx.sbHealthStorageDown)).toMatchObject({
      status: "degraded",
      unhealthy: ["arquivos"],
    });
    expect(
      withHealth(
        "healthy",
        fx.sbHealthOk.map((h) => (h.name === "db" ? { ...h, healthy: false } : h)),
      ).status,
    ).toBe("down");
    expect(withHealth("sleeping", fx.sbHealthStorageDown).status).toBe("sleeping");
  });

  it("a failing REST API is ignored only when the project's Data API is turned off", () => {
    const restDown = fx.sbHealthOk.map((h) => (h.name === "rest" ? { ...h, healthy: false, status: "UNHEALTHY", error: "Service health check failed" } : h));
    expect(withHealth("healthy", restDown)).toMatchObject({ status: "degraded", unhealthy: ["API REST"] });
    expect(withHealth("healthy", restDown, true)).toMatchObject({ status: "healthy", unhealthy: [], ignored: ["API REST (desligada no projeto)"] });
    // Other services still count.
    const both = restDown.map((h) => (h.name === "auth" ? { ...h, healthy: false } : h));
    expect(withHealth("healthy", both, true)).toMatchObject({ status: "degraded", unhealthy: ["login"] });
  });

  it("reads only the exposed schemas from the Data API settings (never the JWT secret)", () => {
    expect(restSchemas({ db_schema: "public, graphql_public", jwt_secret: "x" })).toEqual(["public", "graphql_public"]);
    expect(restSchemas({ db_schema: "" })).toEqual([]);
    expect(restSchemas(null)).toBeNull();
    const [r] = mapProjects([{ id: "abc", name: "P", region: "sa-east-1", status: "ACTIVE_HEALTHY" }], new Map([["abc", fx.sbHealthOk.map((h) => (h.name === "rest" ? { ...h, healthy: false } : h))]]), new Map([["abc", []]]));
    expect(r).toMatchObject({ status: "healthy", meta: { restSchemas: [], ignored: ["API REST (desligada no projeto)"] } });
    expect(JSON.stringify(r)).not.toContain("jwt");
  });

  it("counts requests only inside the window", () => {
    const w = {
      start: new Date("2026-11-27T10:00:00Z"),
      end: new Date("2026-11-27T11:00:00Z"),
    };
    expect(mapApiCounts("ref", fx.sbApiCounts, w)).toEqual([
      {
        externalId: "ref",
        name: "supabase.requests",
        value: 255,
        ts: new Date("2026-11-27T10:00:00Z"),
      },
    ]);
  });

  it("sync: paused free project sleeps, unhealthy service degrades, no calls for paused ones", async () => {
    const f = fakeFetch({
      "/projects/abcdefghijklmnopqrst/health": fx.sbHealthOk,
      "/projects/unhealthyproject0002/health": fx.sbHealthStorageDown,
      "usage.api-counts": fx.sbApiCounts,
      "/projects": fx.sbProjects,
    });
    const res = await supabaseConnector(f.impl).sync(
      { accessToken: "sbp_x" },
      {
        window: {
          start: new Date("2026-11-27T09:00:00Z"),
          end: new Date("2026-11-27T11:00:00Z"),
        },
      },
    );
    expect(res.resources.map((r) => [r.name, r.status])).toEqual([
      ["aero", "healthy"],
      ["loja-staging", "sleeping"],
      ["blog", "degraded"],
    ]);
    expect(f.calls.some((c) => c.url.includes("pausedprojectref0001"))).toBe(false);
    expect(res.metrics.filter((m) => m.externalId === "abcdefghijklmnopqrst").map((m) => m.value)).toEqual([106, 255]);
  });

  it("revoked token stops the sync with a clear message", async () => {
    const f = fakeFetch({
      "/projects": () => ({ status: 401, body: { message: "Unauthorized" } }),
    });
    await expect(supabaseConnector(f.impl).sync({ accessToken: "sbp_x" }, { window: null })).rejects.toMatchObject({
      kind: "auth",
      message: expect.stringContaining("revogado"),
    });
  });
});

describe("state change text", () => {
  it("speaks plainly", async () => {
    const { describeCloudChange } = await import("./types");
    expect(describeCloudChange("api-prod", "healthy", "sleeping")).toBe("api-prod: parado (dormindo, sem alerta)");
    expect(describeCloudChange("api-prod", "sleeping", "healthy")).toBe("api-prod: ligado de novo");
    expect(describeCloudChange("loja-db", "down", "healthy")).toBe("loja-db: voltou ao normal");
  });
});

describe("worstOf", () => {
  it("ignores sleeping resources unless all of them sleep", async () => {
    const { worstOf } = await import("../status");
    expect(worstOf(["healthy", "sleeping"])).toBe("healthy");
    expect(worstOf(["sleeping", "sleeping"])).toBe("sleeping");
    expect(worstOf(["healthy", "degraded", "down"])).toBe("down");
    expect(worstOf([])).toBe("unknown");
  });
});

describe("safe error logging", () => {
  it("never prints a credential, even when the error repeats it", async () => {
    const { safeErrorText } = await import("./types");
    const creds = { apiToken: "isca_token_super_secreto_1234567890abcdef", regions: ["us-east-1"], nested: { secretAccessKey: "SEGREDOabcdefghij0123456789ABCDEFGHIJ/+=x" } };
    const err = new TypeError('Headers.append: "Bearer isca_token_super_secreto_1234567890abcdef" is an invalid header value. key=SEGREDOabcdefghij0123456789ABCDEFGHIJ/+=x');
    const out = safeErrorText(err, creds);
    expect(out).not.toContain("isca_token_super_secreto");
    expect(out).not.toContain("SEGREDOabcdefghij");
    expect(out).toContain("TypeError");
    expect(out).toContain("•••");
  });
});

describe("poll intervals", () => {
  it("manual, minutes up to 24 h (the same choices the screen offers)", () => expect([...POLL_INTERVALS]).toEqual([0, 60, 300, 600, 1800, 3600, 10800, 21600, 43200, 86400]));
  it("every connector reads back as far as the longest interval, so no choice leaves gaps", () => {
    for (const c of [awsConnector(), cloudflareConnector(), supabaseConnector(), renderConnector(), oracleConnector()]) expect(c.maxBackfillSec).toBeGreaterThanOrEqual(MAX_BACKFILL_SEC);
  });
  it("a 24 h window still fits one GetMetricData page per call (no metric billed twice)", () => {
    const w = (h: number) => ({ start: new Date(0), end: new Date(h * 3600_000) });
    expect(metricBatchSize(w(0.25))).toBe(500);
    expect(metricBatchSize(w(24))).toBe(350); // 288 points × 350 = 100,800
  });
});

describe("Render", () => {
  const svc = (over: Partial<RenderService> = {}): RenderService => ({
    id: "srv-abc",
    name: "loja",
    type: "web_service",
    suspended: "not_suspended",
    suspenders: [],
    serviceDetails: { region: "oregon", plan: "free", url: "https://loja.onrender.com", runtime: "node" },
    ...over,
  });
  const dep = (status: string, createdAt: string) => ({ id: `dep-${createdAt}`, status: status as never, createdAt, commit: { message: "ajuste\nmais texto" } });
  const ev = (type: string, timestamp: string, reason?: unknown) => ({ id: `evt-${timestamp}`, type, timestamp, details: reason ? { reason } : {} });

  it("accepts rnd_ keys only", () => {
    expect(parseRenderCreds({ apiKey: " rnd_abcdefghijklmnopqrstuvwx " })).toEqual({ ok: true, value: { apiKey: "rnd_abcdefghijklmnopqrstuvwx" } });
    expect(parseRenderCreds({ apiKey: "sk_live_123" }).ok).toBe(false);
  });

  it("healthy with a live deploy; a free service is still healthy (sleeping is not an outage)", () => {
    const v = serviceVerdict(svc(), [dep("live", "2026-11-30T10:00:00Z")], []);
    expect(v).toMatchObject({ status: "healthy", reason: null, deploy: { status: "live", commit: "ajuste" } });
  });

  it("suspended by you = Dormindo; by billing or Render = down with the reason", () => {
    expect(serviceVerdict(svc({ suspended: "suspended", suspenders: ["user"] }), [], []).status).toBe("sleeping");
    expect(serviceVerdict(svc({ suspended: "suspended", suspenders: ["billing"] }), [], [])).toMatchObject({ status: "down", reason: "suspenso: pagamento pendente" });
  });

  it("failed deploy: atenção while the old version serves, down when nothing is live; in progress is ignored", () => {
    expect(serviceVerdict(svc(), [dep("build_failed", "2026-11-30T11:00:00Z"), dep("live", "2026-11-30T10:00:00Z")], [])).toMatchObject({
      status: "degraded",
      reason: expect.stringContaining("versão anterior continua no ar"),
    });
    expect(serviceVerdict(svc(), [dep("build_failed", "2026-11-30T11:00:00Z")], []).status).toBe("down");
    // A new deploy running after a failure: judged by the last finished one.
    expect(serviceVerdict(svc(), [dep("build_in_progress", "2026-11-30T12:00:00Z"), dep("live", "2026-11-30T10:00:00Z")], []).status).toBe("healthy");
  });

  it("server crash without recovery = down with the reason; recovered = healthy; static sites ignore server events", () => {
    const crash = ev("server_failed", "2026-11-30T11:00:00Z", { nonZeroExit: 1, oomKilled: { memoryLimit: "512Mi" } });
    const v = serviceVerdict(svc(), [dep("live", "2026-11-30T10:00:00Z")], [crash]);
    expect(v.status).toBe("down");
    expect(v.reason).toContain("o servidor caiu");
    expect(serviceVerdict(svc(), [], [crash, ev("server_available", "2026-11-30T11:02:00Z")]).status).toBe("healthy");
    expect(serviceVerdict(svc({ type: "static_site" }), [], [crash]).status).toBe("healthy");
  });

  it("free web service with no running instance = Dormindo (no alert); a crash still wins; paid or unknown stays healthy", () => {
    const live = [dep("live", "2026-11-30T10:00:00Z")];
    expect(serviceVerdict(svc(), live, [], 0)).toMatchObject({ status: "sleeping", asleep: true });
    expect(serviceVerdict(svc(), live, [], 1).status).toBe("healthy");
    expect(serviceVerdict(svc(), live, [], null).status).toBe("healthy");
    expect(serviceVerdict(svc({ serviceDetails: { plan: "starter" } }), live, [], 0).status).toBe("healthy");
    expect(serviceVerdict(svc(), live, [ev("server_failed", "2026-11-30T11:00:00Z")], 0).status).toBe("down");
  });

  it("sync asks instances only for free web services and marks the sleeping one", async () => {
    const f = fakeFetch({
      "/services?": [{ service: svc(), cursor: "c1" }, { service: svc({ id: "srv-paid", name: "api", serviceDetails: { plan: "starter", region: "oregon" } }), cursor: "c2" }],
      "/deploys": [{ deploy: dep("live", "2026-11-30T10:00:00Z") }],
      "/events": [],
      "/srv-abc/instances": [],
    });
    const res = await renderConnector(f.impl).sync({ apiKey: "rnd_x" }, { window: null });
    expect(res.resources.map((r) => [r.name, r.status])).toEqual([
      ["loja", "sleeping"],
      ["api", "healthy"],
    ]);
    expect(res.resources[0]!.meta).toMatchObject({ asleep: true });
    expect(f.calls.some((c) => c.url.includes("srv-paid/instances"))).toBe(false);
  });

  it("requests per hour: series added up per service, only inside the window", () => {
    const w = { start: new Date("2026-11-30T10:00:00Z"), end: new Date("2026-11-30T12:00:00Z") };
    const series = [
      { labels: [{ field: "resource", value: "srv-abc" }, { field: "statusCode", value: "200" }], values: [{ timestamp: "2026-11-30T10:00:00Z", value: 30 }, { timestamp: "2026-11-30T09:00:00Z", value: 99 }] },
      { labels: [{ field: "resource", value: "srv-abc" }, { field: "statusCode", value: "500" }], values: [{ timestamp: "2026-11-30T10:00:00Z", value: 2 }] },
      { labels: [{ field: "resource", value: "srv-other" }], values: [{ timestamp: "2026-11-30T10:00:00Z", value: 5 }] },
    ];
    expect(mapRequests(series, new Set(["srv-abc"]), w)).toEqual([{ externalId: "srv-abc", name: "render.requests", value: 32, ts: new Date("2026-11-30T10:00:00Z") }]);
  });

  it("sync: only GETs to api.render.com (never the service URL), wrapped lists, kinds and account label", async () => {
    const f = fakeFetch({
      "/services?": [{ service: svc(), cursor: "c1" }, { service: svc({ id: "srv-cron", name: "backup", type: "cron_job", serviceDetails: { region: "oregon", plan: "starter" } }), cursor: "c2" }],
      "/srv-abc/deploys": [{ deploy: dep("live", "2026-11-30T10:00:00Z"), cursor: "d" }],
      "/srv-cron/deploys": [{ deploy: dep("update_failed", "2026-11-30T10:00:00Z"), cursor: "d" }],
      "/srv-abc/events": [{ event: ev("server_available", "2026-11-30T10:01:00Z"), cursor: "e" }],
      "/metrics/http-requests": [{ labels: [{ field: "resource", value: "srv-abc" }], values: [{ timestamp: "2026-11-30T10:00:00Z", value: 7 }] }],
    });
    const w = { start: new Date("2026-11-30T10:00:00Z"), end: new Date("2026-11-30T11:00:00Z") };
    const res = await renderConnector(f.impl).sync({ apiKey: "rnd_x" }, { window: w, now: new Date("2026-11-30T11:10:00Z") });
    expect(res.account).toBe("2 serviços");
    expect(res.resources.map((r) => [r.kind, r.name, r.status])).toEqual([
      ["render.web_service", "loja", "healthy"],
      ["render.cron_job", "backup", "down"],
    ]);
    expect(res.resources[0]!.meta).toMatchObject({ free: true, url: "https://loja.onrender.com", deploy: { status: "live" } });
    expect(res.metrics).toEqual([{ externalId: "srv-abc", name: "render.requests", value: 7, ts: new Date("2026-11-30T10:00:00Z") }]);
    expect(f.calls.every((c) => c.url.startsWith("https://api.render.com/v1/") && !c.init?.method)).toBe(true);
    expect(f.calls.some((c) => c.url.includes("onrender.com") && !c.url.startsWith("https://api.render.com"))).toBe(false);
    expect(f.calls.some((c) => c.url.includes("srv-cron/events"))).toBe(false); // cron jobs have no server
    expect(res.warnings).toEqual([]);
  });

  it("a refused key stops the sync with a clear message", async () => {
    const f = fakeFetch({ "/services": () => ({ status: 401, body: { message: "unauthorized" } }) });
    await expect(renderConnector(f.impl).sync({ apiKey: "rnd_x" }, { window: null })).rejects.toMatchObject({ kind: "auth", message: expect.stringContaining("API key") });
  });
});
