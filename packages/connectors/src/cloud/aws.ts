/**
 * AWS, read-only: EC2, RDS, Lambda and load balancers per region, CloudWatch metrics and the
 * month's cost (Cost Explorer). Minimum IAM policy in docs/conectores.md.
 *
 * Every SDK call goes through `AwsApi`, so tests replay recorded responses without network.
 */
import { CloudWatchClient, GetMetricDataCommand, type MetricDataQuery, type MetricDataResult } from "@aws-sdk/client-cloudwatch";
import { CostExplorerClient, GetCostAndUsageCommand, type ResultByTime } from "@aws-sdk/client-cost-explorer";
import { EC2Client, paginateDescribeInstances, type Instance } from "@aws-sdk/client-ec2";
import { ElasticLoadBalancingV2Client, paginateDescribeLoadBalancers, type LoadBalancer } from "@aws-sdk/client-elastic-load-balancing-v2";
import { LambdaClient, paginateListFunctions, type FunctionConfiguration } from "@aws-sdk/client-lambda";
import { RDSClient, paginateDescribeDBInstances, type DBInstance } from "@aws-sdk/client-rds";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import type { HealthStatus, MetricPoint, Resource } from "../types";
import { ConnectorError, MAX_BACKFILL_SEC, fail, maskSecret, ok, pool, type CloudConnector, type CostSummary, type SyncWindow } from "./types";

export interface AwsCreds {
  accessKeyId: string;
  secretAccessKey: string;
  /** Regions to look at; Cost Explorer is global. */
  regions: string[];
}

export interface AwsApi {
  identity(): Promise<{ account: string }>;
  ec2(region: string): Promise<Instance[]>;
  rds(region: string): Promise<DBInstance[]>;
  lambda(region: string): Promise<FunctionConfiguration[]>;
  loadBalancers(region: string): Promise<LoadBalancer[]>;
  metricData(region: string, queries: MetricDataQuery[], window: SyncWindow): Promise<MetricDataResult[]>;
  costs(start: string, end: string): Promise<ResultByTime[]>;
}

const MAX_PAGES = 10;
async function all<T>(pages: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const p of pages) {
    out.push(p);
    if (out.length >= MAX_PAGES) break;
  }
  return out;
}

/** The real thing: AWS SDK v3 clients, created per region on demand. */
export function sdkAwsApi(creds: AwsCreds): AwsApi {
  const credentials = {
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
  };
  const base = { credentials, maxAttempts: 2 };
  return {
    async identity() {
      const r = await new STSClient({
        ...base,
        region: creds.regions[0] ?? "us-east-1",
      }).send(new GetCallerIdentityCommand({}));
      return { account: r.Account ?? "" };
    },
    async ec2(region) {
      const pages = await all(paginateDescribeInstances({ client: new EC2Client({ ...base, region }), pageSize: 200 }, {}));
      return pages.flatMap((p) => p.Reservations ?? []).flatMap((r) => r.Instances ?? []);
    },
    async rds(region) {
      const pages = await all(paginateDescribeDBInstances({ client: new RDSClient({ ...base, region }), pageSize: 100 }, {}));
      return pages.flatMap((p) => p.DBInstances ?? []);
    },
    async lambda(region) {
      const pages = await all(paginateListFunctions({ client: new LambdaClient({ ...base, region }), pageSize: 50 }, {}));
      return pages.flatMap((p) => p.Functions ?? []);
    },
    async loadBalancers(region) {
      const pages = await all(
        paginateDescribeLoadBalancers(
          {
            client: new ElasticLoadBalancingV2Client({ ...base, region }),
            pageSize: 100,
          },
          {},
        ),
      );
      return pages.flatMap((p) => p.LoadBalancers ?? []);
    },
    async metricData(region, queries, window) {
      const client = new CloudWatchClient({ ...base, region });
      const out: MetricDataResult[] = [];
      let NextToken: string | undefined;
      let pages = 0;
      do {
        const r = await client.send(
          new GetMetricDataCommand({
            MetricDataQueries: queries,
            StartTime: window.start,
            EndTime: window.end,
            ScanBy: "TimestampAscending",
            NextToken,
          }),
        );
        out.push(...(r.MetricDataResults ?? []));
        NextToken = r.NextToken;
      } while (NextToken && ++pages < MAX_PAGES);
      return out;
    },
    async costs(start, end) {
      // Cost Explorer lives in us-east-1 for every account.
      const r = await new CostExplorerClient({
        ...base,
        region: "us-east-1",
      }).send(
        new GetCostAndUsageCommand({
          TimePeriod: { Start: start, End: end },
          Granularity: "MONTHLY",
          Metrics: ["UnblendedCost"],
          GroupBy: [{ Type: "DIMENSION", Key: "SERVICE" }],
        }),
      );
      return r.ResultsByTime ?? [];
    },
  };
}

