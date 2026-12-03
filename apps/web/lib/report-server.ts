import "server-only";
import { cookies } from "next/headers";
import { isDemo } from "./access";

export interface SiteReport {
  site: { id: string; name: string };
  month: string;
  label: string;
  partial: boolean;
  until: string;
  prev: string;
  next: string | null;
  uptime: { overall: { pct: number | null; downMinutes: number; hoursWithData: number }; endpoints: { name: string; pct: number | null; down: string }[] } | null;
  incidents: {
    total: number;
    critical: number;
    warning: number;
    info: number;
    open: number;
    mttr: string | null;
    longest: string | null;
    list: { id: string; shortId: string; title: string; severity: "info" | "warning" | "critical"; openedAt: string; duration: string | null }[];
  } | null;
  cards: { created: number; completed: number; overdue: number } | null;
  maintenance: { windows: number; hours: number } | null;
}

/** GET /api/sites/:id/report with the person's cookies. null in demo mode or on error. */
export async function getReport(siteId: string, month?: string): Promise<SiteReport | { error: string } | null> {
  if (isDemo()) return null;
  try {
    const qs = month ? `?month=${encodeURIComponent(month)}` : "";
    const res = await fetch(`${process.env.API_URL ?? "http://localhost:4000"}/api/sites/${siteId}/report${qs}`, { headers: { cookie: (await cookies()).toString() }, cache: "no-store" });
    if (res.status === 400) return { error: ((await res.json()) as { message?: string }).message ?? "Mês inválido." };
    if (!res.ok) return null;
    return (await res.json()) as SiteReport;
  } catch {
    return null;
  }
}
