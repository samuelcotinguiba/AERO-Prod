/**
 * Recorded provider responses (shapes as the APIs/SDK return them; ids and names made up).
 * Used by the connector tests so they never touch the network.
 */
import type { MetricDataResult } from "@aws-sdk/client-cloudwatch";
import type { ResultByTime } from "@aws-sdk/client-cost-explorer";
import type { Instance } from "@aws-sdk/client-ec2";
import type { LoadBalancer } from "@aws-sdk/client-elastic-load-balancing-v2";
import type { FunctionConfiguration } from "@aws-sdk/client-lambda";
import type { DBInstance } from "@aws-sdk/client-rds";
import type { CfGraphqlResponse, CfZone } from "./cloudflare";
import type { SbApiCounts, SbHealth, SbProject } from "./supabase";

export const AWS_ACCOUNT = "123456789012";

export const awsEc2: Instance[] = [
  {
    InstanceId: "i-0abc1234def567890",
    InstanceType: "t3.small",
    State: { Code: 16, Name: "running" },
    Placement: { AvailabilityZone: "us-east-1a" },
    Tags: [{ Key: "Name", Value: "api-prod" }],
  },
  {
    InstanceId: "i-0stopped000000001",
    InstanceType: "t3.micro",
    State: { Code: 80, Name: "stopped" },
    Placement: { AvailabilityZone: "us-east-1b" },
    Tags: [],
  },
  {
    InstanceId: "i-0gone00000000002",
    InstanceType: "t3.micro",
    State: { Code: 48, Name: "terminated" },
  },
];

export const awsRds: DBInstance[] = [
  {
    DBInstanceIdentifier: "loja-db",
    DBInstanceArn: `arn:aws:rds:us-east-1:${AWS_ACCOUNT}:db:loja-db`,
    DBInstanceStatus: "available",
    Engine: "postgres",
    EngineVersion: "16.4",
    DBInstanceClass: "db.t4g.micro",
  },
];

export const awsLambda: FunctionConfiguration[] = [
  {
    FunctionName: "resize-image",
    FunctionArn: `arn:aws:lambda:us-east-1:${AWS_ACCOUNT}:function:resize-image`,
    Runtime: "nodejs22.x",
    MemorySize: 512,
    State: "Active",
  },
  {
    FunctionName: "legacy-cron",
    FunctionArn: `arn:aws:lambda:us-east-1:${AWS_ACCOUNT}:function:legacy-cron`,
    Runtime: "python3.12",
    MemorySize: 128,
  },
];

export const awsLbs: LoadBalancer[] = [
  {
    LoadBalancerName: "loja-alb",
    LoadBalancerArn: `arn:aws:elasticloadbalancing:us-east-1:${AWS_ACCOUNT}:loadbalancer/app/loja-alb/50dc6c495c0c9188`,
    Type: "application",
    Scheme: "internet-facing",
    State: { Code: "active" },
    DNSName: "loja-alb-1234.us-east-1.elb.amazonaws.com",
  },
];

const t0 = new Date("2026-11-27T12:00:00Z");
const at = (min: number) => new Date(t0.getTime() + min * 60_000);

/** GetMetricData answers by query Id (m0, m1…), in the order metricQueries builds them. */
export const awsMetricResults: MetricDataResult[] = [
  {
    Id: "m0",
    Label: "CPUUtilization",
    Timestamps: [at(0), at(5)],
    Values: [41.5, 47.25],
    StatusCode: "Complete",
  },
  {
    Id: "m1",
    Label: "CPUUtilization",
    Timestamps: [at(0)],
    Values: [12],
    StatusCode: "Complete",
  },
  {
    Id: "m2",
    Label: "DatabaseConnections",
    Timestamps: [at(0)],
    Values: [7],
    StatusCode: "Complete",
  },
  {
    Id: "m99",
    Label: "unknown",
    Timestamps: [at(0)],
    Values: [1],
    StatusCode: "Complete",
  },
];

