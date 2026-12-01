/**
 * Cloudflare R2 (object storage), read-only — pure mappers used by the Cloudflare connector.
 *  - Buckets: REST `GET /accounts/{account}/r2/buckets` (token: Account → Workers R2 Storage → Read).
 *  - Size, objects and operations: GraphQL Analytics (token: Account → Account Analytics → Read).
 * A bucket has no "down" state of its own: it is healthy while it exists.
 */
import type { MetricPoint, Resource } from "../types";
import type { SyncWindow } from "./types";

export interface CfAccount {
  id: string;
  name: string;
}

export interface CfBucket {
  name: string;
  creation_date?: string;
  /** Location hint, e.g. "ENAM" (eastern North America), "SAM" (South America). */
  location?: string;
  storage_class?: string;
}

export interface R2StorageGroup {
  dimensions: { bucketName: string; datetimeHour: string };
  max: { objectCount: number; payloadSize: number; metadataSize: number };
}
export interface R2OpsGroup {
  dimensions: { bucketName: string; actionType: string; datetimeHour: string };
  sum: { requests: number };
}
export interface R2GraphqlResponse {
  data?: {
    viewer?: {
      accounts?: { storage?: R2StorageGroup[]; ops?: R2OpsGroup[] }[];
    };
  } | null;
  errors?: { message: string }[] | null;
}

const LOCATION_PT: Record<string, string> = {
  WNAM: "oeste da América do Norte",
  ENAM: "leste da América do Norte",
  WEUR: "oeste da Europa",
  EEUR: "leste da Europa",
  APAC: "Ásia-Pacífico",
  OC: "Oceania",
  SAM: "América do Sul",
};
export const r2Location = (code?: string) => (code ? (LOCATION_PT[code.toUpperCase()] ?? code) : undefined);

export const bucketId = (accountId: string, name: string) => `r2:${accountId}:${name}`;

/** Latest known size per bucket (storage groups are snapshots; the newest one wins). */
export interface BucketSize {
  bytes: number;
  objects: number;
  at: string;
}

export function latestSizes(groups: readonly R2StorageGroup[]): Map<string, BucketSize> {
  const out = new Map<string, BucketSize>();
  for (const g of groups) {
    const prev = out.get(g.dimensions.bucketName);
    if (prev && prev.at >= g.dimensions.datetimeHour) continue;
    out.set(g.dimensions.bucketName, {
      bytes: (g.max.payloadSize ?? 0) + (g.max.metadataSize ?? 0),
      objects: g.max.objectCount ?? 0,
      at: g.dimensions.datetimeHour,
    });
  }
  return out;
}

export function mapBuckets(accountId: string, buckets: readonly CfBucket[], sizes: Map<string, BucketSize> = new Map()): Resource[] {
  return buckets.map((b) => {
    const size = sizes.get(b.name);
    return {
      externalId: bucketId(accountId, b.name),
      kind: "cloudflare.r2_bucket",
      name: b.name,
      region: r2Location(b.location) ?? "global",
      status: "healthy",
      meta: {
        bucket: b.name,
        location: b.location,
        storageClass: b.storage_class,
        created: b.creation_date,
        ...(size ? { sizeBytes: size.bytes, objects: size.objects, sizeAt: size.at } : {}),
      },
    } satisfies Resource;
  });
}

/**
 * Cloudflare's billing classes. Class A = writes and listings (pricier), Class B = reads.
 * Deletes and aborts are free and not counted.
 */
const CLASS_A = new Set([
  "ListBuckets",
  "PutBucket",
  "ListObjects",
  "PutObject",
  "CopyObject",
  "CompleteMultipartUpload",
  "CreateMultipartUpload",
  "LifecycleStorageTierTransition",
  "ListMultipartUploads",
  "UploadPart",
  "UploadPartCopy",
  "ListParts",
  "PutBucketEncryption",
  "PutBucketCors",
  "PutBucketLifecycleConfiguration",
]);
const CLASS_B = new Set(["HeadBucket", "HeadObject", "GetObject", "UsageSummary", "GetBucketEncryption", "GetBucketLocation", "GetBucketCors", "GetBucketLifecycleConfiguration"]);
export const opClass = (action: string): "a" | "b" | null => (CLASS_A.has(action) ? "a" : CLASS_B.has(action) ? "b" : null);

/** Hourly samples inside the window: storage (bytes, objects) and Class A / Class B operations. */
export function mapR2Metrics(accountId: string, res: R2GraphqlResponse, window: SyncWindow): MetricPoint[] {
  const out: MetricPoint[] = [];
  const inWindow = (ts: Date) => !Number.isNaN(ts.getTime()) && ts >= window.start && ts < window.end;
  for (const acc of res.data?.viewer?.accounts ?? []) {
    for (const g of acc.storage ?? []) {
      const ts = new Date(g.dimensions.datetimeHour);
      if (!inWindow(ts)) continue;
      const id = bucketId(accountId, g.dimensions.bucketName);
      out.push(
        { externalId: id, name: "r2.storage_bytes", value: (g.max.payloadSize ?? 0) + (g.max.metadataSize ?? 0), ts },
        { externalId: id, name: "r2.objects", value: g.max.objectCount ?? 0, ts },
      );
    }
    // Many action types per hour: add them up into one sample per bucket, class and hour.
    const ops = new Map<string, MetricPoint>();
    for (const g of acc.ops ?? []) {
      const cls = opClass(g.dimensions.actionType);
      const ts = new Date(g.dimensions.datetimeHour);
      if (!cls || !inWindow(ts)) continue;
      const id = bucketId(accountId, g.dimensions.bucketName);
      const key = `${id}|${cls}|${ts.toISOString()}`;
      const p = ops.get(key) ?? { externalId: id, name: `r2.class_${cls}`, value: 0, ts };
      p.value += g.sum.requests ?? 0;
      ops.set(key, p);
    }
    out.push(...ops.values());
  }
  return out;
}

export const R2_QUERY = `query AeroR2($account: string!, $start: Time!, $end: Time!, $opsStart: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      storage: r2StorageAdaptiveGroups(limit: 5000, filter: { datetime_geq: $start, datetime_lt: $end }, orderBy: [datetimeHour_ASC]) {
        dimensions { bucketName datetimeHour }
        max { objectCount payloadSize metadataSize }
      }
      ops: r2OperationsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $opsStart, datetime_lt: $end }, orderBy: [datetimeHour_ASC]) {
        dimensions { bucketName actionType datetimeHour }
        sum { requests }
      }
    }
  }
}`;

/** Bytes in plain Portuguese ("1,2 GB"). */
export function bytesPt(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: i ? 1 : 0 })} ${units[i]}`;
}
