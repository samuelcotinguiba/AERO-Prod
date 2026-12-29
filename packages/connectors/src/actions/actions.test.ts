import { describe, expect, it, vi } from "vitest";
import { ACTIONS, actionsFor, isActionId } from "./catalog";
import { ActionError, executeAction, parseActionCredentials, parseEc2Arn, verifyActionCredentials, type AwsActionsApi, type OciActionsApi } from "./execute";

const RENDER_KEY = { apiKey: "rnd_abcdefghijklmnop1234" };
const CF = { apiToken: "a".repeat(40) };
const AWS = { accessKeyId: "AKIAABCDEFGHIJKLMNOP", secretAccessKey: "s".repeat(40) };
const OCI = { tenancyOcid: "ocid1.tenancy.oc1..x", userOcid: "ocid1.user.oc1..y", fingerprint: "aa", privateKey: "k", region: "sa-saopaulo-1" };

const svc = { externalId: "srv-123", name: "api-loja", kind: "render.web_service", region: "oregon" };
const zone = { externalId: "zone9", name: "loja.com", kind: "cloudflare.zone", region: null };
const vm = { externalId: "ocid1.instance.oc1.sa-saopaulo-1.abc", name: "aero-app", kind: "oci.instance", region: "sa-saopaulo-1" };
const ec2 = { externalId: "arn:aws:ec2:sa-east-1:123456789012:instance/i-0abc123", name: "web-1", kind: "ec2.instance", region: "sa-east-1" };

