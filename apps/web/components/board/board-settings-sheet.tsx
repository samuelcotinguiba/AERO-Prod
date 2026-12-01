"use client";

import { ArrowDown, ArrowUp, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { AutoCardSetting, ColumnKind } from "@aero/board";
import { FormError } from "@/components/auth/fields";
import { Sheet } from "@/components/sites/sheet";
import type { BoardColumn } from "@/lib/board-client";

export const KIND_LABEL: Record<ColumnKind, string> = {
  backlog: "Ideias",
  todo: "A fazer",
  doing: "Em andamento",
  review: "Revisão",
  done: "Concluído",
};

type Draft = Omit<BoardColumn, "position">;

export function BoardSettingsSheet({
  open,
  onClose,
  columns,
  autoCards,
  prefix,
  siteName,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  columns: BoardColumn[];
  autoCards: AutoCardSetting;
  /** Card code (LOJA → LOJA-12). */
  prefix: string;
  siteName: string;
  onSave: (columns: Draft[], autoCards: AutoCardSetting, prefix: string) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<Draft[]>([]);
  const [auto, setAuto] = useState<AutoCardSetting>(autoCards);
  const [code, setCode] = useState(prefix);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setDraft(columns.map(({ position: _p, ...c }) => c));
      setAuto(autoCards);
      setCode(prefix);
      setError(null);
    }
  }, [open, columns, autoCards, prefix]);
  const cleanCode = code
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const codeOk = /^[A-Z][A-Z0-9]{1,5}$/.test(cleanCode);

  const set = (i: number, patch: Partial<Draft>) => setDraft((d) => d.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const move = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      const next = d.slice();
      const [c] = next.splice(i, 1);
      next.splice(i + dir, 0, c!);
      return next;
    });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow="Quadro"
      title="Configurar quadro"
      footer={
        <button
          type="button"
          disabled={busy}
          className="btn btn-ember h-11 w-full"
          onClick={async () => {
            if (!draft.some((c) => c.kind === "done")) return setError("Mantenha pelo menos uma coluna do tipo Concluído.");
            if (draft.some((c) => !c.name.trim())) return setError("Toda coluna precisa de nome.");
            if (!codeOk) return setError("O código precisa de 2 a 6 letras ou números, começando por letra (ex.: TARC).");
            setBusy(true);
            const err = await onSave(draft, auto, cleanCode);
            setBusy(false);
            if (err) setError(err);
            else onClose();
          }}
        >
          Salvar quadro
        </button>
      }
    >
      <div className="flex flex-col gap-6">
        <FormError message={error} />
        <section className="flex flex-col gap-2">
          <h3 className="eyebrow">Código dos cartões</h3>
          <p className="text-[12px] text-ink-faint">
            Aparece no cartão aberto, na branch e nos commits: diz de qual loja é o cartão. Use algo curto e só desta loja.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <input
              aria-label="Código dos cartões"
              value={code}
              maxLength={6}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              className={`well h-10 w-28 px-3 font-mono text-[14px] font-semibold tracking-wide text-ink focus:outline-none ${codeOk ? "" : "border-ember/60"}`}
            />
            <span className="font-mono text-[12px] text-ink-soft">
              {codeOk ? (
                <>
                  {siteName} → <span className="text-ink">{cleanCode}-12</span> · branch <span className="text-ink">{cleanCode.toLowerCase()}-12-…</span>
                </>
              ) : (
                "2 a 6 letras ou números, começando por letra"
              )}
            </span>
          </div>
          {codeOk && cleanCode !== prefix ? (
            <p className="text-[11px] text-warn">
              Todos os cartões passam a {cleanCode}-N. Branches e PRs antigos com “{prefix.toLowerCase()}-N” continuam ligados.
            </p>
          ) : null}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="eyebrow">Colunas</h3>
          <p className="text-[12px] text-ink-faint">
            O <span className="text-ink-soft">tipo</span> controla as automações: cartões em <span className="text-ink-soft">Concluído</span> resolvem o incidente ligado. O limite (WIP) impede acumular trabalho.
          </p>
          <ul className="flex flex-col gap-2">
            {draft.map((c, i) => (
              <li key={c.id} className="well flex flex-col gap-2 p-2.5">
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Nome da coluna"
                    value={c.name}
                    onChange={(e) => set(i, { name: e.target.value })}
                    className="h-8 min-w-0 flex-1 rounded-[8px] bg-transparent px-2 text-[13px] font-medium text-ink focus:bg-raised focus:outline-none"
                  />
                  <button type="button" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)} className="btn btn-ghost size-8 px-0 disabled:opacity-30">
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button type="button" aria-label="Descer" disabled={i === draft.length - 1} onClick={() => move(i, 1)} className="btn btn-ghost size-8 px-0 disabled:opacity-30">
                    <ArrowDown className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remover ${c.name}`}
                    disabled={draft.length <= 2}
                    onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}
                    className="btn btn-ghost size-8 px-0 disabled:opacity-30"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-3 px-2 text-[12px] text-ink-soft">
                  <label className="flex items-center gap-1.5">
                    tipo
                    <select value={c.kind} onChange={(e) => set(i, { kind: e.target.value as ColumnKind })} className="rounded-[6px] border border-line bg-bg px-1.5 py-1 text-[12px] text-ink [color-scheme:dark]">
                      {Object.entries(KIND_LABEL).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5">
                    limite
                    <input
                      type="number"
                      min={1}
                      max={50}
                      placeholder="∞"
                      value={c.wipLimit ?? ""}
                      onChange={(e) => set(i, { wipLimit: e.target.value ? Math.max(1, Number(e.target.value)) : null })}
                      className="w-14 rounded-[6px] border border-line bg-bg px-1.5 py-1 text-[12px] text-ink [color-scheme:dark]"
                    />
                  </label>
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={draft.length >= 12}
            className="btn btn-ghost w-fit text-xs"
            onClick={() => setDraft((d) => [...d.slice(0, -1), { id: `new-${Date.now()}`, name: "Nova coluna", kind: "todo", wipLimit: null }, ...d.slice(-1)])}
          >
            <Plus className="size-3.5" /> Adicionar coluna
          </button>
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="eyebrow flex items-center gap-1.5">
            <Sparkles className="size-3 text-ember" /> Claude cria cartões de incidentes
          </h3>
          <div className="segmented w-fit flex-wrap" role="group" aria-label="Cartões automáticos do Claude">
            {(
              [
                ["off", "Desligado"],
                ["critical", "Só críticos"],
                ["warning", "Atenção e críticos"],
              ] as const
            ).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={auto === v} onClick={() => setAuto(v)}>
                {l}
              </button>
            ))}
          </div>
          <p className="text-[12px] text-ink-faint">Nunca duplica um cartão para o mesmo incidente e para quando o orçamento mensal de IA acaba.</p>
        </section>
      </div>
    </Sheet>
  );
}
