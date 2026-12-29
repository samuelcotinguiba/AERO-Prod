/**
 * Read-only cloud connectors. Separate entry point (`@aero/connectors/cloud`) so the web app,
 * which only needs types, never bundles the AWS or Oracle SDKs.
 */
import { atlasConnector } from "./atlas";
import { awsConnector } from "./aws";
import { azureConnector } from "./azure";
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
export * from "./azure";
export * from "./atlas";

export const CLOUD_CONNECTORS = {
  aws: awsConnector(),
  cloudflare: cloudflareConnector(),
  supabase: supabaseConnector(),
  render: renderConnector(),
  oracle: oracleConnector(),
  azure: azureConnector(),
  "mongodb-atlas": atlasConnector(),
} as const;

export type CloudProviderId = keyof typeof CLOUD_CONNECTORS;
/** Every cloud provider with a connector: the one list the API and the worker use. */
export const CLOUD_PROVIDER_IDS = Object.keys(CLOUD_CONNECTORS) as [CloudProviderId, ...CloudProviderId[]];
export const isCloudProvider = (p: string): p is CloudProviderId => p in CLOUD_CONNECTORS;
export const cloudConnector = (p: CloudProviderId) => CLOUD_CONNECTORS[p] as unknown as CloudConnector<unknown>;
