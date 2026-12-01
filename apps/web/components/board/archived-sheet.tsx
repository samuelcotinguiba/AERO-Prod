"use client";

import { ArchiveRestore, Archive, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { FormError } from "@/components/auth/fields";
import { Sheet } from "@/components/sites/sheet";
import { boardApi, type ArchivedCards } from "@/lib/board-client";

const tz = "America/Sao_Paulo";
const date = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: tz });
const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

/** Archived cards of one board: restore them, or let them go (deleted for good after 30 days). */
export function ArchivedSheet({ open, onClose, siteId, onRestored }: { open: boolean; onClose: () => void; siteId: string; onRestored: () => void }) {
  const [data, setData] = useState<ArchivedCards | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setData(null);
    setError(null);
    boardApi
      .archived(siteId)
      .then(setData)
      .catch(() => setError("Não consegui carregar os arquivados."));
  }, [open, siteId]);

  async function restore(id: string) {
    setBusy(id);
    setError(null);
    try {
      await boardApi.restoreCard(siteId, id);
      setData((d) => (d ? { ...d, cards: d.cards.filter((c) => c.id !== id) } : d));
      onRestored();
    } catch {
      setError("Não foi possível restaurar. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} eyebrow="Quadro" title="Cartões arquivados">
      <div className="flex flex-col gap-3">
        <p className="text-[12px] leading-relaxed text-ink-soft">
          Arquivar tira o cartão do quadro e da sua agenda. Ele fica aqui por <b className="text-ink">{data?.days ?? 30} dias</b> e depois é apagado de vez, junto com os comentários.
        </p>
        <FormError message={error} />
        {!data ? (
          error ? null : <div className="h-32 animate-pulse rounded-[10px] bg-raised/40" />
        ) : data.cards.length ? (
          <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line">
            {data.cards.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{c.title}</span>
                  <span className="block font-mono text-[10px] text-ink-faint">
                    {c.key} · {c.column} · arquivado {date(c.archivedAt)}
                    {c.dueAt ? ` · prazo ${date(c.dueAt)}` : ""} · apaga em {daysLeft(c.deleteAt)} {daysLeft(c.deleteAt) === 1 ? "dia" : "dias"}
                  </span>
                </span>
                {data.canRestore ? (
                  <button type="button" className="btn btn-ghost h-8 shrink-0 px-3 text-[11px]" disabled={!!busy} onClick={() => restore(c.id)}>
                    {busy === c.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <ArchiveRestore className="size-3.5" />} Restaurar
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-[13px] text-ink-soft">
            <Archive className="size-4" /> Nenhum cartão arquivado.
          </p>
        )}
      </div>
    </Sheet>
  );
}