/* ───────────── errors ───────────── */

const AUTH = new Set(["InvalidClientTokenId", "SignatureDoesNotMatch", "UnrecognizedClientException", "InvalidAccessKeyId", "IncompleteSignature", "AuthFailure", "InvalidSignatureException"]);
const DENIED = new Set(["AccessDenied", "AccessDeniedException", "UnauthorizedOperation", "UnauthorizedException", "AuthorizationError"]);

/** SDK error → Portuguese message that says what to fix. `action` is the IAM action involved. */
export function awsError(err: unknown, action: string, region?: string): ConnectorError {
  const e = err as {
    name?: string;
    code?: string;
    message?: string;
    cause?: { code?: string };
  };
  const name = e?.name ?? "";
  if (name === "ExpiredToken" || name === "ExpiredTokenException") return new ConnectorError("A chave da AWS expirou. Gere uma nova chave de acesso no IAM e troque aqui.", "auth");
  if (AUTH.has(name)) return new ConnectorError("A AWS recusou a chave. Confira o Access Key ID e o Secret (sem espaços) e se a chave está ativa no IAM.", "auth");
  if (DENIED.has(name))
    return new ConnectorError(`A política IAM não permite ${action}${region ? ` em ${region}` : ""}. Acrescente essa ação à política do usuário (veja docs/conectores.md).`, "permission");
  if (name === "OptInRequired") return new ConnectorError(`A região ${region ?? ""} não está ativada nesta conta. Tire-a da lista de regiões.`.replace("  ", " "), "provider");
  if (name === "DataUnavailableException") return new ConnectorError("O Cost Explorer ainda não tem dados (ele leva até 24 h depois de ativado).", "provider");
  const code = e?.code ?? e?.cause?.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ECONNREFUSED" || code === "ETIMEDOUT" || name === "TimeoutError")
    return new ConnectorError(`Sem resposta da AWS${region ? ` (${region})` : ""}. Tentaremos de novo na próxima coleta.`, "network");
  return new ConnectorError(`Erro da AWS em ${action}${region ? ` (${region})` : ""}: ${name || e?.message || "desconhecido"}.`, "provider");
}

/* ───────────── mapping (pure, tested with fixtures) ───────────── */

export function ec2Status(state?: string): HealthStatus {
  switch (state) {
    case "running":
      return "healthy";
    case "stopped":
    case "stopping":
      return "sleeping"; // stopped on purpose; never alerts by itself
    case "pending":
      return "unknown";
    case "shutting-down":
      return "degraded";
    default:
      return "unknown";
  }
}

export function rdsStatus(state?: string): HealthStatus {
  if (!state) return "unknown";
  if (state === "available" || state === "backing-up" || state === "storage-optimization") return "healthy";
  if (state === "stopped" || state === "stopping") return "sleeping";
  if (state === "failed" || state === "storage-full" || state === "restore-error" || state === "inaccessible-encryption-credentials" || state.startsWith("incompatible-")) return "down";
  return "degraded"; // starting, modifying, rebooting, upgrading, maintenance…
}

export function lambdaStatus(state?: string): HealthStatus {
  if (!state || state === "Active") return "healthy"; // older functions report no State
  if (state === "Failed") return "down";
  if (state === "Inactive") return "sleeping";
  return "unknown";
}

export function lbStatus(state?: string): HealthStatus {
  if (state === "active") return "healthy";
  if (state === "active_impaired") return "degraded";
  if (state === "failed") return "down";
  return "unknown";
}

