import type { Incident } from "./mock";

const SEV = { critical: 0, warning: 1, info: 2 } as const;
const STATE = { open: 0, acknowledged: 1, resolved: 2 } as const;

/** The bell's list: up to `max` incidents, most urgent first (open → seen → resolved; then critical first). */
export function bellItems(list: readonly Incident[], max = 4): Incident[] {
  return [...list].sort((a, b) => STATE[a.status] - STATE[b.status] || SEV[a.severity] - SEV[b.severity]).slice(0, max);
}
