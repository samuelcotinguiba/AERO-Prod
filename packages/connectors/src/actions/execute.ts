/**
 * Who runs an APPROVED action (Parte 6c), server only. Called by the worker after a human approved it,
 * with the integration's separate write credential (never the read key). Each provider goes through an
 * injectable API so tests replay responses without network.
 *
 * Endpoints checked on the official docs on 08/12/2026:
 *  - Render: POST /v1/services/{id}/restart (200) and POST /v1/services/{id}/deploys {clearCache} (201/202)
 *    https://api-docs.render.com/reference/restart-service · https://api-docs.render.com/reference/create-deploy
 *  - Cloudflare: POST /client/v4/zones/{zone}/purge_cache {"purge_everything": true}, token permission
 *    "Cache Purge"; Free plan: 5 purge-everything requests per minute.
 *    https://developers.cloudflare.com/api/resources/cache/methods/purge/
 *  - Oracle: InstanceAction START / SOFTRESET (oci-core SDK docs); needs INSTANCE_POWER_ACTIONS = "use instances".
 *    https://docs.oracle.com/en-us/iaas/Content/Identity/Reference/corepolicyreference.htm
 *  - AWS: RebootInstances, DryRun answers DryRunOperation (allowed) or UnauthorizedOperation.
 *    https://docs.aws.amazon.com/AWSEC2/latest/APIReference/API_RebootInstances.html
 */
import { parseCloudflareCreds, type CloudflareCreds } from "../cloud/cloudflare";
import { parseOracleCreds, type OracleCreds } from "../cloud/oracle";
import { parseRenderCreds, type RenderCreds } from "../cloud/render";
import { fail, ok } from "../cloud/types";
import type { Result } from "../types";
import { actionDef, type ActionId, type ActionProvider } from "./catalog";

/** A failure with a message the person can act on (pt-BR, never a secret). */
export class ActionError extends Error {
  constructor(
    message: string,
    public kind: "auth" | "permission" | "not_found" | "rate_limit" | "network" | "provider" | "invalid",
  ) {
    super(message);
    this.name = "ActionError";
  }
}

export interface AwsActionCreds {
  accessKeyId: string;
  secretAccessKey: string;
}
export type ActionCreds = RenderCreds | CloudflareCreds | OracleCreds | AwsActionCreds;

/** The resource the action targets, as the worker has it in `resources`. */
export interface ActionTarget {
  externalId: string;
  name: string;
  kind: string;
  region: string | null;
}

export interface ActionOutcome {
  /** pt-BR, shown on the incident page ("Reinício pedido ao Render."). */
  message: string;
  /** Provider reference (deploy id, final state), never a secret. */
  ref?: string;
}

export interface OciActionsApi {
  tenancyName(): Promise<string>;
  /** Returns the instance lifecycle state the API answered with. */
  instanceAction(instanceId: string, action: "START" | "SOFTRESET", retryToken: string): Promise<string>;
}
export interface AwsActionsApi {
  identity(): Promise<string>;
  /** Throws the SDK error; with dryRun, a DryRunOperation error means "allowed". */
  reboot(instanceId: string, dryRun: boolean): Promise<void>;
}

export interface ActionDeps {
  fetch?: typeof fetch;
  oci?: (creds: OracleCreds) => OciActionsApi;
  aws?: (creds: AwsActionCreds, region: string) => AwsActionsApi;
}

/* ───────────── credentials ───────────── */

export function parseAwsActionCreds(input: unknown): Result<AwsActionCreds> {
  const i = (input ?? {}) as Record<string, unknown>;
  const accessKeyId = String(i.accessKeyId ?? "").trim();
  const secretAccessKey = String(i.secretAccessKey ?? "").trim();
  if (!/^AKIA[A-Z0-9]{16}$/.test(accessKeyId)) return fail("O Access Key ID tem 20 caracteres e começa com AKIA (chave de um usuário IAM, não temporária).");
  if (!/^[A-Za-z0-9/+=]{40}$/.test(secretAccessKey)) return fail("O Secret Access Key tem 40 caracteres. Copie de novo, sem espaços.");
  return ok({ accessKeyId, secretAccessKey });
}

/** Shape check of the write credential (no network). Same shapes as the read keys, except AWS (no regions). */
export function parseActionCredentials(provider: ActionProvider, input: unknown): Result<ActionCreds> {
  switch (provider) {
    case "render":
      return parseRenderCreds(input);
    case "cloudflare":
      return parseCloudflareCreds(input);
    case "oracle":
      return parseOracleCreds(input);
    case "aws":
      return parseAwsActionCreds(input);
  }
}