export function mapAws(
  region: string,
  account: string,
  data: {
    ec2?: Instance[];
    rds?: DBInstance[];
    lambda?: FunctionConfiguration[];
    lbs?: LoadBalancer[];
  },
): Resource[] {
  const out: Resource[] = [];
  for (const i of data.ec2 ?? []) {
    if (!i.InstanceId || i.State?.Name === "terminated") continue;
    const name = i.Tags?.find((t) => t.Key === "Name")?.Value || i.InstanceId;
    out.push({
      externalId: `arn:aws:ec2:${region}:${account}:instance/${i.InstanceId}`,
      kind: "ec2.instance",
      name,
      region,
      status: ec2Status(i.State?.Name),
      meta: {
        id: i.InstanceId,
        type: i.InstanceType,
        state: i.State?.Name,
        zone: i.Placement?.AvailabilityZone,
      },
    });
  }
  for (const d of data.rds ?? []) {
    if (!d.DBInstanceArn || !d.DBInstanceIdentifier || d.DBInstanceStatus === "deleting") continue;
    out.push({
      externalId: d.DBInstanceArn,
      kind: "rds.instance",
      name: d.DBInstanceIdentifier,
      region,
      status: rdsStatus(d.DBInstanceStatus),
      meta: {
        id: d.DBInstanceIdentifier,
        engine: d.Engine,
        version: d.EngineVersion,
        class: d.DBInstanceClass,
        state: d.DBInstanceStatus,
      },
    });
  }
  for (const f of data.lambda ?? []) {
    if (!f.FunctionArn || !f.FunctionName) continue;
    out.push({
      externalId: f.FunctionArn,
      kind: "lambda.function",
      name: f.FunctionName,
      region,
      status: lambdaStatus(f.State),
      meta: {
        id: f.FunctionName,
        runtime: f.Runtime,
        memoryMb: f.MemorySize,
        state: f.State ?? "Active",
      },
    });
  }
  for (const lb of data.lbs ?? []) {
    if (!lb.LoadBalancerArn || !lb.LoadBalancerName) continue;
    out.push({
      externalId: lb.LoadBalancerArn,
      kind: lb.Type === "network" ? "elb.nlb" : "elb.alb",
      name: lb.LoadBalancerName,
      region,
      status: lbStatus(lb.State?.Code),
      // CloudWatch names the balancer by the tail of its ARN: "app/name/id".
      meta: {
        id: lb.LoadBalancerArn.split(":loadbalancer/")[1] ?? lb.LoadBalancerName,
        type: lb.Type,
        scheme: lb.Scheme,
        state: lb.State?.Code,
        dns: lb.DNSName,
      },
    });
  }
  return out;
}

/** What we read from CloudWatch for each kind: our metric name ← namespace/metric (stat) × scale. */
export const AWS_METRICS: Record<
  string,
  {
    name: string;
    namespace: string;
    metric: string;
    dim: string;
    stat: "Average" | "Sum" | "Maximum";
    scale?: number;
  }[]
> = {
  "ec2.instance": [
    {
      name: "cpu.percent",
      namespace: "AWS/EC2",
      metric: "CPUUtilization",
      dim: "InstanceId",
      stat: "Average",
    },
  ],
  "rds.instance": [
    {
      name: "cpu.percent",
      namespace: "AWS/RDS",
      metric: "CPUUtilization",
      dim: "DBInstanceIdentifier",
      stat: "Average",
    },
    {
      name: "db.connections",
      namespace: "AWS/RDS",
      metric: "DatabaseConnections",
      dim: "DBInstanceIdentifier",
      stat: "Average",
    },
  ],
  "lambda.function": [
    {
      name: "lambda.invocations",
      namespace: "AWS/Lambda",
      metric: "Invocations",
      dim: "FunctionName",
      stat: "Sum",
    },
    {
      name: "lambda.errors",
      namespace: "AWS/Lambda",
      metric: "Errors",
      dim: "FunctionName",
      stat: "Sum",
    },
    {
      name: "lambda.duration_ms",
      namespace: "AWS/Lambda",
      metric: "Duration",
      dim: "FunctionName",
      stat: "Average",
    },
  ],
  "elb.alb": [
    {
      name: "http.requests",
      namespace: "AWS/ApplicationELB",
      metric: "RequestCount",
      dim: "LoadBalancer",
      stat: "Sum",
    },
    {
      name: "http.5xx",
      namespace: "AWS/ApplicationELB",
      metric: "HTTPCode_ELB_5XX_Count",
      dim: "LoadBalancer",
      stat: "Sum",
    },
    {
      name: "http.latency_ms",
      namespace: "AWS/ApplicationELB",
      metric: "TargetResponseTime",
      dim: "LoadBalancer",
      stat: "Average",
      scale: 1000,
    },
  ],
};

