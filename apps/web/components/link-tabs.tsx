import Link from "next/link";

/** Segmented control made of real links (filters that live in the URL). */
export function LinkTabs({ label, items }: { label: string; items: { href: string; label: string; on: boolean }[] }) {
  return (
    <nav aria-label={label} className="inline-flex w-fit gap-0.5 rounded-full border border-line bg-bg/60 p-[3px]">
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          scroll={false}
          aria-current={t.on ? "page" : undefined}
          className={`inline-flex h-7 items-center rounded-full px-3 text-[12px] font-medium transition-colors ${
            t.on ? "bg-raised text-ink shadow-[inset_0_1px_0_rgb(184_243_224/0.1),0_1px_2px_rgb(0_0_0/0.5)]" : "text-ink-soft hover:text-ink"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