/** "arn:aws:ec2:sa-east-1:123:instance/i-0abc" → { region, instanceId }. */
export function parseEc2Arn(arn: string): { region: string; instanceId: string } | null {
  const m = /^arn:aws:ec2:([a-z0-9-]+):\d*:instance\/(i-[0-9a-f]+)$/.exec(arn);
  return m ? { region: m[1]!, instanceId: m[2]! } : null;
}

/* ───────────── HTTP providers ───────────── */

const RENDER = "https://api.render.com/v1";
const CF = "https://api.cloudflare.com/client/v4";

async function http(f: typeof fetch, url: string, init: RequestInit, who: string): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new ActionError(`Sem resposta ${who}. Nada foi confirmado; confira no painel do provedor antes de tentar de novo.`, "network");
  }
  return { status: res.status, body: await res.json().catch(() => null) };
}

function renderFail(status: number, body: unknown): never {
  const msg = String((body as { message?: unknown } | null)?.message ?? "");
  if (status === 401) throw new ActionError("O Render recusou a chave de ações. Troque a chave em Integrações → Render → Ações do Claude.", "auth");
  if (status === 403) throw new ActionError("A chave de ações do Render não tem permissão para isso (talvez tenha sido criada como \"Read only\").", "permission");
  if (status === 404 || status === 410) throw new ActionError("O serviço não existe mais no Render.", "not_found");
  if (status === 429) throw new ActionError("O Render pediu para ir mais devagar (429). Tente de novo em alguns minutos.", "rate_limit");
  if (status === 400 && /cron/i.test(msg)) throw new ActionError("O Render não aceita esta ação para cron jobs.", "invalid");
  throw new ActionError(`O Render respondeu ${status}. Nada foi confirmado; confira no painel do Render.`, "provider");
}

function cfFail(status: number, body: unknown): never {
  const code = (body as { errors?: { code?: number }[] } | null)?.errors?.[0]?.code;
  if (status === 401 || code === 1000 || code === 10000) throw new ActionError("A Cloudflare recusou o token de ações. Troque o token em Integrações → Cloudflare → Ações do Claude.", "auth");
  if (status === 403) throw new ActionError("O token de ações da Cloudflare não tem a permissão \"Cache Purge\" nesta zona.", "permission");
  if (status === 404) throw new ActionError("A zona não existe mais nesta conta da Cloudflare.", "not_found");
  if (status === 429) throw new ActionError("A Cloudflare limita a limpeza total de cache (no plano grátis, 5 por minuto). Tente de novo em 1 minuto.", "rate_limit");
  throw new ActionError(`A Cloudflare respondeu ${status}. Nada foi confirmado; confira no painel da Cloudflare.`, "provider");
}

/* ───────────── SDK providers ───────────── */

/** The real OCI calls (official SDK, loaded on demand). */
export function sdkOciActions(creds: OracleCreds): OciActionsApi {
  const load = async () => {
    const [common, identity, core] = await Promise.all([import("oci-common"), import("oci-identity"), import("oci-core")]);
    const auth = new common.SimpleAuthenticationDetailsProvider(creds.tenancyOcid, creds.userOcid, creds.fingerprint, creds.privateKey, null, common.Region.fromRegionId(creds.region));
    const id = new identity.IdentityClient({ authenticationDetailsProvider: auth });
    const compute = new core.ComputeClient({ authenticationDetailsProvider: auth });
    id.regionId = creds.region;
    compute.regionId = creds.region;
    return { id, compute };
  };
  let clients: ReturnType<typeof load> | null = null;
  const c = () => (clients ??= load());
  return {
    async tenancyName() {
      return (await (await c()).id.getTenancy({ tenancyId: creds.tenancyOcid })).tenancy.name ?? "";
    },
    async instanceAction(instanceId, action, retryToken) {
      const r = await (await c()).compute.instanceAction({ instanceId, action, opcRetryToken: retryToken });
      return String(r.instance.lifecycleState ?? "");
    },
  };
}

/** The real AWS calls (SDK v3). */
export function sdkAwsActions(creds: AwsActionCreds, region: string): AwsActionsApi {
  const base = { credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey }, maxAttempts: 2, region };
  return {
    async identity() {
      const { STSClient, GetCallerIdentityCommand } = await import("@aws-sdk/client-sts");
      return (await new STSClient(base).send(new GetCallerIdentityCommand({}))).Account ?? "";
    },
    async reboot(instanceId, dryRun) {
      const { EC2Client, RebootInstancesCommand } = await import("@aws-sdk/client-ec2");
      await new EC2Client(base).send(new RebootInstancesCommand({ InstanceIds: [instanceId], DryRun: dryRun }));
    },
  };
}

