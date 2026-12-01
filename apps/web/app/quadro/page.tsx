import { SquareKanban } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AppShell, PageHeader } from "@/components/app-shell";
import { BoardSkeleton, BoardView } from "@/components/board/board-view";
import { PersonaSwitcher, SiteSwitcher } from "@/components/site-switcher";
import { DEMO_PERSONAS, getAccess, isDemo } from "@/lib/access";
import { getBoards } from "@/lib/board-server";
import { roleLabel, siteAlert } from "@/lib/site-alert";
import { getUptime } from "@/lib/uptime-server";

export default async function BoardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const persona = typeof params.como === "string" ? params.como : undefined;
  const [access, uptime] = await Promise.all([getAccess(persona), getUptime()]);
  const sites = (access?.sites ?? []).filter((s) => s.permissions.includes("board.view"));
  const requested = typeof params.site === "string" ? params.site : null;
  // No ?site= and several boards → "Todos os sites"; otherwise the chosen (or only) site.
  const site = sites.find((s) => s.siteId === requested) ?? (sites.length === 1 ? sites[0]! : null);
  const shown = site ? [site] : sites;
  // Not awaited: streams to the board (instant after F5); ignored when the tab already has a RAM copy.
  const initial = getBoards(shown.map((s) => s.siteId));

  return (
    <AppShell active="board" transitionKey={`${site?.siteId ?? "all"}-${persona ?? "voce"}`}>
      <div className="relative z-30">
        <PageHeader eyebrow={site ? `${site.name} · desenvolvimento` : sites.length ? "Todos os sites · desenvolvimento" : "Desenvolvimento"} title="Quadro">
          {isDemo() ? <PersonaSwitcher personas={DEMO_PERSONAS} current={persona ?? "voce"} /> : null}
          {sites.length ? <SiteSwitcher sites={sites.map((s) => ({ siteId: s.siteId, name: s.name, role: roleLabel(s), alert: siteAlert(s, uptime) }))} selected={site?.siteId ?? null} /> : null}
        </PageHeader>
      </div>

      {shown.length ? (
        <Suspense fallback={<BoardSkeleton />}>
          <BoardView
            key={`${shown.map((s) => s.siteId).join(",")}-${persona ?? "voce"}`}
            userId={access!.userId}
            initial={initial}
            sites={shown.map((s) => ({ siteId: s.siteId, name: s.name, permissions: s.permissions }))}
          />
        </Suspense>
      ) : (
        <section className="glass flex flex-col items-center gap-3 p-10 text-center">
          <span className="tile flex size-12 items-center justify-center">
            <SquareKanban className="size-6 text-primary" />
          </span>
          <h2 className="text-[15px] font-semibold text-ink">Nenhum quadro disponível</h2>
          <p className="max-w-sm text-[13px] text-ink-soft">Cada site tem seu quadro de desenvolvimento. Crie um site ou peça acesso de Desenvolvedor a quem cuida dele.</p>
          <Link href="/sites" className="btn btn-ghost mt-2">
            Ver sites
          </Link>
        </section>
      )}
    </AppShell>
  );
}
