/**
 * Break the line where samples are missing (collector off, provider silent): a gap much longer than the
 * usual spacing gets a null point, so the chart never draws data that wasn't measured.
 */
export function withGaps(points: { t: number; v: number }[]): { t: number; v: number | null }[] {
  if (points.length < 3) return points;
  const steps = points
    .slice(1)
    .map((p, i) => p.t - points[i]!.t)
    .sort((a, b) => a - b);
  const typical = steps[Math.floor(steps.length / 2)]!;
  const out: { t: number; v: number | null }[] = [];
  points.forEach((p, i) => {
    const prev = points[i - 1];
    if (prev && p.t - prev.t > Math.max(typical * 3, 10 * 60_000)) out.push({ t: prev.t + (p.t - prev.t) / 2, v: null });
    out.push(p);
  });
  return out;
}
