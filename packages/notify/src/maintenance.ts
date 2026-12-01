/**
 * Maintenance windows ("mexendo na loja das 22h às 23h"). While one is active for a site, its alert
 * rules don't open incidents (so no push). The engine keeps watching: if the problem is still there
 * when the window ends, the incident opens right away. Resolving works as usual.
 */

export interface Window {
  siteId: string;
  startsAt: Date;
  endsAt: Date;
}

/** Longest window: a week (longer is "turn the rule off", not maintenance). */
export const MAX_WINDOW_MS = 7 * 86_400_000;
/** Quick buttons on screen, in minutes. */
export const QUICK_MINUTES = [30, 60, 120, 240] as const;

/** Sites with a window covering `now`. */
export function sitesInMaintenance(windows: readonly Window[], now: Date): Set<string> {
  const t = now.getTime();
  return new Set(windows.filter((w) => w.startsAt.getTime() <= t && t < w.endsAt.getTime()).map((w) => w.siteId));
}

export type WindowCheck = { ok: true; startsAt: Date; endsAt: Date } | { ok: false; error: string };

/** A new window: starts now or later (a little slack for clocks), ends after it starts, at most a week. */
export function checkWindow(startsAt: Date, endsAt: Date, now: Date): WindowCheck {
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return { ok: false, error: "Data inválida." };
  if (endsAt.getTime() <= now.getTime()) return { ok: false, error: "O fim precisa ser no futuro." };
  if (endsAt.getTime() <= startsAt.getTime()) return { ok: false, error: "O fim precisa ser depois do início." };
  if (endsAt.getTime() - startsAt.getTime() > MAX_WINDOW_MS) return { ok: false, error: "No máximo 7 dias. Para mais tempo, desligue a regra em Alertas." };
  // Started in the past (form filled slowly): count from now.
  return { ok: true, startsAt: startsAt.getTime() < now.getTime() ? now : startsAt, endsAt };
}
