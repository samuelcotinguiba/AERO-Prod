import type { CostSummary } from "./types";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const cents = (n: number) => Math.round(n * 100) / 100;

/** Month-to-date in UTC (the providers' calendar): first day → tomorrow (end exclusive). */
export function costPeriod(now: Date) {
  return {
    start: isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))),
    end: isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))),
  };
}

/** Spend per service so far → the summary the app shows, with a straight-line projection for the month. */
export function costSummary(byService: ReadonlyMap<string, number>, currency: string, now: Date): CostSummary {
  const services = [...byService.entries()]
    .map(([name, amount]) => ({ name, amount: cents(amount) }))
    .filter((s) => s.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const monthToDate = cents(services.reduce((a, s) => a + s.amount, 0));
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsedDays = (now.getTime() - monthStart) / 86_400_000;
  return {
    currency,
    monthToDate,
    // Under 2 days the projection is noise.
    forecast: elapsedDays >= 2 ? cents((monthToDate / elapsedDays) * daysInMonth) : null,
    byService: services.slice(0, 8),
    period: costPeriod(now),
    fetchedAt: now.toISOString(),
  };
}
