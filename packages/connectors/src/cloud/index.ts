/**
 * Read-only cloud connectors. Separate entry point (`@aero/connectors/cloud`) so the web app,
 * which only needs types, never bundles the AWS or Oracle SDKs.
 */
import { awsConnector } from "./aws";
import { cloudflareConnector } from "./cloudflare";
import { oracleConnector } from "./oracle";
import { renderConnector } from "./render";
import { supabaseConnector } from "./supabase";
import type { CloudConnector } from "./types";

export * from "./types";
export * from "./aws";
export * from "./cloudflare";
export * from "./cloudflare-r2";
export * from "./supabase";
export * from "./render";
export * from "./oracle";

export const CLOUD_CONNECTORS = {
  aws: awsConnector(),
  cloudflare: cloudflareConnector(),
  supabase: supabaseConnector(),
  render: renderConnector(),
  oracle: oracleConnector(),
} as const;

export type CloudProviderId = keyof typeof CLOUD_CONNECTORS;
export const isCloudProvider = (p: string): p is CloudProviderId => p in CLOUD_CONNECTORS;
export const cloudConnector = (p: CloudProviderId) => CLOUD_CONNECTORS[p] as unknown as CloudConnector<unknown>;
