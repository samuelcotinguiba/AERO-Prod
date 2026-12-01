import { BackgroundBubbles } from "./bubbles";
import { Nav, type NavKey } from "./nav";
import { NotificationBell } from "./notification-bell";

/** `transitionKey` replays the glass-stack entrance (e.g. when the selected site changes). */
export function AppShell({ active, children, transitionKey }: { active: NavKey; children: React.ReactNode; transitionKey?: string }) {
  return (
    <>
      <BackgroundBubbles />
      <div className="mx-auto flex max-w-[1440px] gap-4 p-4 pb-28 lg:pb-4">
        <Nav active={active} />
        <main key={transitionKey} className="stack-enter flex min-w-0 flex-1 flex-col gap-4">
          {children}
        </main>
      </div>
    </>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow: string; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="relative z-30 flex flex-wrap items-center gap-3 px-1 pt-1">
      <div className="mr-auto min-w-0">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-1 truncate text-xl font-semibold tracking-tight text-ink">{title}</h1>
      </div>
      {children}
      {/* The bell on every page (the overview has its own header with it). */}
      <NotificationBell />
    </header>
  );
}
