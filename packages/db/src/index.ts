import { drizzle } from "drizzle-orm/postgres-js";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import * as schema from "./schema/index";

export function createDb(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { ...poolOptions(url), ...sslOptions(url) });
  return drizzle(client, { schema, casing: "snake_case" });
}

/**
 * Supabase's session pooler (port 5432) allows 15 clients in total. API + worker at 10 each went over
 * under load ("max clients reached"): failed jobs and no room left for migrations. So there, each
 * process keeps at most 5 and closes idle ones after 20 s. DB_POOL_MAX still overrides.
 */
export function poolOptions(url: string): { max: number; idle_timeout?: number } {
  const fromEnv = Number(process.env.DB_POOL_MAX);
  const sessionPooler = /pooler\.supabase\.com:5432\b/.test(url);
  return { max: fromEnv || (sessionPooler ? 5 : 10), ...(sessionPooler ? { idle_timeout: 20 } : {}) };
}

/**
 * TLS is mandatory for any database outside this machine, even without ?sslmode in the URL.
 * With DATABASE_CA_PATH, the server certificate is also verified against that CA (file lives in ./secrets).
 */
export function sslOptions(url = process.env.DATABASE_URL): { ssl?: "require" | { ca: string; rejectUnauthorized: true } } {
  const path = process.env.DATABASE_CA_PATH;
  if (path) return { ssl: { ca: readFileSync(path, "utf8"), rejectUnauthorized: true } };
  return url && !isLocalDatabase(url) ? { ssl: "require" } : {};
}

export function isLocalDatabase(url: string) {
  try {
    return ["localhost", "127.0.0.1", "::1", "host.docker.internal"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export type Db = ReturnType<typeof createDb>;
export { schema };
export * from "./retention";
