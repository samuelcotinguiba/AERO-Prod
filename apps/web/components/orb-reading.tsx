"use client";

import { useEffect, useState } from "react";

type Mode = "uptime" | "providers";
const KEY = "aero.orb";

/**
 * The number inside the sphere. A tap switches between a percentage and how many providers are fine;
 * the choice is remembered on this device. The percentage is uptime (30 days of Uptime HTTP) when there
 * are endpoints, otherwise the share of resources without problems right now.
 */
export function OrbReading({ uptime, resourcesOk, ok, total }: { uptime: number | null; resourcesOk: number | null; ok: number; total: number }) {
  // Uptime when there are endpoints; else resources without problems; else providers ok, as a %.
  const pct = uptime ?? resourcesOk ?? (total ? Math.round((ok / total) * 100) : null);
  const [mode, setMode] = useState<Mode>("uptime");
  useEffect(() => {
    const saved = window.localStorage.getItem(KEY);
    if (saved === "uptime" || saved === "providers") setMode(saved);
  }, []);

  const shown: Mode = pct === null ? "providers" : mode;
  const pctLabel = uptime !== null ? "uptime 30d" : resourcesOk !== null ? "recursos ok" : "no ar";
  const body =
    shown === "uptime" ? (
      <>
        <span className="text-[26px] font-semibold leading-none tracking-tight text-ink">
          {pct!.toLocaleString("pt-BR", { minimumFractionDigits: uptime !== null ? 2 : 0, maximumFractionDigits: uptime !== null ? 2 : 0 })}
          <span className="text-base font-medium text-ink-soft">%</span>
        </span>
        <span className="eyebrow mt-1.5 inline-flex items-center gap-1 !text-ink-soft">{pctLabel}</span>
      </>
    ) : (
      <>
        <span className="text-[26px] font-semibold leading-none tracking-tight text-ink">
          {ok}
          <span className="text-base font-medium text-ink-soft">/{total}</span>
        </span>
        <span className="eyebrow mt-1.5 inline-flex items-center gap-1 !text-ink-soft">{total ? "provedores ok" : "sem provedores"}</span>
      </>
    );

  if (pct === null) return <div className="relative flex size-full flex-col items-center justify-center [text-shadow:0_1px_8px_rgb(8_11_12/0.85)]">{body}</div>;
  return (
    <button
      type="button"
      onClick={() => {
        const next: Mode = shown === "uptime" ? "providers" : "uptime";
        setMode(next);
        window.localStorage.setItem(KEY, next);
      }}
      title={shown === "uptime" ? "Mostrar provedores ok" : `Mostrar ${pctLabel}`}
      aria-label={`${shown === "uptime" ? `${pctLabel} ${pct}%` : `${ok} de ${total} provedores ok`}. Toque para trocar.`}
      className="relative flex size-full cursor-pointer flex-col items-center justify-center rounded-full [text-shadow:0_1px_8px_rgb(8_11_12/0.85)] focus:outline-none active:scale-[0.97] transition-transform"
    >
      {/* key: the number fades in on each switch */}
      <span key={shown} className="orb-swap flex flex-col items-center">
        {body}
      </span>
    </button>
  );
}
