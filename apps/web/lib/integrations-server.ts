import "server-only";
import { cookies } from "next/headers";
import { isDemo } from "./access";
import type { CloudOverview } from "./integrations";

/** Real cloud provider cards for every site the person can see (null in demo mode or if the API is down). */
export async function getCloudOverview(): Promise<CloudOverview | null> {
  if (isDemo()) return null;
  const api = process.env.API_URL ?? "http://localhost:4000";
  try {
    const res = await fetch(`${api}/api/me/providers`, { headers: { cookie: (await cookies()).toString() }, cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as CloudOverview;
  } catch {
    return null;
  }
}
