"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertOctagon, CalendarClock, CheckSquare, ChevronDown, ChevronsUp, GitBranch, GitPullRequest, Sparkles, TriangleAlert } from "lucide-react";
import { LABEL_COLORS, cardKey } from "@aero/board";
import type { BoardCard, BoardLabel } from "@/lib/board-client";

export function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

export function dueInfo(dueAt: string | null): { label: string; tone: "late" | "soon" | "ok" } | null {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  const days = Math.ceil((d.getTime() - Date.now()) / 86_400_000);
  const label = days === 0 ? "hoje" : days === 1 ? "amanhã" : days === -1 ? "ontem" : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
  return { label: days < 0 ? `atrasado · ${label}` : label, tone: days < 0 ? "late" : days <= 2 ? "soon" : "ok" };
}

const PRIORITY = {
  urgent: { icon: ChevronsUp, label: "Urgente", cls: "text-ember" },
  high: { icon: ChevronsUp, label: "Alta", cls: "text-warn" },
  medium: null,
  low: { icon: ChevronDown, label: "Baixa", cls: "text-ink-faint" },
} as const;

export function LabelChip({ label }: { label: BoardLabel }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line px-1.5 py-px text-[10px] font-medium text-ink-soft">
      <span className="size-1.5 rounded-full" style={{ background: LABEL_COLORS[label.color] }} aria-hidden />
      {label.name}
    </span>
  );
}

export function Avatar({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <span
      title={name}
      className="flex shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-primary to-secondary font-bold text-bg ring-2 ring-surface"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {initials(name)}
    </span>
  );
}

/** The card face — shared by the sortable tile and the drag overlay. */
/** Top-left shows the card's site (store) name; the code (LOJA-12) is only a tooltip here. */
export function CardFace({ card, prefix, labels, people, lifted, siteName }: { card: BoardCard; prefix: string; labels: BoardLabel[]; people: { userId: string; name: string }[]; lifted?: boolean; siteName?: string }) {
  const pr = PRIORITY[card.priority];
  const due = dueInfo(card.dueAt);
  const doneItems = card.checklist.filter((c) => c.done).length;
  const pull = card.links.find((l) => l.kind === "pull_request");
  const branch = card.links.find((l) => l.kind === "branch");
  const incidentOpen = card.incident && card.incident.status !== "resolved";

  return (
    <div
      className={`relative flex flex-col gap-2 rounded-[12px] border bg-raised p-3 text-left transition-[border-color,box-shadow] ${
        lifted
          ? "rotate-[1.5deg] border-ember/50 shadow-[0_24px_48px_-12px_black,0_0_0_1px_rgb(255_120_79/0.15)]"
          : "border-line shadow-[inset_0_1px_0_rgb(184_243_224/0.06)] hover:border-secondary/40"
      }`}
    >
      {incidentOpen ? <span aria-hidden className={`absolute inset-y-3 -left-px w-[2px] rounded-full ${card.incident!.severity === "critical" ? "bg-ember" : "bg-warn"}`} /> : null}
      <div className="flex items-center gap-1.5">
        {/* The site (store) the card belongs to; the code stays in the open card and in search. */}
        <span className="inline-flex min-w-0 items-center gap-1.5" title={cardKey(prefix, card.number)}>
          {siteName ? (
            <>
              <span className="flex size-[16px] shrink-0 items-center justify-center rounded-[4px] border border-line bg-surface font-mono text-[7px] font-semibold text-ink-soft">{initials(siteName)}</span>
              <span className="truncate text-[11px] text-ink-soft">{siteName}</span>
            </>
          ) : (
            <span className="font-mono text-[10px] text-ink-faint">{cardKey(prefix, card.number)}</span>
          )}
        </span>
        {card.createdByClaude ? (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-ember/10 px-1.5 py-px text-[10px] font-medium text-ember" title="Criado pelo Claude">
            <Sparkles className="size-2.5" /> Claude
          </span>
        ) : null}
        {pr ? (
          <span className={`ml-auto inline-flex items-center gap-0.5 text-[10px] font-medium ${pr.cls}`} title={`Prioridade ${pr.label.toLowerCase()}`}>
            <pr.icon className="size-3" /> {pr.label}
          </span>
        ) : null}
      </div>

      <p className="text-[13px] font-medium leading-snug text-ink">{card.title}</p>

      {card.labelIds.length ? (
        <div className="flex flex-wrap gap-1">
          {card.labelIds.map((id) => {
            const l = labels.find((x) => x.id === id);
            return l ? <LabelChip key={id} label={l} /> : null;
          })}
        </div>
      ) : null}

      {card.incident ? (
        <span
          className={`inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
            incidentOpen ? (card.incident.severity === "critical" ? "border-ember/40 text-ember" : "border-warn/40 text-warn") : "border-line text-ink-faint line-through"
          }`}
        >
          {card.incident.severity === "critical" ? <AlertOctagon className="size-3" /> : <TriangleAlert className="size-3" />}
          {card.incident.title}
        </span>
      ) : null}

      {card.checklist.length || due || pull || branch || card.assignees.length ? (
        <div className="flex items-center gap-2.5 pt-0.5 text-[10px] text-ink-faint">
          {card.checklist.length ? (
            <span className={`inline-flex items-center gap-1 ${doneItems === card.checklist.length ? "text-ok" : ""}`}>
              <CheckSquare className="size-3" /> {doneItems}/{card.checklist.length}
            </span>
          ) : null}
          {due ? (
            <span className={`inline-flex items-center gap-1 ${due.tone === "late" ? "text-ember" : due.tone === "soon" ? "text-warn" : ""}`}>
              <CalendarClock className="size-3" /> {due.label}
            </span>
          ) : null}
          {pull ? (
            <span className="inline-flex items-center gap-1 text-primary" title={pull.title ?? "Pull request"}>
              <GitPullRequest className="size-3" /> PR
            </span>
          ) : branch ? (
            <span className="inline-flex items-center gap-1" title={branch.title ?? "branch"}>
              <GitBranch className="size-3" />
            </span>
          ) : null}
          <span className="ml-auto flex -space-x-1.5">
            {card.assignees.slice(0, 3).map((id) => {
              const p = people.find((x) => x.userId === id);
              return p ? <Avatar key={id} name={p.name} size={20} /> : null;
            })}
          </span>
        </div>
      ) : null}

    </div>
  );
}

export function SortableCard({ card, onOpen, disabled, ...face }: { card: BoardCard; prefix: string; labels: BoardLabel[]; people: { userId: string; name: string }[]; siteName?: string; onOpen: () => void; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.id, data: { type: "card", columnId: card.columnId }, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`touch-manipulation ${isDragging ? "opacity-30" : ""}`}
      {...attributes}
      {...listeners}
      aria-roledescription="cartão arrastável"
      onClick={onOpen}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (e.key === "Enter") onOpen();
      }}
    >
      <CardFace card={card} {...face} />
    </li>
  );
}