/** Each metric requested costs money (GetMetricData): only for resources that are running. */
export const MAX_METRIC_RESOURCES = 50;
export const PERIOD_SEC = 300;

/**
 * Metrics per GetMetricData call: at most 500, and few enough that every point of the window fits in
 * one page (100,800 data points per call), so no metric is requested (and billed) twice through NextToken.
 */
export function metricBatchSize(window: SyncWindow): number {
  const points = Math.max(1, Math.ceil((window.end.getTime() - window.start.getTime()) / (PERIOD_SEC * 1000)));
  return Math.max(1, Math.min(500, Math.floor(100_800 / points)));
}

export function metricQueries(resources: Resource[]): {
  queries: MetricDataQuery[];
  index: Map<string, { externalId: string; name: string; scale: number }>;
} {
  const queries: MetricDataQuery[] = [];
  const index = new Map<string, { externalId: string; name: string; scale: number }>();
  const active = resources.filter((r) => AWS_METRICS[r.kind] && (r.status === "healthy" || r.status === "degraded")).slice(0, MAX_METRIC_RESOURCES);
  for (const r of active) {
    for (const m of AWS_METRICS[r.kind]!) {
      const id = `m${queries.length}`;
      queries.push({
        Id: id,
        MetricStat: {
          Metric: {
            Namespace: m.namespace,
            MetricName: m.metric,
            Dimensions: [{ Name: m.dim, Value: String(r.meta?.id) }],
          },
          Period: PERIOD_SEC,
          Stat: m.stat,
        },
        ReturnData: true,
      });
      index.set(id, {
        externalId: r.externalId,
        name: m.name,
        scale: m.scale ?? 1,
      });
    }
  }
  return { queries, index };
}

export function mapMetricResults(results: MetricDataResult[], index: ReturnType<typeof metricQueries>["index"]): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (const r of results) {
    const q = r.Id ? index.get(r.Id) : undefined;
    if (!q) continue;
    (r.Timestamps ?? []).forEach((ts, i) => {
      const v = r.Values?.[i];
      if (v !== undefined && Number.isFinite(v))
        out.push({
          externalId: q.externalId,
          name: q.name,
          value: Math.round(v * q.scale * 1000) / 1000,
          ts: new Date(ts),
        });
    });
  }
  return out;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Month-to-date in UTC (Cost Explorer's calendar): first day → tomorrow (end exclusive). */
export function costPeriod(now: Date) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return { start: isoDay(start), end: isoDay(end) };
}