function ociFail(err: unknown): never {
  const e = err as { statusCode?: number; serviceCode?: string; message?: string };
  if (e?.statusCode === 401) throw new ActionError("A Oracle recusou a chave de ações. Confira o usuário, a impressão digital e a chave privada.", "auth");
  if (e?.statusCode === 404 || e?.statusCode === 403)
    throw new ActionError("A política da Oracle não permite esta ação, ou a instância não existe mais. O grupo de ações precisa de \"use instances\".", "permission");
  if (e?.statusCode === 409) throw new ActionError("A instância está mudando de estado agora (409). Espere ela terminar e tente de novo.", "invalid");
  if (e?.statusCode === 429) throw new ActionError("A Oracle pediu para ir mais devagar (429). Tente de novo em alguns minutos.", "rate_limit");
  if (e?.statusCode === 500 && /capacity/i.test(e?.message ?? "")) throw new ActionError("A Oracle está sem capacidade livre para ligar esta VM agora (Out of host capacity). Tente de novo mais tarde.", "provider");
  if (e?.statusCode === undefined || e.statusCode === -1 || e.statusCode >= 500) throw new ActionError("Sem resposta da Oracle. Nada foi confirmado; confira no console antes de tentar de novo.", "network");
  throw new ActionError(`A Oracle recusou a ação: ${e?.serviceCode ?? e.statusCode}.`, "provider");
}

const AWS_AUTH = new Set(["InvalidClientTokenId", "SignatureDoesNotMatch", "AuthFailure", "UnrecognizedClientException", "InvalidAccessKeyId"]);
function awsFail(err: unknown): never {
  const name = (err as { name?: string; Code?: string })?.name ?? (err as { Code?: string })?.Code ?? "";
  if (AWS_AUTH.has(name)) throw new ActionError("A AWS recusou a chave de ações. Confira o Access Key ID e o Secret do usuário de ações.", "auth");
  if (name === "UnauthorizedOperation" || name === "AccessDenied" || name === "AccessDeniedException")
    throw new ActionError("A política do usuário de ações não permite ec2:RebootInstances nesta instância.", "permission");
  if (name.startsWith("InvalidInstanceID")) throw new ActionError("A instância não existe mais na AWS.", "not_found");
  if (name === "IncorrectState" || name === "IncorrectInstanceState") throw new ActionError("A instância não está ligada, então não dá para reiniciar.", "invalid");
  if (name === "RequestLimitExceeded" || name === "Throttling") throw new ActionError("A AWS pediu para ir mais devagar. Tente de novo em alguns minutos.", "rate_limit");
  throw new ActionError("Sem resposta clara da AWS. Nada foi confirmado; confira no console da AWS antes de tentar de novo.", "network");
}

/* ───────────── verify (no side effects) ───────────── */

/**
 * Proves the write credential works, without changing anything: Render lists owners, Cloudflare verifies
 * the token, Oracle reads the tenancy, AWS asks who it is and, when an EC2 instance is known, does a
 * DryRun reboot (answers "allowed" without rebooting). Returns an account label for the screen.
 */
export async function verifyActionCredentials(provider: ActionProvider, creds: ActionCreds, opts: ActionDeps & { ec2Arn?: string } = {}): Promise<string> {
  const f = opts.fetch ?? fetch;
  switch (provider) {
    case "render": {
      const r = await http(f, `${RENDER}/owners?limit=1`, { headers: { authorization: `Bearer ${(creds as RenderCreds).apiKey}`, accept: "application/json" } }, "do Render");
      if (r.status !== 200) renderFail(r.status, r.body);
      const first = Array.isArray(r.body) ? (r.body[0] as { owner?: { name?: string } } | undefined) : undefined;
      return first?.owner?.name ? `Render · ${first.owner.name}` : "Render";
    }
    case "cloudflare": {
      const r = await http(f, `${CF}/user/tokens/verify`, { headers: { authorization: `Bearer ${(creds as CloudflareCreds).apiToken}` } }, "da Cloudflare");
      if (r.status !== 200) cfFail(r.status, r.body);
      if ((r.body as { result?: { status?: string } } | null)?.result?.status !== "active") throw new ActionError("O token de ações da Cloudflare não está ativo (expirou ou foi desativado).", "auth");
      return "Cloudflare · token ativo";
    }
    case "oracle": {
      try {
        const name = await (opts.oci ?? sdkOciActions)(creds as OracleCreds).tenancyName();
        return `Oracle · ${name || "tenancy"}`;
      } catch (err) {
        ociFail(err);
      }
    }
    // falls through never: ociFail throws
    case "aws": {
      const arn = opts.ec2Arn ? parseEc2Arn(opts.ec2Arn) : null;
      const api = (opts.aws ?? sdkAwsActions)(creds as AwsActionCreds, arn?.region ?? "us-east-1");
      let account: string;
      try {
        account = await api.identity();
      } catch (err) {
        awsFail(err);
      }
      if (arn) {
        try {
          await api.reboot(arn.instanceId, true);
        } catch (err) {
          if ((err as { name?: string }).name !== "DryRunOperation") awsFail(err);
        }
      }
      return `AWS · conta ${account.slice(0, 4)}…${account.slice(-4)}${arn ? " · reinício permitido (teste sem reiniciar)" : ""}`;
    }
  }
}

