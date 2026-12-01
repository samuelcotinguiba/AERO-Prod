// Optimistic board changes, as pure functions: the screen updates at once, the server confirms later.
import { positionBetween } from "@aero/board";
import type { BoardCard, BoardData } from "./board-client";

/** Where a card lands between two neighbours (ids in the target column), computed locally. */
export function localPosition(board: BoardData, columnId: string, beforeId: string | null, afterId: string | null, movingId: string): number {
  const pos = (id: string | null) => (id ? (board.cards.find((c) => c.id === id && c.columnId === columnId && c.id !== movingId)?.position ?? null) : null);
  const b = pos(beforeId);
  const a = pos(afterId);
  // Gap exhausted locally: any value between works on screen; the server renumbers and tells us.
  return positionBetween(b, a) ?? (b !== null && a !== null ? (b + a) / 2 : (b ?? a ?? 0) + (b !== null ? 1 : -1));
}

/** Move a card (and mirror the incident effect the server applies: done resolves, leaving done reopens). */
export function applyMove(board: BoardData, cardId: string, columnId: string, beforeId: string | null, afterId: string | null): BoardData {
  const card = board.cards.find((c) => c.id === cardId);
  const from = board.columns.find((c) => c.id === card?.columnId);
  const to = board.columns.find((c) => c.id === columnId);
  if (!card || !from || !to) return board;
  const position = localPosition(board, columnId, beforeId, afterId, cardId);
  const incident: BoardCard["incident"] =
    card.incident && from.kind !== to.kind ? { ...card.incident, status: to.kind === "done" ? "resolved" : from.kind === "done" ? "open" : card.incident.status } : card.incident;
  return { ...board, cards: board.cards.map((c) => (c.id === cardId ? { ...c, columnId, position, incident } : c)) };
}

/** The server's answer wins: its position for the card, and any cards it renumbered. */
export function applyServerPositions(board: BoardData, cardId: string, position: number, renumbered: { id: string; position: number }[] = []): BoardData {
  const pos = new Map(renumbered.map((r) => [r.id, r.position]));
  pos.set(cardId, position);
  return { ...board, cards: board.cards.map((c) => (pos.has(c.id) ? { ...c, position: pos.get(c.id)! } : c)) };
}

export const applyPatch = (board: BoardData, cardId: string, patch: Partial<BoardCard>): BoardData => ({ ...board, cards: board.cards.map((c) => (c.id === cardId ? { ...c, ...patch } : c)) });

export const removeCard = (board: BoardData, cardId: string): BoardData => ({ ...board, cards: board.cards.filter((c) => c.id !== cardId) });

export const addCard = (board: BoardData, card: BoardCard): BoardData => ({ ...board, cards: [...board.cards.filter((c) => c.id !== card.id), card] });
