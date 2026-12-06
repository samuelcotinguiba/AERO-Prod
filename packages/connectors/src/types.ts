export type ProviderId = "aws" | "azure" | "cloudflare" | "supabase" | "mongodb-atlas" | "render" | "oracle" | "http";

/**
 * "sleeping" = intentionally idle, not broken: free tiers that spin down on inactivity
 * (e.g. Render free web services, paused Supabase free projects). Never alerts by itself.
 */
export type HealthStatus = "healthy" | "sleeping" | "degraded" | "down" | "unknown";

export interface Resource {
  /** Provider-native id (ARN, Azure resource id, zone id, URL...) */
  externalId: string;
  kind: string; // "ec2.instance", "cloudflare.zone", "http.endpoint"...
  name: string;
  region?: string;
  status: HealthStatus;
  meta?: Record<string, unknown>;
}

export interface MetricPoint {
  externalId: string;
  name: string; // "cpu.percent", "http.latency_ms"...
  value: number;
  ts: Date;
}

export interface ChangeEvent {
  externalId: string;
  type: string; // "state_change", "config_change", "deploy"...
  summary: string;
  ts: Date;
  actor?: string;
  raw?: unknown;
}

export interface ActionDef<P = unknown> {
  id: string; // "ec2.reboot"
  title: string;
  /** Actions always go through human approval; this only describes impact. */
  risk: "low" | "medium" | "high";
  run(creds: unknown, params: P): Promise<{ ok: boolean; message: string }>;
}

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string };

export interface Connector<C = unknown> {
  id: ProviderId;
  displayName: string;
  validate(creds: C): Promise<Result>;
  discover(creds: C): Promise<Resource[]>;
  collect(creds: C, resources: Resource[], since: Date): Promise<MetricPoint[]>;
  events?(creds: C, since: Date): Promise<ChangeEvent[]>;
  actions?: ActionDef[];
}
