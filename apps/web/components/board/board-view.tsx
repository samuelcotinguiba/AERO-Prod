"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Archive, CheckCircle2, Plus, Search, Settings2, TriangleAlert, UserRound, X } from "lucide-react";
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cardKey, type ColumnKind } from "@aero/board";
import type { Permission } from "@aero/permissions";
import { ApiError } from "@/lib/api";
import { boardApi, type BoardCard, type BoardColumn, type BoardData, type CardPatch } from "@/lib/board-client";
import { addCard as withCard, applyMove, applyPatch, applyServerPositions, removeCard } from "@/lib/board-ops";
import { enqueue, forgetBoard, pendingChanges, readBoard, settled, writeBoard } from "@/lib/board-store";
import { ArchivedSheet } from "./archived-sheet";
import { BoardSettingsSheet, KIND_LABEL } from "./board-settings-sheet";
import { CardSheet } from "./card-sheet";
import { CardFace, SortableCard } from "./card-tile";

export interface BoardSite {
  siteId: string;
  name: string;
  /** From the server — the same source the API enforces. */
  permissions: Permission[];
}

/** A column on screen: the site's real column (one site) or a column per kind (all sites). */
interface ViewColumn {
  id: string;
  name: string;
  kind: ColumnKind;
  wipLimit: number | null;
}

type Items = Record<string, string[]>;
const KINDS: ColumnKind[] = ["backlog", "todo", "doing", "review", "done"];

function Column({
  column,
  count,
  children,
  full,
  blocked,
  addSites,
  onAdd,
}: {
  column: ViewColumn;
  count: number;
  children: React.ReactNode;
  full: boolean;
  blocked: boolean;
  /** Sites where the person may create cards here (empty = no add button; >1 = pick the site). */
  addSites: { siteId: string; name: string }[];
  onAdd: (title: string, siteId: string) => Promise<void>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id, data: { type: "column" } });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [site, setSite] = useState(addSites[0]?.siteId ?? "");

  return (
    <section
      id={`col-${column.id}`}
      aria-label={column.name}
      className={`glass flex max-h-[calc(100dvh-15rem)] w-[86vw] max-w-[340px] shrink-0 snap-center flex-col p-2.5 transition-colors sm:w-[292px] lg:max-h-[calc(100dvh-11rem)] ${
        blocked ? "!border-ember/60" : isOver ? "!border-secondary/50" : ""
      }`}
    >
      <header className="flex items-center gap-2 px-1.5 pb-2.5 pt-1">
        <h2 className="text-[13px] font-semibold text-ink">{column.name}</h2>
        <span
          className={`rounded-full px-1.5 py-px font-mono text-[10px] ${full ? "bg-ember/15 text-ember" : "text-ink-faint"}`}
          title={column.wipLimit ? `Limite de ${column.wipLimit} cartões` : undefined}
        >
          {count}
          {column.wipLimit ? `/${column.wipLimit}` : ""}
        </span>
        {blocked ? (
          <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-ember">
            <TriangleAlert className="size-3" /> cheia
          </span>
        ) : null}
      </header>
      <ul ref={setNodeRef} className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-0.5 pb-1">
        {children}
        {!count && !adding ? <li className="rounded-[12px] border border-dashed border-line px-3 py-6 text-center text-[12px] text-ink-faint">Solte cartões aqui</li> : null}
      </ul>
      {addSites.length ? (
        adding ? (
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!title.trim() || !site) return;
              await onAdd(title.trim(), site);
              setTitle("");
            }}
          >
            {addSites.length > 1 ? (
              <select aria-label="Site do cartão" value={site} onChange={(e) => setSite(e.target.value)} className="well h-8 px-2 text-[12px] text-ink [color-scheme:dark]">
                {addSites.map((s) => (
                  <option key={s.siteId} value={s.siteId}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : null}
            <textarea
              autoFocus
              rows={2}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
                if (e.key === "Escape") setAdding(false);
              }}
              placeholder="O que precisa ser feito?"
              className="well resize-none p-2.5 text-[13px] text-ink placeholder:text-ink-faint focus:border-ember/60 focus:outline-none"
            />
            <div className="flex gap-2">
              <button type="submit" className="btn btn-ember h-8 px-3 text-xs">
                Adicionar
              </button>
              <button type="button" className="btn btn-ghost h-8 px-3 text-xs" onClick={() => setAdding(false)}>
                Cancelar
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="mt-2 flex items-center gap-1.5 rounded-[10px] px-2 py-2 text-[12px] text-ink-faint transition-colors hover:bg-raised hover:text-ink"
          >
            <Plus className="size-3.5" /> Adicionar cartão
          </button>
        )
      ) : null}
    </section>
  );
}

