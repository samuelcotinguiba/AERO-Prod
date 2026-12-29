"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

/** "claude-code 2.1.3" → "Claude Code 2.1.3". */
export function clientName(c: string | null) {
  if (!c) return null;
  const [name, ...rest] = c.split(" ");
  const nice: Record<string, string> = {
    "claude-code": "Claude Code",
    "claude-ai": "Claude",
    "aero-bridge": "Claude Desktop (ponte)",
  };
  return [nice[name!] ?? name, ...rest].join(" ");
}

export function CopyBox({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-ink-soft">{label}</span>
        <button
          type="button"
          className="flex items-center gap-1 font-mono text-[11px] text-ink-soft hover:text-ink"
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          }}
        >
          {done ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />} {done ? "copiado" : "copiar"}
        </button>
      </div>
      <pre className="well max-w-full overflow-x-auto whitespace-pre px-3 py-2 font-mono text-[11px] leading-relaxed text-ink">{value}</pre>
    </div>
  );
}
