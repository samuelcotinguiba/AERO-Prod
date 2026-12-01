import type { HealthStatus } from "./types";

export const STATUS_RANK: Record<HealthStatus, number> = { down: 4, degraded: 3, unknown: 2, sleeping: 1, healthy: 0 };

/** Worst state, but resources stopped on purpose don't drag the rest down: sleeping only if all are. */
export function worstOf(list: readonly HealthStatus[]): HealthStatus {
  if (!list.length) return "unknown";
  const awake = list.filter((s) => s !== "sleeping");
  return awake.length ? awake.reduce<HealthStatus>((w, s) => (STATUS_RANK[s] > STATUS_RANK[w] ? s : w), "healthy") : "sleeping";
}
