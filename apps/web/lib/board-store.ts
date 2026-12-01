// In-memory board cache + an ordered queue of changes per site.
//
// Security:
//  - RAM only (a module variable): never localStorage, sessionStorage, IndexedDB or cookies, so
//    nothing is left on disk or for the next person on a shared computer. Closing the tab ends it.
//  - Tied to the signed-in user: a copy saved for someone else is never shown.
//  - Browser only: on the server this module would be shared by every user, so it never stores there.
//  - Wiped on sign-out, and per site when the server says access is gone (403/404).
//  - The server stays the authority: every change still goes through the API's permission checks;
//    the cache only decides what to show while the answer is on its way.
import type { BoardData } from "./board-client";

/** Copies older than this are not shown at all (the screen waits for fresh data). */
export const MAX_AGE_MS = 10 * 60_000;
const MAX_ENTRIES = 20;

const cache = new Map<string, { userId: string; data: BoardData; at: number }>();
const onServer = () => typeof window === "undefined";

export function readBoard(siteId: string, userId: string, now = Date.now()): BoardData | null {
  if (onServer()) return null;
  const hit = cache.get(siteId);
  if (!hit) return null;
  if (hit.userId !== userId || now - hit.at > MAX_AGE_MS) {
    cache.delete(siteId);
    return null;
  }
  return hit.data;
}

export function writeBoard(siteId: string, userId: string, data: BoardData, now = Date.now()) {
  // Never keep what the server attributes to someone else.
  if (onServer() || data.me.userId !== userId) return;
  cache.delete(siteId); // re-insert = most recent last
  cache.set(siteId, { userId, data, at: now });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

export function forgetBoard(siteId: string) {
  cache.delete(siteId);
}

/** Call on sign-out (and whenever the user may change). */
export function clearBoardCache() {
  cache.clear();
  queues.clear();
  pendingCount.clear();
}

/* ───────────── ordered changes ───────────── */

const queues = new Map<string, Promise<unknown>>();
const pendingCount = new Map<string, number>();

/**
 * Runs `task` after every earlier change for this site has finished (successfully or not).
 * Each change is computed on the result of the previous ones, so the server must see them in order.
 */
export function enqueue<T>(siteId: string, task: () => Promise<T>): Promise<T> {
  pendingCount.set(siteId, (pendingCount.get(siteId) ?? 0) + 1);
  const prev = queues.get(siteId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(task);
  queues.set(
    siteId,
    run
      .finally(() => {
        // The count goes up synchronously on enqueue, so reaching 0 means nothing newer is queued.
        const n = (pendingCount.get(siteId) ?? 1) - 1;
        if (n > 0) return void pendingCount.set(siteId, n);
        pendingCount.delete(siteId);
        queues.delete(siteId);
      })
      .catch(() => undefined),
  );
  return run;
}

export const pendingChanges = (siteId: string) => pendingCount.get(siteId) ?? 0;

/** Resolves when the site has no change on its way (to refresh without overwriting them). */
export async function settled(siteId: string): Promise<void> {
  while (queues.has(siteId)) await queues.get(siteId)!.catch(() => undefined);
}