export const awsCosts: ResultByTime[] = [
  {
    TimePeriod: { Start: "2026-11-01", End: "2026-11-28" },
    Groups: [
      {
        Keys: ["Amazon Elastic Compute Cloud - Compute"],
        Metrics: { UnblendedCost: { Amount: "18.4012", Unit: "USD" } },
      },
      {
        Keys: ["Amazon Relational Database Service"],
        Metrics: { UnblendedCost: { Amount: "11.2", Unit: "USD" } },
      },
      {
        Keys: ["Tax"],
        Metrics: { UnblendedCost: { Amount: "0", Unit: "USD" } },
      },
    ],
    Estimated: true,
  },
];

export const cfZones: CfZone[] = [
  {
    id: "023e105f4ecef8ad9ca31a8372d0c353",
    name: "lojadojoao.com.br",
    status: "active",
    paused: false,
    plan: { name: "Free Website" },
  },
  {
    id: "9a7806061c88ada191ed06f989cc3dac",
    name: "blogdaana.dev",
    status: "pending",
    paused: false,
    plan: { name: "Free Website" },
  },
  {
    id: "1b2c3d4e5f60718293a4b5c6d7e8f901",
    name: "antigo.com",
    status: "active",
    paused: true,
    plan: { name: "Free Website" },
  },
];

export const cfTraffic: CfGraphqlResponse = {
  data: {
    viewer: {
      zones: [
        {
          zoneTag: "023e105f4ecef8ad9ca31a8372d0c353",
          httpRequests1hGroups: [
            {
              dimensions: { datetime: "2026-11-27T10:00:00Z" },
              sum: {
                requests: 1200,
                cachedRequests: 780,
                threats: 3,
                responseStatusMap: [
                  { edgeResponseStatus: 200, requests: 1150 },
                  { edgeResponseStatus: 502, requests: 30 },
                  { edgeResponseStatus: 404, requests: 20 },
                ],
              },
            },
            {
              dimensions: { datetime: "2026-11-27T11:00:00Z" },
              sum: {
                requests: 0,
                cachedRequests: 0,
                threats: 0,
                responseStatusMap: [],
              },
            },
          ],
        },
      ],
    },
  },
  errors: null,
};

export const sbProjects: SbProject[] = [
  {
    id: "abcdefghijklmnopqrst",
    ref: "abcdefghijklmnopqrst",
    name: "aero",
    region: "us-east-1",
    status: "ACTIVE_HEALTHY",
    database: { version: "17.4" },
  },
  {
    id: "pausedprojectref0001",
    ref: "pausedprojectref0001",
    name: "loja-staging",
    region: "sa-east-1",
    status: "INACTIVE",
  },
  {
    id: "unhealthyproject0002",
    ref: "unhealthyproject0002",
    name: "blog",
    region: "us-east-1",
    status: "ACTIVE_HEALTHY",
  },
];

export const sbHealthOk: SbHealth[] = ["db", "auth", "rest", "storage", "realtime"].map((name) => ({ name, healthy: true, status: "ACTIVE_HEALTHY" }));
export const sbHealthStorageDown: SbHealth[] = sbHealthOk.map((h) => (h.name === "storage" ? { ...h, healthy: false, status: "UNHEALTHY", error: "timeout" } : h));

export const sbApiCounts: SbApiCounts = {
  result: [
    {
      timestamp: "2026-11-27T09:00:00.000Z",
      total_rest_requests: 100,
      total_auth_requests: 5,
      total_storage_requests: 0,
      total_realtime_requests: 1,
    },
    {
      timestamp: "2026-11-27T10:00:00.000Z",
      total_rest_requests: 240,
      total_auth_requests: 12,
      total_storage_requests: 3,
      total_realtime_requests: 0,
    },
    { timestamp: "2026-11-27T11:00:00.000Z", total_rest_requests: 80 },
  ],
};
