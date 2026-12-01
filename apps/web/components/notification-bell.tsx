"use client";

import { ArrowRight, Bell, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { bellItems, fromApi, type ApiIncidentRow } from "@/lib/bell";
import type { Incident } from "@/lib/mock";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";

const SEV_ICON = {
  critical: { icon: CircleAlert, cls: "text-danger", label: "Crítico" },
  warning: { icon: TriangleAlert, cls: "text-warn", label: "Atenção" },
  info: { icon: Info, cls: "text-ink-faint", label: "Info" },
} as const;

function SevIcon({ severity }: { severity: keyof typeof SEV_ICON }) {
  const m = SEV_ICON[severity];
  const Icon = m.icon;
  return <Icon className={`mt-0.5 size-3.5 shrink-0 ${m.cls}`} aria-label={m.label} role="img" />;
}

const STATE_PT = { open: "aberto", acknowledged: "visto", resolved: "resolvido" } as const;

/**
 * The bell: a small panel with the 3–4 most urgent incidents (each opens its page) and a link to all
 * of them. The dot means something is still open.
 */
export function NotificationBell({ incidents: given, allHref = "/incidentes" }: { incidents?: Incident[]; allHref?: string }) {
  // Pages other than the overview don't load incidents: the bell fetches its own (open + last 24 h), every minute.
  const [fetched, setFetched] = useState<Incident[]>([]);
  useEffect(() => {
    if (given) return;
    let alive = true;
    const load = () =>
      api<{ incidents: ApiIncidentRow[] }>("/api/me/incidents?status=live&days=1")
        .then((r) => alive && setFetched(fromApi(r.incidents ?? [])))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [given]);
  const incidents = given ?? fetched;
  const [open, setOpen] = useState(false);
  // Phones: the panel spans the screen just below the bell (fixed), so it never covers the page title.
  const [top, setTop] = useState(64);
  const box = useRef<HTMLDivElement>(null);
  const items = bellItems(incidents);
  const live = incidents.filter((i) => i.status !== "resolved").length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={(e) => {
          setTop(Math.round(e.currentTarget.getBoundingClientRect().bottom + 8));
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={live ? `${live} ${live === 1 ? "incidente aberto" : "incidentes abertos"}` : "Notificações"}
        className={`well relative flex size-9 items-center justify-center rounded-full hover:border-secondary/40 ${open ? "border-secondary/50" : ""}`}
      >
        <Bell className="size-4 text-ink-soft" />
        {live ? <span className="absolute right-2 top-2 size-1.5 rounded-full bg-ember ring-2 ring-bg" /> : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Notificações"
          style={{ top }}
          className="dropdown-enter fixed inset-x-3 z-50 sm:!top-11 rounded-[12px] border border-line bg-surface p-1 shadow-[0_24px_48px_-12px_black,inset_0_1px_0_rgb(184_243_224/0.06)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[280px]"
        >
          <p className="eyebrow flex items-center justify-between px-2 pb-0.5 pt-1.5">
            <span>Notificações</span>
            <span className="font-mono normal-case tracking-normal text-ink-faint">{live ? `${live} ${live === 1 ? "aberto" : "abertos"}` : "nada aberto"}</span>
          </p>
          {items.length ? (
            <ul className="flex flex-col">
              {items.map((i) => (
                <li key={i.id}>
                  <Link
                    href={i.href ?? allHref}
                    onClick={() => setOpen(false)}
                    className={`flex items-start gap-2 rounded-[8px] px-2 py-1.5 hover:bg-raised ${i.status === "resolved" ? "opacity-60" : ""}`}
                  >
                    {/* Severity as an icon + label for screen readers (never color alone). */}
                    <SevIcon severity={i.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium leading-snug text-ink">{i.title}</span>
                      <span className="block truncate font-mono text-[10px] text-ink-faint">
                        {i.site ? `${i.site} · ` : ""}
                        {STATE_PT[i.status]} · {i.duration.startsWith("durou") ? i.duration : `há ${i.duration}`}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 px-2 py-3 text-[12px] text-ink-soft">
              <CheckCircle2 className="size-4 text-ok" /> Nenhum incidente nas últimas 24 h.
            </p>
          )}
          <Link
            href={allHref}
            onClick={() => setOpen(false)}
            className="mt-0.5 flex items-center justify-center gap-1.5 rounded-[8px] border-t border-line px-2 py-2 text-[11px] font-medium text-ink-soft hover:text-ink"
          >
            Ver todos os incidentes <ArrowRight className="size-3.5" />
          </Link>
        </div>
      ) : null}
    </div>
  );
}
