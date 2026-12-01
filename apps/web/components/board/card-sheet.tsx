"use client";

import { AlertOctagon, Archive, CalendarClock, Check, ChevronRight, Copy, GitBranch, GitCommitHorizontal, GitMerge, GitPullRequest, Plus, Sparkles, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { branchName, cardKey, type Priority } from "@aero/board";
import type { Permission } from "@aero/permissions";
import { ThreadPanel } from "@/components/comments/thread-panel";
import { Sheet } from "@/components/sites/sheet";
import type { BoardCard, BoardColumn, BoardLabel, CardPatch } from "@/lib/board-client";
import { Avatar, LabelChip } from "./card-tile";

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: "low", label: "Baixa" },
  { value: "medium", label: "Normal" },
  { value: "high", label: "Alta" },
  { value: "urgent", label: "Urgente" },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="eyebrow">{title}</h3>
      {children}
    </section>
  );
}

const LINK_ORDER = { pull_request: 0, branch: 1, commit: 2, deploy: 3 } as const;
const STATE_PT: Record<string, string> = { draft: "rascunho", open: "aberto", merged: "mergeado", closed: "fechado", active: "", deleted: "apagada", pushed: "" };

/** Copies a branch name that links itself to this card (git checkout -b …). */
function CopyBranch({ name }: { name: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(name);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="well mt-1 flex w-full items-center gap-2 px-2.5 py-2 text-left text-[12px] text-ink-soft hover:text-ink"
      title="Copiar nome da branch"
    >
      <GitBranch className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate font-mono text-ink">{name}</span>
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px]">
        {done ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />} {done ? "copiado" : "copiar branch"}
      </span>
    </button>
  );
}

