"use client";

import { Activity, Boxes, Command, Globe, LoaderCircle, Search, SquareKanban } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, type SearchResult } from "@/lib/api";

const ICON = { card: SquareKanban, incident: Activity, resource: Boxes, site: Globe } as const;
const GROUP = { card: "Cartões", incident: "Incidentes", resource: "Recursos", site: "Sites" } as const;

/**
 * The top search: cards (by title or code, e.g. TARC-12), incidents, resources and sites the person
 * can see (cut by the API). ⌘K / Ctrl+K focuses it; arrows + Enter open a result; Esc closes.
 */
export function SearchBox() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setResults(null);
      return;
    }
    let alive = true;
    setBusy(true);
    const t = setTimeout(() => {
      api<{ results: SearchResult[] }>(`/api/me/search?q=${encodeURIComponent(text)}`)
        .then((r) => {
          if (!alive) return;
          setResults(r.results);
          setSel(0);
        })
        .catch(() => alive && setResults([]))
        .finally(() => alive && setBusy(false));
    }, 180);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const go = (r: SearchResult) => {
    setOpen(false);
    setQ("");
    router.push(r.href);
  };

  const showList = open && q.trim().length >= 2;

  return (
    <div className="relative order-last min-w-0 basis-full sm:order-none sm:w-72 sm:flex-none sm:basis-auto">
      <label className="well flex h-9 items-center gap-2 rounded-full px-3.5 transition-colors focus-within:border-ember/50">
        {busy ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-ink-faint" /> : <Search className="size-3.5 shrink-0 text-ink-faint" />}
        <input
          ref={input}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!results?.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => (s + 1) % results.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => (s - 1 + results.length) % results.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              go(results[sel]!);
            } else if (e.key === "Escape") {
              setOpen(false);
              input.current?.blur();
            }
          }}
          role="combobox"
          aria-expanded={showList}
          aria-controls="search-results"
          aria-autocomplete="list"
          className="w-full min-w-0 bg-transparent text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
          placeholder="Buscar cartão, incidente, recurso…"
        />
        <kbd className="hidden items-center gap-0.5 rounded border border-line px-1 font-mono text-[10px] text-ink-faint sm:inline-flex">
          <Command className="size-2.5" />K
        </kbd>
      </label>

      {showList ? (
        <div id="search-results" role="listbox" className="absolute left-0 right-0 top-11 z-50 max-h-[60vh] overflow-auto rounded-[14px] border border-line bg-surface p-1.5 shadow-[0_24px_48px_-12px_black,inset_0_1px_0_rgb(184_243_224/0.06)] sm:left-auto sm:w-96">
          {results === null ? (
            <p className="px-3 py-3 text-[12px] text-ink-faint">Buscando…</p>
          ) : results.length ? (
            results.map((r, i) => {
              const Icon = ICON[r.type];
              const header = i === 0 || results[i - 1]!.type !== r.type;
              return (
                <div key={`${r.type}-${r.href}`}>
                  {header ? <p className="eyebrow px-2.5 pb-1 pt-2">{GROUP[r.type]}</p> : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === sel}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setSel(i)}
                    onClick={() => go(r)}
                    className={`flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left ${i === sel ? "bg-raised" : ""}`}
                  >
                    <Icon className={`size-4 shrink-0 ${r.type === "incident" ? "text-ember" : "text-ink-soft"}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-ink">{r.title}</span>
                      <span className="block truncate font-mono text-[10px] text-ink-faint">{r.subtitle}</span>
                    </span>
                  </button>
                </div>
              );
            })
          ) : (
            <p className="px-3 py-3 text-[12px] text-ink-soft">Nada encontrado para “{q.trim()}”.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
