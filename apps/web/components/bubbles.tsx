import type { CSSProperties } from "react";

type B = { size: number; left: string; top: string; dur?: number; delay?: number; drift?: number; opacity?: number };

const style = (b: B): CSSProperties =>
  ({
    width: b.size,
    height: b.size,
    left: b.left,
    top: b.top,
    opacity: b.opacity,
    "--dur": `${b.dur ?? 20}s`,
    "--delay": `${b.delay ?? 0}s`,
    "--drift": `${b.drift ?? 12}px`,
  }) as CSSProperties;

/** Large slow bubbles in the page margins — ambience, never behind text-dense areas. */
const background: B[] = [
  { size: 280, left: "-90px", top: "62%", dur: 26 },
  { size: 120, left: "82%", top: "-30px", dur: 22, delay: -7 },
  { size: 64, left: "95%", top: "38%", dur: 17, delay: -3 },
  { size: 38, left: "14%", top: "88%", dur: 14, delay: -9 },
  { size: 180, left: "88%", top: "78%", dur: 28, delay: -12, opacity: 0.8 },
  { size: 22, left: "52%", top: "96%", dur: 12, delay: -5 },
];

export function BackgroundBubbles() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {background.map((b, i) => (
        <span key={i} className="bubble" style={style(b)} />
      ))}
    </div>
  );
}

/** Small bubbles rising out of the health orb — anchored to the orb, so they work at every breakpoint. */
const rising: B[] = [
  { size: 12, left: "18%", top: "78%", dur: 8, delay: 0, drift: -14 },
  { size: 8, left: "30%", top: "86%", dur: 7, delay: -2.5, drift: -6 },
  { size: 16, left: "64%", top: "84%", dur: 10, delay: -5, drift: 12 },
  { size: 6, left: "48%", top: "90%", dur: 6.5, delay: -4, drift: 4 },
  { size: 10, left: "78%", top: "74%", dur: 9, delay: -7, drift: 16 },
];

export function OrbBubbles() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {rising.map((b, i) => (
        <span key={i} className="bubble bubble-rise" style={style(b)} />
      ))}
    </div>
  );
}

/** One big bubble drifting past the hero's top-right corner, clipped by the card. */
export function HeroBubbles() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
      <span className="bubble" style={style({ size: 240, left: "calc(100% - 90px)", top: "-70px", dur: 24, opacity: 0.55 })} />
    </div>
  );
}
