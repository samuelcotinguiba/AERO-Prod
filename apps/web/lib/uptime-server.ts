import "server-only";
import { cookies } from "next/headers";
import { isDemo } from "./access";
import type { SiteUptime } from "./uptime";

/** Real uptime for every site the person can see (null in demo mode or if the API is down). */
export async function getUptime(): Promise<SiteUptime[] | null> {
  if (isDemo()) return null;
  const api = process.env.API_URL ?? "http://localhost:4000";
  try {
    const res = await fetch(`${api}/api/me/uptime`, { headers: { cookie: (await cookies()).toString() }, cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { sites: SiteUptime[] }).sites;
  } catch {
    return null;
  }
}