/** A fetch that records calls and answers with the given status/body. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("catalog", () => {
  it("ids are unique and recognized", () => {
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length);
    expect(isActionId("render.restart")).toBe(true);
    expect(isActionId("render.delete")).toBe(false);
  });

  it("only offers actions switched on, of the right kind and state", () => {
    const web = { provider: "render", kind: "render.web_service", status: "down" as const };
    expect(actionsFor(web, ["render.restart", "render.redeploy"]).map((a) => a.id)).toEqual(["render.restart", "render.redeploy"]);
    expect(actionsFor(web, ["render.redeploy"]).map((a) => a.id)).toEqual(["render.redeploy"]);
    expect(actionsFor({ ...web, kind: "render.static_site" }, ["render.restart", "render.redeploy"]).map((a) => a.id)).toEqual(["render.redeploy"]);
    expect(actionsFor({ ...web, kind: "render.cron_job" }, ["render.restart", "render.redeploy"])).toEqual([]);
    expect(actionsFor(web, [])).toEqual([]);
  });

  it("a stopped VM can only be started, a running one only rebooted", () => {
    const all = ["oracle.softreset", "oracle.start"];
    expect(actionsFor({ provider: "oracle", kind: "oci.instance", status: "sleeping" }, all).map((a) => a.id)).toEqual(["oracle.start"]);
    expect(actionsFor({ provider: "oracle", kind: "oci.instance", status: "down" }, all).map((a) => a.id)).toEqual(["oracle.softreset"]);
    expect(actionsFor({ provider: "oracle", kind: "oci.volume", status: "down" }, all)).toEqual([]);
  });
});

describe("credentials", () => {
  it("reuses the read shapes and refuses the Cloudflare global key", () => {
    expect(parseActionCredentials("render", RENDER_KEY).ok).toBe(true);
    expect(parseActionCredentials("render", { apiKey: "abc" }).ok).toBe(false);
    expect(parseActionCredentials("cloudflare", { apiToken: "0123456789abcdef0123456789abcdef01234" }).ok).toBe(false);
    expect(parseActionCredentials("aws", AWS)).toEqual({ ok: true, value: AWS });
    expect(parseActionCredentials("aws", { ...AWS, accessKeyId: "ASIAABCDEFGHIJKLMNOP" }).ok).toBe(false);
  });

  it("reads region and id from an EC2 ARN", () => {
    expect(parseEc2Arn(ec2.externalId)).toEqual({ region: "sa-east-1", instanceId: "i-0abc123" });
    expect(parseEc2Arn("arn:aws:rds:sa-east-1:1:db:x")).toBeNull();
  });
});

describe("Render", () => {
  it("restart: POST /services/{id}/restart with the write key", async () => {
    const { f, calls } = fakeFetch(200, null);
    const out = await executeAction("render.restart", RENDER_KEY, svc, "row-1", { fetch: f });
    expect(calls[0]!.url).toBe("https://api.render.com/v1/services/srv-123/restart");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${RENDER_KEY.apiKey}`);
    expect(out.message).toContain("api-loja");
  });

  it("redeploy: POST /deploys without clearing the build cache, keeps the deploy id", async () => {
    const { f, calls } = fakeFetch(201, { id: "dep-9", status: "created" });
    const out = await executeAction("render.redeploy", RENDER_KEY, svc, "row-1", { fetch: f });
    expect(calls[0]!.url).toBe("https://api.render.com/v1/services/srv-123/deploys");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ clearCache: "do_not_clear" });
    expect(out.ref).toBe("dep-9");
  });

  it("explains a read-only key and a missing service", async () => {
    await expect(executeAction("render.restart", RENDER_KEY, svc, "r", { fetch: fakeFetch(403, {}).f })).rejects.toMatchObject({ kind: "permission" });
    await expect(executeAction("render.restart", RENDER_KEY, svc, "r", { fetch: fakeFetch(404, {}).f })).rejects.toMatchObject({ kind: "not_found" });
  });

  it("refuses an action on the wrong kind before calling anything", async () => {
    const { f } = fakeFetch(200, null);
    await expect(executeAction("render.restart", RENDER_KEY, { ...svc, kind: "render.static_site" }, "r", { fetch: f })).rejects.toBeInstanceOf(ActionError);
    expect(f).not.toHaveBeenCalled();
  });

  it("network failure says nothing was confirmed", async () => {
    const f = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(executeAction("render.restart", RENDER_KEY, svc, "r", { fetch: f })).rejects.toThrow(/Nada foi confirmado/);
  });

  it("verify lists owners only (GET)", async () => {
    const { f, calls } = fakeFetch(200, [{ owner: { name: "Samuel" } }]);
    expect(await verifyActionCredentials("render", RENDER_KEY, { fetch: f })).toBe("Render · Samuel");
    expect(calls[0]!.init.method).toBeUndefined();
  });
});

describe("Cloudflare", () => {
  it("purges everything and nothing else", async () => {
    const { f, calls } = fakeFetch(200, { success: true, result: { id: "zone9" } });
    await executeAction("cloudflare.purge_cache", CF, zone, "r", { fetch: f });
    expect(calls[0]!.url).toBe("https://api.cloudflare.com/client/v4/zones/zone9/purge_cache");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ purge_everything: true });
  });

  it("429 explains the free-plan limit", async () => {
    await expect(executeAction("cloudflare.purge_cache", CF, zone, "r", { fetch: fakeFetch(429, { success: false }).f })).rejects.toThrow(/5 por minuto/);
  });

  it("verify needs an active token", async () => {
    expect(await verifyActionCredentials("cloudflare", CF, { fetch: fakeFetch(200, { result: { status: "active" } }).f })).toContain("ativo");
    await expect(verifyActionCredentials("cloudflare", CF, { fetch: fakeFetch(200, { result: { status: "disabled" } }).f })).rejects.toMatchObject({ kind: "auth" });
  });
});

describe("Oracle", () => {
  const api = (impl: Partial<OciActionsApi>): (() => OciActionsApi) => () => ({ tenancyName: async () => "minha", instanceAction: async () => "STARTING", ...impl });

  it("SOFTRESET with the row id as retry token", async () => {
    const instanceAction = vi.fn(async () => "STOPPING");
    const out = await executeAction("oracle.softreset", OCI, vm, "row-77", { oci: api({ instanceAction }) });
    expect(instanceAction).toHaveBeenCalledWith(vm.externalId, "SOFTRESET", "row-77");
    expect(out.ref).toBe("STOPPING");
  });

  it("START out of capacity is explained", async () => {
    const instanceAction = async () => {
      throw Object.assign(new Error("Out of host capacity."), { statusCode: 500 });
    };
    await expect(executeAction("oracle.start", OCI, vm, "r", { oci: api({ instanceAction }) })).rejects.toThrow(/capacidade/);
  });

  it("missing policy → permission", async () => {
    const instanceAction = async () => {
      throw Object.assign(new Error("x"), { statusCode: 404, serviceCode: "NotAuthorizedOrNotFound" });
    };
    await expect(executeAction("oracle.softreset", OCI, vm, "r", { oci: api({ instanceAction }) })).rejects.toMatchObject({ kind: "permission" });
  });

  it("verify only reads the tenancy", async () => {
    const instanceAction = vi.fn();
    expect(await verifyActionCredentials("oracle", OCI, { oci: api({ instanceAction }) })).toBe("Oracle · minha");
    expect(instanceAction).not.toHaveBeenCalled();
  });
});

describe("AWS", () => {
  const make = (impl: Partial<AwsActionsApi>) => {
    const regions: string[] = [];
    return { regions, aws: (_c: unknown, region: string): AwsActionsApi => (regions.push(region), { identity: async () => "123456789012", reboot: async () => {}, ...impl }) };
  };

  it("reboots in the instance's own region", async () => {
    const reboot = vi.fn(async () => {});
    const m = make({ reboot });
    await executeAction("aws.ec2.reboot", AWS, ec2, "r", { aws: m.aws });
    expect(m.regions).toEqual(["sa-east-1"]);
    expect(reboot).toHaveBeenCalledWith("i-0abc123", false);
  });

  it("verify does a DryRun: DryRunOperation = allowed, UnauthorizedOperation = missing policy", async () => {
    const allowed = make({ reboot: async () => Promise.reject(Object.assign(new Error(), { name: "DryRunOperation" })) });
    expect(await verifyActionCredentials("aws", AWS, { aws: allowed.aws, ec2Arn: ec2.externalId })).toContain("reinício permitido");
    const denied = make({ reboot: async () => Promise.reject(Object.assign(new Error(), { name: "UnauthorizedOperation" })) });
    await expect(verifyActionCredentials("aws", AWS, { aws: denied.aws, ec2Arn: ec2.externalId })).rejects.toMatchObject({ kind: "permission" });
  });

  it("verify without any EC2 known only checks the key", async () => {
    const reboot = vi.fn();
    const m = make({ reboot });
    expect(await verifyActionCredentials("aws", AWS, { aws: m.aws })).toBe("AWS · conta 1234…9012");
    expect(reboot).not.toHaveBeenCalled();
  });
});
