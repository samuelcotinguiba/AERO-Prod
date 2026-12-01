import { AccountBadge, CollectorStatus } from "./nav-account";
import { Activity, Bell, Boxes, Globe, LayoutDashboard, Plug, Settings, Sparkles, SquareKanban } from "lucide-react";

export type NavKey = "overview" | "board" | "sites" | "resources" | "incidents" | "claude" | "integrations" | "alerts" | "account";

const links: { key: NavKey; href: string; label: string; short: string; icon: typeof Boxes; badge?: number }[] = [
  { key: "overview", href: "/", label: "Visão geral", short: "Visão", icon: LayoutDashboard },
  { key: "board", href: "/quadro", label: "Quadro", short: "Quadro", icon: SquareKanban },
  { key: "sites", href: "/sites", label: "Sites e pessoas", short: "Sites", icon: Globe },
  { key: "resources", href: "/recursos", label: "Recursos", short: "Recursos", icon: Boxes },
  { key: "incidents", href: "/incidentes", label: "Incidentes", short: "Incidentes", icon: Activity },
  { key: "claude", href: "/claude", label: "Claude", short: "Claude", icon: Sparkles },
  { key: "integrations", href: "/integracoes", label: "Integrações", short: "Integrar", icon: Plug },
  { key: "alerts", href: "/alertas", label: "Alertas", short: "Alertas", icon: Bell },
];

function Logo() {
  return (
    <div className="flex items-center gap-2.5 px-1.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon.svg" alt="" className="size-8" />
      <span className="text-[17px] font-semibold tracking-tight text-ink">
        aero<span className="text-ember">.</span>
      </span>
    </div>
  );
}

/** Desktop: glass sidebar. Mobile: bottom tab bar (PWA-friendly). */
export function Nav({ active = "overview" }: { active?: NavKey }) {
  return (
    <>
      <aside className="glass sticky top-4 hidden h-[calc(100vh-2rem)] w-56 shrink-0 flex-col gap-5 p-3 lg:flex">
        <div className="pt-1.5">
          <Logo />
        </div>

        <AccountBadge />

        <nav className="flex flex-col gap-0.5" aria-label="Principal">
          {links.map(({ key, href, label, icon: Icon, badge }) => (
            <a
              key={label}
              href={href}
              aria-current={key === active ? "page" : undefined}
              className={`relative flex h-9 items-center gap-3 rounded-[10px] px-2.5 text-[13px] font-medium transition-colors ${
                key === active ? "bg-raised text-ink shadow-[inset_0_1px_0_rgb(184_243_224/0.07)]" : "text-ink-soft hover:bg-raised/60 hover:text-ink"
              }`}
            >
              {key === active ? <span aria-hidden className="absolute -left-3 top-2 h-5 w-[3px] rounded-r-full bg-ember shadow-[0_0_12px_rgb(255_120_79/0.7)]" /> : null}
              <Icon className={`size-4 ${key === active ? "text-ember" : ""}`} strokeWidth={2} />
              {label}
              {badge ? (
                <span className="ml-auto rounded-md bg-ember/15 px-1.5 py-px font-mono text-[10px] font-semibold text-ember" aria-label={`${badge} abertos`}>
                  {badge}
                </span>
              ) : null}
            </a>
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-1">
          <a
            href="/conta/seguranca"
            aria-current={active === "account" ? "page" : undefined}
            className={`flex h-9 items-center gap-3 rounded-[10px] px-2.5 text-[13px] font-medium hover:bg-raised/60 hover:text-ink ${active === "account" ? "bg-raised text-ink" : "text-ink-soft"}`}
          >
            <Settings className={`size-4 ${active === "account" ? "text-ember" : ""}`} /> Conta e segurança
          </a>
          <CollectorStatus />
        </div>
      </aside>

      <nav
        aria-label="Principal"
        className="glass fixed inset-x-3 bottom-3 z-30 flex justify-around px-1 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        {links.filter((l) => ["overview", "incidents", "resources", "board", "sites", "claude"].includes(l.key)).map(({ key, href, label, short, icon: Icon, badge }) => (
          <a
            key={label}
            href={href}
            aria-current={key === active ? "page" : undefined}
            aria-label={label}
            className={`relative flex min-w-0 flex-1 flex-col items-center gap-1 rounded-[10px] px-0.5 py-1.5 text-[10px] font-medium ${
              key === active ? "text-ink" : "text-ink-faint"
            }`}
          >
            <Icon className={`size-5 ${key === active ? "text-ember" : ""}`} strokeWidth={2} />
            {short}
            {badge ? <span className="absolute right-3 top-1 size-1.5 rounded-full bg-danger" aria-hidden /> : null}
          </a>
        ))}
      </nav>
    </>
  );
}