/** One site (its real columns) or several (columns grouped by kind; each card shows its site). */
export function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="glass h-96 w-[292px] shrink-0 animate-pulse" />
      ))}
    </div>
  );
}

export function BoardView({ sites, userId, initial }: { sites: BoardSite[]; userId: string; initial?: Promise<Record<string, BoardData> | null> }) {
  const multi = sites.length > 1;
  // A copy in RAM (this tab only, this user only) shows the board at once; it is refreshed right after.
  const [fromRam] = useState(() => {
    const cached = sites.map((s) => [s.siteId, readBoard(s.siteId, userId)] as const);
    return cached.every(([, b]) => b) ? (Object.fromEntries(cached) as Record<string, BoardData>) : null;
  });
  // No RAM copy (full reload): use what the server fetched while rendering the page (fresh, so no refetch).
  const server = fromRam || !initial ? null : use(initial);
  const [fromServer] = useState(() => (server && sites.every((s) => server[s.siteId]?.me.userId === userId) ? server : null));
  const [boards, setBoards] = useState<Record<string, BoardData> | null>(fromRam ?? fromServer);
  /** Always the latest boards: every change is computed on this, never on a render's snapshot. */
  const boardsRef = useRef(boards);
  const dragging = useRef(false);
  const refreshAfterDrag = useRef(false);
  /**
   * What the server has confirmed (last load + every accepted change). It is what goes to the RAM
   * copy, and what the screen falls back to when a change fails and the server can't be reached.
   */
  const confirmedRef = useRef<Record<string, BoardData>>({ ...(boards ?? {}) });
  const failedSites = useRef(new Set<string>());
  const lastRefresh = useRef(0);
  const [items, setItems] = useState<Items>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [blockedColumn, setBlockedColumn] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
  const [toast, setToastState] = useState<{ text: string; tone: "error" | "ok" } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mobileCol, setMobileCol] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const dragOrigin = useRef<string | null>(null);
  const setToast = (text: string | null, tone: "error" | "ok" = "error") => setToastState(text ? { text, tone } : null);

  const siteKey = sites.map((s) => s.siteId).join(",");
  const permsOf = useCallback((siteId: string) => sites.find((s) => s.siteId === siteId)?.permissions ?? [], [siteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ───────────── derived structures ───────────── */
  const cardsById = useMemo(() => {
    const m = new Map<string, { card: BoardCard; siteId: string }>();
    for (const [siteId, b] of Object.entries(boards ?? {})) for (const card of b.cards) m.set(card.id, { card, siteId });
    return m;
  }, [boards]);

  // ?cartao=<id> (from the search box): open that card once the board is loaded.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || !cardsById.size) return;
    deepLinked.current = true;
    const id = new URLSearchParams(window.location.search).get("cartao");
    if (id && cardsById.has(id)) setOpenId(id);
  }, [cardsById]);

  const realColumn = useCallback((siteId: string, columnId: string) => boards?.[siteId]?.columns.find((c) => c.id === columnId), [boards]);

  const viewColumns: ViewColumn[] = useMemo(() => {
    if (!boards) return [];
    if (!multi) return boards[sites[0]!.siteId]?.columns ?? [];
    return KINDS.map((k) => ({ id: `kind:${k}`, name: KIND_LABEL[k], kind: k, wipLimit: null }));
  }, [boards, multi]); // eslint-disable-line react-hooks/exhaustive-deps

  const viewColumnOf = useCallback((siteId: string, card: BoardCard) => (multi ? `kind:${realColumn(siteId, card.columnId)?.kind ?? "backlog"}` : card.columnId), [multi, realColumn]);

  const buildItems = useCallback(
    (bs: Record<string, BoardData>): Items => {
      const cols = multi ? KINDS.map((k) => `kind:${k}`) : (bs[sites[0]!.siteId]?.columns ?? []).map((c) => c.id);
      const out: Items = Object.fromEntries(cols.map((id) => [id, [] as string[]]));
      const all = Object.entries(bs).flatMap(([siteId, b]) => b.cards.map((card) => ({ card, siteId })));
      for (const { card, siteId } of all.sort((a, b) => a.card.position - b.card.position)) {
        const col = multi ? `kind:${bs[siteId]!.columns.find((c) => c.id === card.columnId)?.kind ?? "backlog"}` : card.columnId;
        out[col]?.push(card.id);
      }
      return out;
    },
    [multi, siteKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** The real column a card lands in when dropped on a view column (null: its site has no column of that kind). */
  const targetColumn = useCallback(
    (siteId: string, viewColId: string): BoardColumn | null => {
      const b = boards?.[siteId];
      if (!b) return null;
      if (!multi) return b.columns.find((c) => c.id === viewColId) ?? null;
      const kind = viewColId.replace("kind:", "") as ColumnKind;
      return [...b.columns].sort((x, y) => x.position - y.position).find((c) => c.kind === kind) ?? null;
    },
    [boards, multi],
  );

  /** Apply a change to one site's board: screen, latest-state ref and RAM copy, in one step. */
  const commit = useCallback(
    (siteId: string, change: (b: BoardData) => BoardData) => {
      const cur = boardsRef.current;
      if (!cur?.[siteId]) return;
      const next = { ...cur, [siteId]: change(cur[siteId]!) };
      boardsRef.current = next;
      setBoards(next);
      if (!dragging.current) setItems(buildItems(next));
    },
    [buildItems],
  );

  /** The server accepted a change: record it in the confirmed copy (and the RAM cache). */
  const confirm = useCallback(
    (siteId: string, change: (b: BoardData) => BoardData) => {
      const c = confirmedRef.current[siteId];
      if (!c) return;
      confirmedRef.current[siteId] = change(c);
      writeBoard(siteId, userId, confirmedRef.current[siteId]!);
    },
    [userId],
  );

  /**
   * Fetch from the server. Waits for changes on their way (so it never overwrites them), skips a site
   * that got a new change meanwhile, and never swaps data under a card being dragged.
   */
  const load = useCallback(async () => {
    lastRefresh.current = Date.now();
    await Promise.all(sites.map((s) => settled(s.siteId)));
    const results = await Promise.allSettled(sites.map((s) => boardApi.load(s.siteId)));
    const fresh: Record<string, BoardData> = {};
    let lost = false;
    results.forEach((r, i) => {
      const siteId = sites[i]!.siteId;
      if (r.status === "fulfilled") {
        confirmedRef.current[siteId] = r.value;
        failedSites.current.delete(siteId);
        if (pendingChanges(siteId) === 0) fresh[siteId] = r.value;
      } else if (r.reason instanceof ApiError && (r.reason.status === 403 || r.reason.status === 404)) {
        // Access removed on the server: drop the copy at once.
        forgetBoard(siteId);
        lost = true;
      }
    });
    const cur = boardsRef.current ?? {};
    // A change failed and the server is unreachable: show the last confirmed state, not a guess.
    for (const [i, r] of results.entries()) {
      const siteId = sites[i]!.siteId;
      if (r.status === "rejected" && failedSites.current.has(siteId) && confirmedRef.current[siteId]) fresh[siteId] = confirmedRef.current[siteId]!;
    }
    const next = { ...cur, ...fresh };
    if (lost) for (const [i, r] of results.entries()) if (r.status === "rejected") delete next[sites[i]!.siteId];
    if (!Object.keys(next).length) {
      boardsRef.current = null;
      setBoards(null);
      setLoadError(lost ? "Você não tem acesso a este quadro." : "Não consegui carregar o quadro. A API e o banco estão rodando?");
      return;
    }
    for (const [siteId, b] of Object.entries(fresh)) writeBoard(siteId, userId, b);
    boardsRef.current = next;
    setBoards(next);
    if (dragging.current) refreshAfterDrag.current = true;
    else setItems(buildItems(next));
    setLoadError(results.some((r) => r.status === "rejected") ? (lost ? "Seu acesso a algum quadro mudou." : "Alguns quadros não carregaram.") : null);
  }, [siteKey, buildItems, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** After a refused change: wait for the queue, then take the server's version. */
  const undo = useCallback(
    (siteId: string, message: string) => {
      setToast(message);
      failedSites.current.add(siteId);
      void load();
    },
    [load], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (boardsRef.current) setItems(buildItems(boardsRef.current)); // shown from RAM/server: lay it out now
    if (fromServer && (!lastRefresh.current || Date.now() - lastRefresh.current < 20_000)) {
      // Just fetched by the server: keep it in RAM for the next visit, no second request
      // (the time check also covers React running this twice in development).
      lastRefresh.current ||= Date.now();
      for (const [siteId, b] of Object.entries(fromServer)) writeBoard(siteId, userId, b);
    } else load();
    // Back to the tab after a while: pick up what others changed (at most every 20 s).
    const onFocus = () => document.visibilityState === "visible" && Date.now() - lastRefresh.current > 20_000 && load();
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToastState(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const myId = boards ? Object.values(boards)[0]?.me.userId : undefined;
  const filtering = !!query.trim() || mine;
  const visible = (card: BoardCard, siteId: string) => {
    if (mine && !card.assignees.includes(myId ?? "")) return false;
    const q = query.trim().toLowerCase();
    return !q || card.title.toLowerCase().includes(q) || cardKey(boards![siteId]!.board.prefix, card.number).toLowerCase().includes(q);
  };

  const columnOf = (id: string) => (items[id] ? id : Object.keys(items).find((col) => items[col]!.includes(id)));

  /** WIP check against the real column the card would land in (per site). */
  const wouldOverflow = (cardId: string, viewColId: string) => {
    const entry = cardsById.get(cardId);
    if (!entry) return { blocked: false as const };
    const target = targetColumn(entry.siteId, viewColId);
    if (!target) return { blocked: true as const, reason: `${boards![entry.siteId]!.site.name} não tem uma coluna de ${KIND_LABEL[viewColId.replace("kind:", "") as ColumnKind]}.` };
    if (target.id === entry.card.columnId || !target.wipLimit) return { blocked: false as const };
    const inThere = boards![entry.siteId]!.cards.filter((c) => c.columnId === target.id && c.id !== cardId).length;
    return inThere >= target.wipLimit
      ? { blocked: true as const, reason: `${target.name} (${boards![entry.siteId]!.site.name}) está no limite (${target.wipLimit}). Termine algo antes de puxar mais.` }
      : { blocked: false as const };
  };

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
    dragging.current = true;
    dragOrigin.current = columnOf(String(e.active.id)) ?? null;
  }

  function onDragOver(e: DragOverEvent) {
    const active = String(e.active.id);
    const over = e.over ? String(e.over.id) : null;
    if (!over) return;
    const from = columnOf(active);
    const to = columnOf(over);
    if (!from || !to || from === to) return setBlockedColumn(null);
    if (to !== dragOrigin.current && wouldOverflow(active, to).blocked) return setBlockedColumn(to);
    setBlockedColumn(null);
    // Decide on the latest state, not the render's: drag events can outpace renders (slow API/DB),
    // and moving from a stale snapshot duplicated the card and sent dnd-kit into an update loop.
    setItems((prev) => {
      const colOf = (id: string) => (prev[id] ? id : Object.keys(prev).find((col) => prev[col]!.includes(id)));
      const f = colOf(active);
      const t = colOf(over);
      if (!f || !t || f === t) return prev;
      const fromItems = prev[f]!.filter((id) => id !== active);
      const toItems = prev[t]!.filter((id) => id !== active);
      const overIndex = toItems.indexOf(over);
      toItems.splice(overIndex >= 0 ? overIndex : toItems.length, 0, active);
      return { ...prev, [f]: fromItems, [t]: toItems };
    });
  }

  /** Drag finished or cancelled: a refresh that arrived during the drag is laid out now. */
  function endDrag() {
    dragging.current = false;
    if (refreshAfterDrag.current && boardsRef.current) {
      refreshAfterDrag.current = false;
      setItems(buildItems(boardsRef.current));
      return true;
    }
    return false;
  }

  function onDragEnd(e: DragEndEvent) {
    const active = String(e.active.id);
    const over = e.over ? String(e.over.id) : null;
    setActiveId(null);
    const boards = boardsRef.current;
    const blocked = blockedColumn;
    setBlockedColumn(null);
    if (endDrag()) return; // data changed under the drag: show the server's state, don't guess
    if (!boards) return;
    if (!over) return setItems(buildItems(boards));
    if (blocked) {
      const check = wouldOverflow(active, blocked);
      setToast(check.blocked ? check.reason : "Não dá para soltar aqui.");
      return setItems(buildItems(boards));
    }
    const viewCol = columnOf(active)!;
    let list = items[viewCol]!;
    if (columnOf(over) === viewCol && over !== active && list.includes(over)) {
      list = arrayMove(list, list.indexOf(active), list.indexOf(over));
      setItems((prev) => ({ ...prev, [viewCol]: list }));
    }
    const entry = cardsById.get(active);
    if (!entry) return setItems(buildItems(boards));
    const { siteId } = entry;
    const card = boards[siteId]!.cards.find((c) => c.id === active)!;
    const target = targetColumn(siteId, viewCol);
    if (!target) return setItems(buildItems(boards));
    // Neighbours must live in the same real column (in "all sites" other sites' cards sit in between).
    const sameCol = (id: string) => id !== active && !!boards[siteId]!.cards.find((c) => c.id === id && c.columnId === target.id);
    const idx = list.indexOf(active);
    const before = [...list.slice(0, idx)].reverse().find(sameCol) ?? null;
    const after = list.slice(idx + 1).find(sameCol) ?? null;
    if (card.columnId === target.id && list.join() === buildItems(boards)[viewCol]!.join()) return;
    move(siteId, card, target.id, before, after);
  }

  const reason = (err: unknown, fallback: string) => (err instanceof ApiError && err.message !== err.code ? `${err.message} Voltei para como está no servidor.` : fallback);

  /** Optimistic: on screen now, sent to the server in order; the server's answer wins. */
  function move(siteId: string, card: BoardCard, columnId: string, before: string | null, after: string | null) {
    const from = realColumn(siteId, card.columnId);
    const to = realColumn(siteId, columnId);
    commit(siteId, (b) => applyMove(b, card.id, columnId, before, after));
    if (card.incident && to?.kind === "done" && from?.kind !== "done") setToast(`Incidente "${card.incident.title}" marcado como resolvido.`, "ok");
    enqueue(siteId, () => boardApi.moveCard(siteId, card.id, columnId, before, after))
      .then((r) => {
        const settle = (b: BoardData) => applyServerPositions(applyMove(b, card.id, columnId, before, after), card.id, r.position, r.renumbered);
        confirm(siteId, settle);
        commit(siteId, (b) => applyServerPositions(b, card.id, r.position, r.renumbered));
      })
      .catch((err) => undo(siteId, reason(err, "Não foi possível mover o cartão. Voltei para como está no servidor.")));
  }

  async function addCard(viewColId: string, title: string, siteId: string) {
    const target = targetColumn(siteId, viewColId);
    if (!target) return setToast(`${boardsRef.current![siteId]!.site.name} não tem essa coluna.`);
    try {
      // Needs the server's id and number, so it waits; queued so it lands after earlier moves.
      const card = await enqueue(siteId, () => boardApi.createCard(siteId, target.id, title));
      confirm(siteId, (b) => withCard(b, card));
      commit(siteId, (b) => withCard(b, card));
    } catch (err) {
      setToast(err instanceof ApiError && err.message !== err.code ? err.message : "Não foi possível criar o cartão.");
    }
  }

  function patchCard(siteId: string, cardId: string, patch: CardPatch) {
    commit(siteId, (b) => applyPatch(b, cardId, patch));
    enqueue(siteId, () => boardApi.updateCard(siteId, cardId, patch))
      .then(() => confirm(siteId, (b) => applyPatch(b, cardId, patch)))
      .catch((err) => undo(siteId, reason(err, "Não foi possível salvar a alteração. Voltei para como está no servidor.")));
  }

  function archiveCard(siteId: string, cardId: string) {
    setOpenId(null);
    commit(siteId, (b) => removeCard(b, cardId));
    enqueue(siteId, () => boardApi.archiveCard(siteId, cardId))
      .then(() => confirm(siteId, (b) => removeCard(b, cardId)))
      .catch((err) => undo(siteId, reason(err, "Não foi possível arquivar. Voltei para como está no servidor.")));
  }

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const first = el.querySelector("section");
    const w = first ? first.getBoundingClientRect().width + 12 : el.clientWidth;
    setMobileCol(Math.min(viewColumns.length - 1, Math.round(el.scrollLeft / w)));
  }

  if (!boards) return loadError ? <div className="glass p-8 text-center text-[13px] text-ink-soft">{loadError}</div> : <BoardSkeleton />;

  const single = multi ? null : boards[sites[0]!.siteId]!;
  const open = openId ? cardsById.get(openId) : undefined;
  const active = activeId ? cardsById.get(activeId) : undefined;
  const faceFor = (siteId: string) => {
    const b = boards[siteId]!;
    return { prefix: b.board.prefix, labels: b.labels, people: b.people, siteName: b.site.name };
  };
  const anyMove = sites.some((s) => s.permissions.includes("board.move"));

  return (
    <>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="well flex h-9 min-w-0 basis-full items-center gap-2 rounded-full px-3.5 focus-within:border-ember/50 sm:max-w-xs sm:flex-1 sm:basis-auto">
          <Search className="size-3.5 shrink-0 text-ink-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={single ? `Buscar cartão ou ${single.board.prefix}-12` : "Buscar cartão em todos os sites"}
            className="w-full min-w-0 bg-transparent text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
          />
          {query ? (
            <button type="button" aria-label="Limpar busca" onClick={() => setQuery("")} className="text-ink-faint hover:text-ink">
              <X className="size-3.5" />
            </button>
          ) : null}
        </label>
        <button type="button" aria-pressed={mine} onClick={() => setMine((m) => !m)} className={`btn h-9 border text-xs ${mine ? "border-ember/60 bg-ember/10 text-ink" : "btn-ghost"}`}>
          <UserRound className="size-3.5" /> Só os meus
        </button>
        {single ? (
          <button type="button" className="btn btn-ghost h-9 text-xs" onClick={() => setArchivedOpen(true)}>
            <Archive className="size-3.5" /> Arquivados
          </button>
        ) : null}
        {single && sites[0]!.permissions.includes("board.manage") ? (
          <button type="button" className="btn btn-ghost h-9 text-xs" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="size-3.5" /> Configurar
          </button>
        ) : null}
        {multi ? <span className="font-mono text-[10px] text-ink-faint">colunas agrupadas por tipo · {sites.length} sites</span> : null}
        {filtering && anyMove ? <span className="font-mono text-[10px] text-ink-faint">arrastar pausado enquanto filtra</span> : null}
        {loadError ? <span className="text-[11px] text-warn">{loadError}</span> : null}
      </div>

      {/* Mobile column tabs */}
      <nav aria-label="Colunas" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 sm:hidden">
        {viewColumns.map((c, i) => (
          <button
            key={c.id}
            type="button"
            aria-current={i === mobileCol ? "true" : undefined}
            onClick={() => document.getElementById(`col-${c.id}`)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" })}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium ${i === mobileCol ? "border-ember/60 bg-ember/10 text-ink" : "border-line text-ink-soft"}`}
          >
            {c.name}
            <span className="font-mono text-[10px] text-ink-faint">{items[c.id]?.length ?? 0}</span>
          </button>
        ))}
      </nav>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        autoScroll={{ threshold: { x: 0.06, y: 0.12 }, acceleration: 4 }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => (setActiveId(null), setBlockedColumn(null), endDrag() || setItems(buildItems(boardsRef.current ?? boards)))}
      >
        <div ref={scroller} onScroll={onScroll} className="stack-grid -mx-4 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto px-4 pb-3 sm:mx-0 sm:snap-none sm:px-0">
          {viewColumns.map((col) => {
            const ids = items[col.id] ?? [];
            const addSites = filtering ? [] : sites.filter((s) => s.permissions.includes("board.edit") && targetColumn(s.siteId, col.id)).map((s) => ({ siteId: s.siteId, name: s.name }));
            return (
              <Column
                key={col.id}
                column={col}
                count={ids.length}
                full={!multi && !!col.wipLimit && ids.length >= col.wipLimit}
                blocked={blockedColumn === col.id}
                addSites={addSites}
                onAdd={(title, siteId) => addCard(col.id, title, siteId)}
              >
                <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                  {ids.map((id) => {
                    const entry = cardsById.get(id);
                    if (!entry || !visible(entry.card, entry.siteId)) return null;
                    return <SortableCard key={id} card={entry.card} {...faceFor(entry.siteId)} disabled={!permsOf(entry.siteId).includes("board.move") || filtering} onOpen={() => setOpenId(id)} />;
                  })}
                </SortableContext>
              </Column>
            );
          })}
        </div>
        <DragOverlay dropAnimation={{ duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }}>{active ? <CardFace card={active.card} {...faceFor(active.siteId)} lifted /> : null}</DragOverlay>
      </DndContext>

      {open ? (
        <CardSheet
          card={open.card}
          siteId={open.siteId}
          meId={boards[open.siteId]!.me.userId}
          {...faceFor(open.siteId)}
          columns={boards[open.siteId]!.columns}
          permissions={permsOf(open.siteId)}
          github={boards[open.siteId]!.github}
          onClose={() => setOpenId(null)}
          onPatch={(patch) => patchCard(open.siteId, open.card.id, patch)}
          onMove={(columnId) => {
            const target = realColumn(open.siteId, columnId)!;
            const inThere = boards[open.siteId]!.cards.filter((c) => c.columnId === columnId && c.id !== open.card.id);
            if (target.wipLimit && inThere.length >= target.wipLimit) return setToast(`${target.name} está no limite (${target.wipLimit}).`);
            const last = [...inThere].sort((a, b) => a.position - b.position).at(-1)?.id ?? null;
            move(open.siteId, open.card, columnId, last, null);
          }}
          onArchive={() => archiveCard(open.siteId, open.card.id)}
        />
      ) : null}

      {single ? (
        <ArchivedSheet open={archivedOpen} onClose={() => setArchivedOpen(false)} siteId={sites[0]!.siteId} onRestored={() => void load()} />
      ) : null}
      {single ? (
        <BoardSettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          columns={single.columns}
          autoCards={single.board.claudeAutoCards}
          prefix={single.board.prefix}
          siteName={single.site.name}
          onSave={async (columns, auto, prefix) => {
            try {
              await enqueue(sites[0]!.siteId, () => boardApi.saveSettings(sites[0]!.siteId, columns, auto, prefix));
              await load();
              return null;
            } catch (err) {
              return err instanceof ApiError && err.message !== err.code ? err.message : "Não foi possível salvar.";
            }
          }}
        />
      ) : null}

      {toast ? (
        <div
          role="status"
          className={`fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-md items-start gap-2 rounded-[12px] border bg-surface px-4 py-3 text-[13px] text-ink shadow-[0_20px_40px_-12px_black] lg:bottom-6 ${toast.tone === "ok" ? "border-ok/40" : "border-ember/40"}`}
        >
          {toast.tone === "ok" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-ember" />}
          {toast.text}
        </div>
      ) : null}
    </>
  );
}
