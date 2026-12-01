import type { HealthStatus } from "@aero/connectors";
import { OrbBubbles } from "./bubbles";
import { OrbReading } from "./orb-reading";
import { statusMeta } from "./status";

interface Segment {
  name: string;
  status: HealthStatus;
}

const severityRank: Record<HealthStatus, number> = { healthy: 0, sleeping: 0, unknown: 1, degraded: 2, down: 3 };

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const toXY = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)] as const;
  };
  const [x1, y1] = toXY(startDeg);
  const [x2, y2] = toXY(endDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
}

/**
 * Hero element. A refined Aero glass sphere showing 30-day uptime, wrapped in a
 * ring with one segment per provider. Healthy segments stay quiet; problems glow.
 */
/** `uptime` null (no Uptime HTTP endpoints): only "providers ok"; otherwise a tap switches between the two. */
export function HealthOrb({ uptime, segments, resourcesOk = null }: { uptime: number | null; segments: Segment[]; resourcesOk?: number | null }) {
  const size = 176;
  const c = size / 2;
  const r = 80;
  const gap = 7; // degrees between segments
  const step = 360 / segments.length;
  const worst = segments.reduce<HealthStatus>((w, s) => (severityRank[s.status] > severityRank[w] ? s.status : w), "healthy");
  const glow = statusMeta[worst].hex;
  const summary = segments.map((s) => `${s.name}: ${statusMeta[s.status].label}`).join(", ");
  const okCount = segments.filter((s) => s.status === "healthy" || s.status === "sleeping").length;
  // The sphere is a button (switch % ↔ providers) whenever there is a percentage to switch to.
  const interactive = (uptime ?? resourcesOk) !== null || segments.length > 0;

  return (
    <figure className={`relative z-0 size-[176px] shrink-0 ${interactive ? "group/orb" : ""}`} aria-label={`${uptime === null ? `${okCount} de ${segments.length} provedores sem problema` : `Uptime de 30 dias ${uptime}%`}. ${summary}`}>
      <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 size-full" aria-hidden>
        {segments.map((s, i) => {
          const start = i * step + gap / 2;
          const end = (i + 1) * step - gap / 2;
          const hex = statusMeta[s.status].hex;
          // active = lit & glowing · sleeping = same green, unlit · problems = thick & loud
          const look =
            s.status === "healthy"
              ? { w: 4, o: 1, glow: `drop-shadow(0 0 4px ${hex}99)` }
              : s.status === "sleeping" || s.status === "unknown"
                ? { w: 3, o: 0.9, glow: undefined }
                : { w: 5, o: 1, glow: `drop-shadow(0 0 6px ${hex}bb)` };
          return (
            <path
              key={s.name}
              d={arcPath(c, c, r, start, end)}
              fill="none"
              stroke={hex}
              strokeOpacity={look.o}
              strokeWidth={look.w}
              strokeLinecap="round"
              style={look.glow ? { filter: look.glow } : undefined}
            >
              <title>{`${s.name}: ${statusMeta[s.status].label}`}</title>
            </path>
          );
        })}
      </svg>

      <OrbBubbles />
      {/* Glass sphere — the main bubble: same iridescent rim as the ambient bubbles */}
      <div
        className={`iris absolute inset-[22px] overflow-hidden rounded-full border border-line transition-[filter,border-color] duration-300 ${
          interactive
            ? "group-hover/orb:border-primary/40 group-hover/orb:[filter:brightness(1.15)_drop-shadow(0_0_16px_rgb(56_234_193/0.55))] group-has-[:focus-visible]/orb:border-primary/40 group-has-[:focus-visible]/orb:[filter:brightness(1.15)_drop-shadow(0_0_16px_rgb(56_234_193/0.55))]"
            : ""
        }`}
        style={{
          background: `radial-gradient(circle at 50% 125%, ${glow}33 0%, transparent 62%), radial-gradient(circle at 50% 40%, #38eac114 0%, transparent 55%), radial-gradient(circle at 35% 25%, #22302d 0%, #121a18 55%, #0a0f0e 100%)`,
          boxShadow: `inset 0 -14px 30px ${glow}1f, inset 0 2px 0 rgb(184 243 224 / 0.14), 0 0 36px -10px #38eac155, 0 18px 40px -16px rgb(0 0 0 / 0.9)`,
        }}
      >
        <Liquid segments={segments} />
        {/* specular highlight — the Aero signature, above the liquid like real glass */}
        <div className="absolute left-[16%] top-[6%] h-[38%] w-[68%] rounded-[50%] bg-gradient-to-b from-white/[0.13] to-transparent" />
        <OrbReading uptime={uptime} resourcesOk={resourcesOk} ok={okCount} total={segments.length} />
      </div>
    </figure>
  );
}

