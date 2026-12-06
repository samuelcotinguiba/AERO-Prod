/**
 * Automatic diagnosis of critical incidents (Parte 6b), pure and tested. The worker reads the rows and
 * applies these decisions:
 *
 *  - only `critical` incidents still open after a short grace period (a 30-second blip spends nothing);
 *  - one diagnosis per incident; if the same problem (fingerprint, site) was diagnosed a few hours ago,
 *    that answer is reused at no cost instead of calling Claude again;
 *  - the key that pays is one of the people who turned "automático" on and can ask Claude on that site
 *    (decisão 30/11: each person pays only for what they chose): the organization owner first, then
 *    whoever has the most budget left, and only if a typical diagnosis still fits under their cap.
 */
import { budgetState } from "./index";

/** The incident must stay open this long before Claude is called. */
export const AUTO_GRACE_MS = 60_000;
/** Older incidents are left alone (the worker was down; asking now would explain an old state). */
export const AUTO_LOOKBACK_MS = 60 * 60_000;
/** A diagnosis of the same fingerprint on the same site finished this recently is reused. */
export const AUTO_REUSE_MS = 6 * 3_600_000;

export interface AutoCandidate {
  userId: string;
  isOrgOwner: boolean;
  spentUsd: number;
  budgetUsd: number;
  /** Estimated cost of one diagnosis with this person's model, effort and searches. */
  estimateUsd: number;
}

/** Whose key pays for an automatic diagnosis, or null when nobody can (then nothing is asked). */
export function pickPayer(candidates: readonly AutoCandidate[]): string | null {
  const fits = candidates.filter((c) => budgetState(c.spentUsd, c.budgetUsd) !== "over" && c.budgetUsd - c.spentUsd >= c.estimateUsd);
  fits.sort((a, b) => Number(b.isOrgOwner) - Number(a.isOrgOwner) || b.budgetUsd - b.spentUsd - (a.budgetUsd - a.spentUsd) || a.userId.localeCompare(b.userId));
  return fits[0]?.userId ?? null;
}

/** Is this incident due for an automatic diagnosis now? */
export function autoDue(inc: { severity: string; status: string; openedAt: Date; hasDiagnosis: boolean }, now: Date): boolean {
  if (inc.severity !== "critical" || inc.status === "resolved" || inc.hasDiagnosis) return false;
  const age = now.getTime() - inc.openedAt.getTime();
  return age >= AUTO_GRACE_MS && age <= AUTO_LOOKBACK_MS;
}
