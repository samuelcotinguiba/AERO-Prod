"use client";

import { useRef } from "react";

/** 6 separate boxes, paste-friendly, auto-advance, numeric keyboard on mobile. */
export function OtpInput({ value, onChange, length = 6 }: { value: string; onChange: (v: string) => void; length?: number }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  function set(i: number, d: string) {
    const arr = digits.slice();
    arr[i] = d;
    onChange(arr.join("").slice(0, length));
  }

  return (
    <div className="flex justify-between gap-2" role="group" aria-label="Código de 6 dígitos">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Dígito ${i + 1}`}
          maxLength={1}
          className="well h-14 w-full min-w-0 text-center font-mono text-xl text-ink focus:border-ember focus:outline-none"
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "");
            if (!v) return set(i, "");
            set(i, v.at(-1)!);
            refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i]) refs.current[i - 1]?.focus();
          }}
          onPaste={(e) => {
            const v = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, length);
            if (!v) return;
            e.preventDefault();
            onChange(v);
            refs.current[Math.min(v.length, length - 1)]?.focus();
          }}
        />
      ))}
    </div>
  );
}