export function summarizeCosts(rows: ResultByTime[], now: Date): CostSummary {
  const period = costPeriod(now);
  const byService = new Map<string, number>();
  let currency = "USD";
  for (const row of rows)
    for (const g of row.Groups ?? []) {
      const m = g.Metrics?.UnblendedCost;
      if (!m?.Amount) continue;
      currency = m.Unit ?? currency;
      const name = g.Keys?.[0] ?? "Outros";
      byService.set(name, (byService.get(name) ?? 0) + Number(m.Amount));
    }
  const services = [...byService.entries()]
    .map(([name, amount]) => ({ name, amount: Math.round(amount * 100) / 100 }))
    .filter((s) => s.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const monthToDate = Math.round(services.reduce((a, s) => a + s.amount, 0) * 100) / 100;
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsedDays = (now.getTime() - monthStart) / 86_400_000;
  // Under 2 days the projection is noise.
  const forecast = elapsedDays >= 2 ? Math.round((monthToDate / elapsedDays) * daysInMonth * 100) / 100 : null;
  return {
    currency,
    monthToDate,
    forecast,
    byService: services.slice(0, 8),
    period,
    fetchedAt: now.toISOString(),
  };
}

/* ───────────── credentials ───────────── */

const REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;

export function parseAwsCreds(input: unknown): ReturnType<CloudConnector<AwsCreds>["parseCredentials"]> {
  const i = (input ?? {}) as Record<string, unknown>;
  const accessKeyId = String(i.accessKeyId ?? "").trim();
  const secretAccessKey = String(i.secretAccessKey ?? "").trim();
  const raw = Array.isArray(i.regions) ? i.regions : String(i.regions ?? "us-east-1").split(/[\s,]+/);
  const regions = [...new Set(raw.map((r) => String(r).trim().toLowerCase()).filter(Boolean))];
  if (!/^(AKIA|ASIA)[A-Z0-9]{16}$/.test(accessKeyId)) return fail("O Access Key ID tem 20 caracteres e começa com AKIA.");
  if (accessKeyId.startsWith("ASIA")) return fail("Chaves temporárias (ASIA…) expiram em horas. Crie uma chave de acesso de um usuário IAM (AKIA…).");
  if (!/^[A-Za-z0-9/+=]{40}$/.test(secretAccessKey)) return fail("O Secret Access Key tem 40 caracteres. Copie de novo, sem espaços.");
  if (!regions.length) return fail("Informe ao menos uma região, por exemplo us-east-1.");
  const bad = regions.find((r) => !REGION.test(r));
  if (bad) return fail(`Região inválida: ${bad}. Use o código, como us-east-1 ou sa-east-1.`);
  if (regions.length > 6) return fail("Até 6 regiões por conexão.");
  return ok({ accessKeyId, secretAccessKey, regions });
}

/* ───────────── connector ───────────── */

const SERVICES = [
  { key: "ec2", action: "ec2:DescribeInstances", label: "instâncias EC2" },
  { key: "rds", action: "rds:DescribeDBInstances", label: "bancos RDS" },
  { key: "lambda", action: "lambda:ListFunctions", label: "funções Lambda" },
  {
    key: "lbs",
    action: "elasticloadbalancing:DescribeLoadBalancers",
    label: "load balancers",
  },
] as const;

export function awsConnector(apiFor: (c: AwsCreds) => AwsApi = sdkAwsApi): CloudConnector<AwsCreds> {
  return {
    id: "aws",
    displayName: "AWS",
    // Every sync requests CloudWatch metrics (US$ 0,01 per 1 000): 10 min keeps a small account under US$ 1/month.
    pollIntervalSec: 600,
    stepSec: PERIOD_SEC,
    lagSec: 300,
    maxBackfillSec: MAX_BACKFILL_SEC,
    parseCredentials: parseAwsCreds,

    async sync(creds, { window, wantCost, now = new Date() }) {
      const api = apiFor(creds);
      let account: string;
      try {
        account = (await api.identity()).account;
      } catch (err) {
        throw awsError(err, "sts:GetCallerIdentity");
      }

      const warnings: string[] = [];
      const resources: Resource[] = [];
      let incomplete = false;
      await pool(creds.regions, 3, async (region) => {
        const data: Parameters<typeof mapAws>[2] = {};
        await Promise.all(
          SERVICES.map(async (s) => {
            try {
              (data as Record<string, unknown>)[s.key] = await (s.key === "lbs" ? api.loadBalancers(region) : api[s.key](region));
            } catch (err) {
              const e = awsError(err, s.action, region);
              if (e.kind === "auth") throw e;
              incomplete = true;
              warnings.push(e.kind === "permission" ? `Sem permissão para listar ${s.label} em ${region} (${s.action}).` : e.message);
            }
          }),
        );
        resources.push(...mapAws(region, account, data));
      });

      const metrics: MetricPoint[] = [];
      let cloudwatchMetrics = 0;
      if (window) {
        const batch = metricBatchSize(window);
        await pool(creds.regions, 3, async (region) => {
          const { queries, index } = metricQueries(resources.filter((r) => r.region === region));
          for (let i = 0; i < queries.length; i += batch) {
            try {
              cloudwatchMetrics += queries.slice(i, i + batch).length;
              metrics.push(...mapMetricResults(await api.metricData(region, queries.slice(i, i + batch), window), index));
            } catch (err) {
              const e = awsError(err, "cloudwatch:GetMetricData", region);
              warnings.push(e.kind === "permission" ? `Sem permissão para ler métricas do CloudWatch em ${region} (cloudwatch:GetMetricData).` : e.message);
              break;
            }
          }
        });
      }

      let cost: CostSummary | null | undefined;
      if (wantCost) {
        const p = costPeriod(now);
        try {
          cost = summarizeCosts(await api.costs(p.start, p.end), now);
        } catch (err) {
          const e = awsError(err, "ce:GetCostAndUsage");
          warnings.push(e.kind === "permission" ? "Sem permissão para ver custos (ce:GetCostAndUsage)." : e.message);
          cost = null;
        }
      }

      return {
        account: `conta ${maskSecret(account, 4)}`,
        resources,
        metrics,
        warnings,
        cost,
        incomplete,
        usage: {
          ...(window ? { cloudwatchMetrics } : {}),
          ...(wantCost ? { costExplorerRequests: 1 } : {}),
        },
      };
    },
  };
}
