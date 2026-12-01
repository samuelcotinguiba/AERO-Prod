import { Bell, CalendarDays, ShieldCheck } from "lucide-react";
import Link from "next/link";

const TABS = [
  { key: "seguranca", href: "/conta/seguranca", label: "Segurança", icon: ShieldCheck },
  { key: "notificacoes", href: "/conta/notificacoes", label: "Notificações", icon: Bell },
  { key: "agenda", href: "/conta/agenda", label: "Agenda", icon: CalendarDays },
] as const;

/** Same look as the segmented control, but real links (no button-inside-link). */
export function AccountTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Conta" className="inline-flex w-fit gap-0.5 rounded-full border border-line bg-bg/60 p-[3px]">
      {TABS.map(({ key, href, label, icon: Icon }) => {
        const on = key === active;
        return (
          <Link
            key={key}
            href={href}
            aria-current={on ? "page" : undefined}
            className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors ${
              on ? "bg-raised text-ink shadow-[inset_0_1px_0_rgb(184_243_224/0.1),0_1px_2px_rgb(0_0_0/0.5)]" : "text-ink-soft hover:text-ink"
            }`}
          >
            <Icon className={`size-3.5 ${on ? "text-ember" : ""}`} /> {label}
          </Link>
        );
      })}
    </nav>
  );
}
