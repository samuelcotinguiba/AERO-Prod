"use client";

import { Check, ChevronDown, Eye, Globe, Layers } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/** A site that needs a look: "critical" (ember) wins over "warning" (amber); nothing when fine. */
export interface SiteAlert {
  level: "critical" | "warning";
  /** Only the items of that level, e.g. ["MongoDB Atlas fora do ar"]. */
  items: string[];
}

type Option = { value: string; label: string; hint?: string; alert?: SiteAlert | null };

function AlertDot({ alert, className = "" }: { alert?: SiteAlert | null; className?: string }) {
  if (!alert) return null;
  const critical = alert.level === "critical";
  return (
    <span
      role="img"
      aria-label={critical ? "precisa de atenção urgente" : "pede uma olhada"}
      className={`${critical ? "pulse-dot bg-ember text-ember" : "bg-warn text-warn"} inline-block size-2 shrink-0 rounded-full shadow-[0_0_8px_currentColor] ${className}`}
    />
  );
}

function Menu({ icon: Icon, current, options, onPick, label, title }: { icon: typeof Globe; current: Option; options: Option[]; onPick: (v: string) => void; label: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const toggle = () => {
    // open toward whichever side has room for the 20rem menu
    const r = ref.current?.getBoundingClientRect();
    if (r) setAlignRight(r.left + 320 > window.innerWidth - 12);
    setOpen((o) => !o);
  };
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={toggle}
        className="well flex h-9 max-w-[240px] items-center gap-2 rounded-full px-3.5 text-[13px] font-medium text-ink hover:border-secondary/40"
      >
        <Icon className="size-3.5 shrink-0 text-ember" />
        <span className="truncate">{current.label}</span>
        <AlertDot alert={current.alert} />
        <ChevronDown className={`size-3.5 shrink-0 text-ink-faint transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open ? (
        <>
          {/* opaque dropdown right below the trigger (mobile and desktop); the invisible layer catches taps outside on touch */}
          <button type="button" aria-label="Fechar" tabIndex={-1} className="fixed inset-0 z-40 cursor-default sm:hidden" onClick={() => setOpen(false)} />
          <div
            aria-label={title}
            className={`dropdown-enter absolute ${alignRight ? "right-0 origin-top-right" : "left-0 origin-top-left"} top-full z-50 mt-2 w-[min(20rem,calc(100vw-1.5rem))] rounded-[var(--radius-card)] border border-line bg-surface p-1.5 shadow-[0_24px_48px_-16px_black]`}
          >
            <ul role="listbox" aria-label={label} className="max-h-[60dvh] overflow-y-auto">
              {options.map((o) => {
                const selected = o.value === current.value;
                return (
                  <li key={o.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setOpen(false);
                        onPick(o.value);
                      }}
                      className={`flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-left transition-colors sm:py-2 ${selected ? "bg-raised" : "hover:bg-raised active:bg-raised"}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[14px] text-ink sm:text-[13px]">{o.label}</span>
                          <AlertDot alert={o.alert} />
                        </span>
                        {o.alert ? (
                          <span className={`block truncate text-[11px] ${o.alert.level === "critical" ? "text-ember" : "text-warn"}`}>{o.alert.items.join(" · ")}</span>
                        ) : o.hint ? (
                          <span className="block truncate font-mono text-[10px] text-ink-faint">{o.hint}</span>
                        ) : null}
                      </span>
                      {selected ? <Check className="size-4 shrink-0 text-ok" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}

function useSetParam() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "como") next.delete("site"); // a different person sees different sites
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };
}

/** Combined state for "Todos os sites": critical if any site is critical, else warning if any. */
function combine(alerts: (SiteAlert | null | undefined)[]): SiteAlert | null {
  const crit = alerts.filter((a): a is SiteAlert => a?.level === "critical");
  if (crit.length) return { level: "critical", items: crit.flatMap((a) => a.items) };
  const warn = alerts.filter((a): a is SiteAlert => a?.level === "warning");
  if (warn.length) return { level: "warning", items: warn.flatMap((a) => a.items) };
  return null;
}

/** "Todos os sites" + one entry per site, each flagged ember (critical) or amber (attention) when it needs a look. */
export function SiteSwitcher({ sites, selected, allowAll = true }: { sites: { siteId: string; name: string; role: string; alert?: SiteAlert | null }[]; selected: string | null; allowAll?: boolean }) {
  const setParam = useSetParam();
  if (sites.length <= 1) {
    const only = sites[0];
    return only ? (
      <span className="well flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium text-ink">
        <Globe className="size-3.5 text-ember" /> {only.name}
        <AlertDot alert={only.alert} />
      </span>
    ) : null;
  }
  const options: Option[] = [
    ...(allowAll ? [{ value: "", label: "Todos os sites", hint: `${sites.length} sites`, alert: combine(sites.map((s) => s.alert)) }] : []),
    ...sites.map((s) => ({ value: s.siteId, label: s.name, hint: s.role, alert: s.alert })),
  ];
  const current = options.find((o) => o.value === (selected ?? "")) ?? options[0]!;
  return <Menu icon={selected ? Globe : Layers} current={current} options={options} onPick={(v) => setParam("site", v || null)} label="Escolher site" title="Sites" />;
}

/** Dev/demo only: preview the dashboard as another person. */
export function PersonaSwitcher({ personas, current }: { personas: Record<string, { label: string }>; current: string }) {
  const setParam = useSetParam();
  const options = Object.entries(personas).map(([value, p]) => ({ value, label: p.label, hint: "demonstração" }));
  return (
    <Menu
      icon={Eye}
      current={options.find((o) => o.value === current) ?? options[0]!}
      options={options}
      onPick={(v) => setParam("como", v === "voce" ? null : v)}
      label="Ver como (demonstração)"
      title="Ver como"
    />
  );
}