/* ───────────── execute ───────────── */

/**
 * Runs one approved action. `idempotencyKey` (the ai_actions row id) makes a retried Oracle call safe.
 * Throws ActionError with a pt-BR reason; anything else unexpected is the caller's to log safely.
 */
export async function executeAction(id: ActionId, creds: ActionCreds, target: ActionTarget, idempotencyKey: string, opts: ActionDeps = {}): Promise<ActionOutcome> {
  const def = actionDef(id);
  if (!(def.kinds as readonly string[]).includes(target.kind)) throw new ActionError(`"${def.label}" não se aplica a este tipo de recurso.`, "invalid");
  const f = opts.fetch ?? fetch;
  switch (id) {
    case "render.restart": {
      const key = (creds as RenderCreds).apiKey;
      const r = await http(f, `${RENDER}/services/${encodeURIComponent(target.externalId)}/restart`, { method: "POST", headers: { authorization: `Bearer ${key}`, accept: "application/json" } }, "do Render");
      if (r.status !== 200 && r.status !== 202) renderFail(r.status, r.body);
      return { message: `Reinício pedido ao Render. O serviço ${target.name} volta em alguns segundos.` };
    }
    case "render.redeploy": {
      const key = (creds as RenderCreds).apiKey;
      const r = await http(
        f,
        `${RENDER}/services/${encodeURIComponent(target.externalId)}/deploys`,
        { method: "POST", headers: { authorization: `Bearer ${key}`, accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ clearCache: "do_not_clear" }) },
        "do Render",
      );
      if (r.status !== 201 && r.status !== 202) renderFail(r.status, r.body);
      const deploy = r.body as { id?: string; status?: string } | null;
      return { message: `Deploy pedido ao Render${deploy?.status ? ` (${deploy.status})` : ""}. Acompanhe em Integrações → Render.`, ref: deploy?.id };
    }
    case "cloudflare.purge_cache": {
      const r = await http(
        f,
        `${CF}/zones/${encodeURIComponent(target.externalId)}/purge_cache`,
        { method: "POST", headers: { authorization: `Bearer ${(creds as CloudflareCreds).apiToken}`, "content-type": "application/json" }, body: JSON.stringify({ purge_everything: true }) },
        "da Cloudflare",
      );
      if (r.status !== 200 || (r.body as { success?: boolean } | null)?.success === false) cfFail(r.status, r.body);
      return { message: `A Cloudflare aceitou limpar todo o cache de ${target.name}. Leva até alguns segundos para valer em todo lugar.` };
    }
    case "oracle.softreset":
    case "oracle.start": {
      const action = id === "oracle.start" ? "START" : "SOFTRESET";
      let state: string;
      try {
        state = await (opts.oci ?? sdkOciActions)(creds as OracleCreds).instanceAction(target.externalId, action, idempotencyKey);
      } catch (err) {
        ociFail(err);
      }
      return { message: action === "START" ? `A Oracle está ligando ${target.name} (${state}).` : `A Oracle está reiniciando ${target.name} (${state}). Leva de 1 a 3 minutos.`, ref: state };
    }
    case "aws.ec2.reboot": {
      const arn = parseEc2Arn(target.externalId);
      if (!arn) throw new ActionError("Não deu para ler a região e o ID desta instância.", "invalid");
      try {
        await (opts.aws ?? sdkAwsActions)(creds as AwsActionCreds, arn.region).reboot(arn.instanceId, false);
      } catch (err) {
        awsFail(err);
      }
      return { message: `Reinício pedido à AWS para ${target.name} (${arn.instanceId}).` };
    }
  }
}