/* ───────────── Liquid fill ─────────────
 * Level = share of providers without problems (healthy + sleeping) → fuller is healthier.
 * Colors settle in layers: live green at the bottom, attention in the middle, down on top —
 * problems ride the surface, the part that moves and catches the eye first.
 */
const LAYER_ORDER: HealthStatus[] = ["healthy", "sleeping", "unknown", "degraded", "down"];

function wavePath(amp: number, period: number, width = 200, depth = 120) {
  let d = `M0 ${amp}`;
  for (let x = 0; x < width; x += period / 2) {
    const up = (x / (period / 2)) % 2 === 0;
    d += ` Q${x + period / 4} ${up ? -amp : amp * 3} ${x + period / 2} ${amp}`;
  }
  return `${d} V${depth} H0 Z`;
}

export function Liquid({ segments }: { segments: Segment[] }) {
  const n = segments.length || 1;
  const ok = segments.filter((s) => s.status === "healthy" || s.status === "sleeping").length;
  // sea level: 18% (all broken) … 78% (all fine) of the sphere height
  const level = 18 + (ok / n) * 60;
  const sea = 100 - level;

  // gradient stops, bottom (offset 0) → top (offset 1), with soft mixing between layers
  const stops: { offset: number; color: string; opacity: number }[] = [];
  let acc = 0;
  for (const status of LAYER_ORDER) {
    const count = segments.filter((s) => s.status === status).length;
    if (!count) continue;
    const from = acc / n;
    acc += count;
    const to = acc / n;
    const color = statusMeta[status].hex;
    const opacity = status === "healthy" ? 0.5 : status === "sleeping" ? 0.5 : 0.72;
    const blend = Math.min(0.08, (to - from) / 3);
    stops.push({ offset: from + (from === 0 ? 0 : blend), color, opacity }, { offset: to - (to === 1 ? 0 : blend), color, opacity });
  }

  const id = "liquid-grad";
  return (
    <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="0" y2="0">
          {stops.map((st, i) => (
            <stop key={i} offset={st.offset} stopColor={st.color} stopOpacity={st.opacity} />
          ))}
        </linearGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.35" stopColor="#fff" stopOpacity="0.14" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        {/* depth: liquid gets darker toward the bottom of the glass */}
        <linearGradient id={`${id}-depth`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#080b0c" stopOpacity="0" />
          <stop offset="1" stopColor="#080b0c" stopOpacity="0.35" />
        </linearGradient>
        <clipPath id={`${id}-clip`}>
          <circle cx="50" cy="50" r="50" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id}-clip)`}>
        {/* fills up on load, then the two waves keep sloshing */}
        <g className="liquid-rise" style={{ ["--sea" as string]: `${sea}px` }}>
          <g className="liquid-wave liquid-wave-back" style={{ ["--shift" as string]: "-50px" }}>
            <path d={wavePath(2.6, 50, 200, level + 1)} fill={`url(#${id})`} opacity="0.5" />
          </g>
          <g className="liquid-wave liquid-wave-front" style={{ ["--shift" as string]: "-40px" }}>
            <path d={wavePath(2, 40, 200, level + 1)} fill={`url(#${id})`} />
            <path d={wavePath(2, 40, 200, level + 1)} fill={`url(#${id}-depth)`} />
            {/* glossy surface line */}
            <path d={wavePath(2, 40, 200, level + 1).split(" V")[0]} fill="none" stroke={`url(#${id}-shine)`} strokeWidth="1.2" />
          </g>
          {/* bubbles rising inside the liquid: born near the sphere's bottom (y = level), pop at the surface */}
          {[
            { x: 34, r: 1.6, d: "0s" },
            { x: 58, r: 1.1, d: "-1.4s" },
            { x: 70, r: 2, d: "-2.6s" },
            { x: 44, r: 0.9, d: "-3.3s" },
          ].map((b) => (
            <circle
              key={b.x}
              className="liquid-bubble"
              cx={b.x}
              cy={level - 4}
              r={b.r}
              style={{ animationDelay: b.d, ["--rise" as string]: `${-(level - 8)}px` }}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