export function CardSheet({
  card,
  siteId,
  meId,
  prefix,
  siteName,
  columns,
  labels,
  people,
  permissions,
  github,
  onClose,
  onPatch,
  onMove,
  onArchive,
}: {
  card: BoardCard | null;
  siteId: string;
  meId: string;
  prefix: string;
  siteName?: string;
  columns: BoardColumn[];
  labels: BoardLabel[];
  people: { userId: string; name: string }[];
  permissions: Permission[];
  github?: { connected: boolean; canConnect: boolean };
  onClose: () => void;
  onPatch: (patch: CardPatch) => void;
  onMove: (columnId: string) => void;
  onArchive: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newItem, setNewItem] = useState("");
  useEffect(() => {
    setTitle(card?.title ?? "");
    setDescription(card?.description ?? "");
    setNewItem("");
  }, [card?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!card) return null;
  const canEdit = permissions.includes("board.edit");
  const canMove = permissions.includes("board.move");
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <Sheet
      open
      onClose={onClose}
      eyebrow={siteName ? `${siteName} · ${cardKey(prefix, card.number)}` : cardKey(prefix, card.number)}
      title={card.title}
      footer={
        canEdit ? (
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="btn btn-ghost h-10 text-xs" onClick={onArchive}>
              <Archive className="size-3.5" /> Arquivar
            </button>
            <button type="button" className="btn btn-ember h-10" onClick={onClose}>
              <Check className="size-4" /> Pronto
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-6">
        {card.createdByClaude ? (
          <p className="flex items-start gap-2 rounded-[10px] border border-ember/25 bg-ember/[0.06] px-3 py-2 text-[12px] text-ink-soft">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-ember" /> Criado pelo Claude a partir de um incidente. Revise e ajuste à vontade.
          </p>
        ) : null}

        {canEdit ? (
          <input
            aria-label="Título"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title !== card.title && onPatch({ title: title.trim() })}
            className="well h-11 px-3.5 text-[15px] font-semibold text-ink focus:border-ember focus:outline-none"
          />
        ) : null}

        <Section title="Coluna">
          <div className="flex flex-wrap gap-1.5">
            {columns.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={!canMove}
                aria-pressed={c.id === card.columnId}
                onClick={() => c.id !== card.columnId && onMove(c.id)}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed ${
                  c.id === card.columnId ? "border-ember/60 bg-ember/10 text-ink" : "border-line text-ink-soft hover:border-secondary/40 hover:text-ink"
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </Section>

        {card.incident ? (
          <Section title="Incidente ligado">
            <div className={`flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[12px] ${card.incident.status === "resolved" ? "border-line text-ink-faint" : "border-ember/30 text-ink"}`}>
              <AlertOctagon className={`size-4 ${card.incident.status === "resolved" ? "text-ok" : "text-ember"}`} />
              <Link href={`/incidentes/${card.incident.id}`} className="flex-1 hover:underline">
                {card.incident.title}
              </Link>
              <span className="font-mono text-[10px] text-ink-faint">{card.incident.status === "resolved" ? "resolvido" : "aberto"}</span>
            </div>
            <p className="text-[11px] text-ink-faint">Mover o cartão para uma coluna de conclusão resolve o incidente; tirá-lo de lá reabre.</p>
          </Section>
        ) : null}

        <div className="flex flex-col gap-6">
          <Section title="Prioridade">
            <div className={`segmented w-full [&>button]:flex-1 ${canEdit ? "" : "pointer-events-none opacity-50"}`} role="group" aria-label="Prioridade">
              {PRIORITIES.map((p) => (
                <button key={p.value} type="button" aria-pressed={card.priority === p.value} onClick={() => onPatch({ priority: p.value })}>
                  {p.label}
                </button>
              ))}
            </div>
          </Section>
          <Section title="Prazo">
            <label className="well flex h-9 items-center gap-2 px-3 focus-within:border-ember/60 sm:max-w-56">
              <CalendarClock className="size-3.5 text-ink-faint" />
              <input
                type="date"
                disabled={!canEdit}
                value={card.dueAt ? card.dueAt.slice(0, 10) : ""}
                onChange={(e) => onPatch({ dueAt: e.target.value ? new Date(`${e.target.value}T12:00:00`).toISOString() : null })}
                className="w-full bg-transparent text-[13px] text-ink [color-scheme:dark] focus:outline-none"
              />
              {card.dueAt && canEdit ? (
                <button type="button" aria-label="Remover prazo" onClick={() => onPatch({ dueAt: null })} className="text-ink-faint hover:text-ink">
                  <X className="size-3.5" />
                </button>
              ) : null}
            </label>
          </Section>
        </div>

        <Section title="Responsáveis">
          <div className="flex flex-wrap gap-1.5">
            {people.map((p) => {
              const on = card.assignees.includes(p.userId);
              return (
                <button
                  key={p.userId}
                  type="button"
                  disabled={!canEdit}
                  aria-pressed={on}
                  onClick={() => onPatch({ assignees: toggle(card.assignees, p.userId) })}
                  className={`inline-flex items-center gap-1.5 rounded-full border py-1 pl-1 pr-3 text-[12px] transition-colors ${on ? "border-ok/50 bg-ok/10 text-ink" : "border-line text-ink-soft hover:text-ink"}`}
                >
                  <Avatar name={p.name} size={20} /> {p.name.split(" ")[0]}
                </button>
              );
            })}
          </div>
        </Section>

        <Section title="Etiquetas">
          <div className="flex flex-wrap gap-1.5">
            {labels.map((l) => {
              const on = card.labelIds.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  disabled={!canEdit}
                  aria-pressed={on}
                  onClick={() => onPatch({ labelIds: toggle(card.labelIds, l.id) })}
                  className={`rounded-full transition-opacity ${on ? "" : "opacity-40 hover:opacity-80"}`}
                >
                  <LabelChip label={l} />
                </button>
              );
            })}
          </div>
        </Section>

        <Section title="Descrição">
          <textarea
            aria-label="Descrição"
            disabled={!canEdit}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== card.description && onPatch({ description })}
            rows={5}
            placeholder="Contexto, critérios de aceite, links… (markdown)"
            className="well min-h-28 resize-y p-3 text-[13px] leading-relaxed text-ink placeholder:text-ink-faint focus:border-ember/60 focus:outline-none"
          />
        </Section>

        <Section title={`Checklist ${card.checklist.length ? `· ${card.checklist.filter((c) => c.done).length}/${card.checklist.length}` : ""}`}>
          <ul className="flex flex-col gap-1">
            {card.checklist.map((item) => (
              <li key={item.id} className="group flex items-center gap-2.5 rounded-[8px] px-1 py-1 hover:bg-raised">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={item.done}
                  disabled={!canEdit}
                  onClick={() => onPatch({ checklist: card.checklist.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c)) })}
                  className={`flex size-4 shrink-0 items-center justify-center rounded-[5px] border ${item.done ? "border-ok bg-ok text-bg" : "border-line"}`}
                >
                  {item.done ? <Check className="size-3" strokeWidth={3} /> : null}
                </button>
                <span className={`flex-1 text-[13px] ${item.done ? "text-ink-faint line-through" : "text-ink"}`}>{item.text}</span>
                {canEdit ? (
                  <button
                    type="button"
                    aria-label={`Remover ${item.text}`}
                    onClick={() => onPatch({ checklist: card.checklist.filter((c) => c.id !== item.id) })}
                    className="text-ink-faint opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {canEdit ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newItem.trim()) return;
                onPatch({ checklist: [...card.checklist, { id: crypto.randomUUID().slice(0, 8), text: newItem.trim(), done: false }] });
                setNewItem("");
              }}
              className="well flex h-9 items-center gap-2 px-3 focus-within:border-ember/60"
            >
              <Plus className="size-3.5 text-ink-faint" />
              <input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Adicionar item" className="w-full bg-transparent text-[13px] text-ink placeholder:text-ink-faint focus:outline-none" />
            </form>
          ) : null}
        </Section>

        {permissions.includes("code.view") ? (
          <Section title="Código">
            {card.links.length ? (
              <ul className="flex flex-col gap-1">
                {[...card.links]
                  .sort((a, b) => LINK_ORDER[a.kind] - LINK_ORDER[b.kind])
                  .map((l, i) => {
                    const Icon = l.kind === "pull_request" ? (l.state === "merged" ? GitMerge : GitPullRequest) : l.kind === "commit" ? GitCommitHorizontal : GitBranch;
                    return (
                      <li key={i}>
                        <a
                          href={l.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`flex items-center gap-2 rounded-[8px] px-1.5 py-1 text-[12px] text-ink-soft hover:bg-raised/60 hover:text-ink ${l.state === "deleted" || l.state === "closed" ? "opacity-60" : ""}`}
                        >
                          <Icon className={`size-3.5 shrink-0 ${l.kind === "pull_request" && (l.state === "open" || l.state === "merged") ? "text-primary" : ""}`} />
                          <span className="min-w-0 flex-1 truncate font-mono">{l.title}</span>
                          {l.state && STATE_PT[l.state] ? <span className="shrink-0 font-mono text-[10px] text-ink-faint">{STATE_PT[l.state]}</span> : null}
                        </a>
                      </li>
                    );
                  })}
              </ul>
            ) : github && !github.connected ? (
              github.canConnect ? (
                <Link
                  href={`/integracoes?site=${siteId}#github`}
                  className="well group flex items-center gap-3 px-3 py-2.5 text-left hover:border-secondary/40"
                >
                  <GitPullRequest className="size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-ink">Conectar GitHub</span>
                    <span className="block text-[11px] text-ink-faint">Uma vez por loja. Depois, branches e PRs aparecem aqui e o cartão anda sozinho.</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" />
                </Link>
              ) : (
                <p className="text-[12px] text-ink-faint">O GitHub não está conectado nesta loja. Peça a quem gerencia as integrações.</p>
              )
            ) : (
              <p className="text-[12px] text-ink-faint">Nenhuma branch, PR ou commit ainda. Use o código {cardKey(prefix, card.number)} no nome da branch, no título do PR ou no commit.</p>
            )}
            <CopyBranch name={branchName(prefix, card.number, card.title)} />
          </Section>
        ) : null}

        <div className="border-t border-line pt-5">
          <ThreadPanel siteId={siteId} targetType="card" targetId={card.id} meId={meId} canSeeHistory={permissions.includes("activity.view")} />
        </div>
      </div>
    </Sheet>
  );
}
