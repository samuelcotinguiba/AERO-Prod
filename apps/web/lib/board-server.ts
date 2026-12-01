import "server-only";
import { cookies } from "next/headers";
import { isDemo } from "./access";
import type { BoardData } from "./board-client";

/**
 * The boards, fetched while the page renders, so a full reload (F5) arrives already filled in,
 * with nothing kept in the browser. Same API and permission checks as the client; never rejects
 * (null = let the client fetch).
 */
export async function getBoards(siteIds: string[]): Promise<Record<string, BoardData> | null> {
  if (isDemo() || !siteIds.length) return null;
  const api = process.env.API_URL ?? "http://localhost:4000";
  try {
    const cookie = (await cookies()).toString();
    const boards = await Promise.all(
      siteIds.map(async (id) => {
        const res = await fetch(`${api}/api/sites/${id}/board`, { headers: { cookie }, cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        return [id, (await res.json()) as BoardData] as const;
      }),
    );
    return Object.fromEntries(boards);
  } catch {
    return null;
  }
}
