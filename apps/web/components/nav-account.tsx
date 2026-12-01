"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, relativeTime, type MeSummary } from "@/lib/api";

/** One request per page view shared by both sidebar pieces (refreshed every minute while open). */
let cached: { at: number; value: Promise<MeSummary | null> } | null = null;
function summary(): Promise<MeSummary | null> {
  if (!cached || Date.now() - cached.at > 60_000) cached = { at: Date.now(), value: api<MeSummary>("/api/me/summary").catch(() => null) };
  return cached.value;
}
function useSummary() {
  const [s, setS] = useState<MeSummary | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void summary().then((v) => alive && setS(v));
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return s;
}

/** The account line at the top of the sidebar: real name and counts; opens Sites e pessoas. */
export function AccountBadge() {
  const s = useSummary();
  const name = s?.account ?? "…";
  const line = s ? [`${s.sites} ${s.sites === 1 ? "site" : "sites"}`, s.integrations !== null ? `${s.integrations} ${s.integrations === 1 ? "integração" : "integrações"}` : null].filter(Boolean).join(" · ") : "carregando";
  return (
    <Link href="/sites" className="well flex items-center gap-2.5 px-2.5 py-2 text-left hover:border-secondary/40">
      <span className="flex size-6 items-center justify-center rounded-md bg-gradient-to-b from-primary to-secondary font-mono text-[10px] font-bold text-bg">{name.slice(0, 1).toUpperCase()}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-ink">{name}</span>
        <span className="block truncate font-mono text-[10px] text-ink-faint">{line}</span>
      </span>
      <ChevronRight className="size-3.5 text-ink-faint" />
    </Link>
  );
}

/** "última coleta há 2 min": the newest real sync or probe. Amber after 15 min without any. */
export function CollectorStatus() {
  const s = useSummary();
  const last = s?.collector.lastRunAt ?? null;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!s) return <div className="h-6" />;
  const stale = !last || Date.now() - new Date(last).getTime() > 15 * 60_000;
  return (
    <div className="flex items-center gap-2 px-2.5 py-2 font-mono text-[10px] text-ink-faint" title={last ? new Date(last).toLocaleString("pt-BR") : undefined}>
      <span className={`size-1.5 rounded-full ${stale ? "bg-warn" : "bg-ok shadow-[0_0_6px_#38eac1]"}`} aria-hidden />
      {last ? `${stale ? "sem coleta" : "última coleta"} ${relativeTime(last)}` : "nenhuma coleta ainda"}
    </div>
  );
}
