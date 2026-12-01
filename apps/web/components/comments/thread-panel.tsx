"use client";

import { LoaderCircle, Pencil, Send, Sparkles, Trash2 } from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  COMMENT_MAX_LENGTH,
  collapseActivity,
  describeActivity,
  type CommentTarget,
} from "@aero/board";
import { Avatar } from "@/components/board/card-tile";
import { relativeTime } from "@/lib/api";
import {
  commentsApi,
  type Activity,
  type Mentionable,
  type Thread,
  type ThreadComment,
} from "@/lib/comments-client";

const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Comment text with @mentions highlighted: yours in Ember (needs you), others in Mint. */
function Body({
  text,
  people,
  meId,
}: {
  text: string;
  people: Mentionable[];
  meId: string;
}) {
  const handles = useMemo(
    () => new Map(people.map((p) => [p.handle, p.userId])),
    [people],
  );
  const parts = text.split(/(@[a-z0-9._-]{2,40})/gi);
  return (
    <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">
      {parts.map((part, i) => {
        const who = part.startsWith("@")
          ? handles.get(fold(part.slice(1)))
          : undefined;
        if (!who) return <Fragment key={i}>{part}</Fragment>;
        return (
          <span
            key={i}
            className={`rounded-[4px] px-0.5 font-medium ${who === meId ? "bg-ember/15 text-ember" : "text-primary"}`}
          >
            {part}
          </span>
        );
      })}
    </p>
  );
}

/** Textarea with @ autocomplete (mouse, touch and keyboard). */
function Composer({
  people,
  initial = "",
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  people: Mentionable[];
  initial?: string;
  busy: boolean;
  submitLabel: string;
  onSubmit: (text: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(initial);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);

  const options = useMemo(() => {
    if (query === null) return [];
    const q = fold(query);
    return people
      .filter(
        (p) =>
          p.handle.startsWith(q) ||
          fold(p.name)
            .split(/\s+/)
            .some((w) => w.startsWith(q)),
      )
      .slice(0, 5);
  }, [people, query]);

  const track = (value: string, caret: number) => {
    const m = /(?:^|\s)@([a-z0-9._-]*)$/i.exec(value.slice(0, caret));
    setQuery(m ? m[1]! : null);
    setActive(0);
  };

  const pick = (p: Mentionable) => {
    const el = ref.current!;
    const caret = el.selectionStart;
    const before = text
      .slice(0, caret)
      .replace(/@([a-z0-9._-]*)$/i, `@${p.handle} `);
    const next = before + text.slice(caret);
    setText(next);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };

  const submit = async () => {
    if (!text.trim() || busy) return;
    if (await onSubmit(text.trim())) setText("");
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <div className="well p-0 transition-colors focus-within:border-ember">
          <textarea
            ref={ref}
            aria-label="Escrever comentário"
            value={text}
            maxLength={COMMENT_MAX_LENGTH}
            rows={3}
            placeholder="Escreva um comentário. Use @ para mencionar alguém."
            onChange={(e) => {
              setText(e.target.value);
              track(e.target.value, e.target.selectionStart);
            }}
            onClick={(e) => track(text, e.currentTarget.selectionStart)}
            onBlur={() => setTimeout(() => setQuery(null), 120)}
            onKeyDown={(e) => {
              if (options.length) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive(
                    (a) =>
                      (a + (e.key === "ArrowDown" ? 1 : options.length - 1)) %
                      options.length,
                  );
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  pick(options[active]!);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setQuery(null);
                  return;
                }
              }
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
            className="block min-h-20 w-full resize-y bg-transparent p-3 text-[13px] leading-relaxed text-ink placeholder:text-ink-faint focus:outline-none"
          />
        </div>

        {options.length ? (
          <ul
            role="listbox"
            aria-label="Mencionar"
            className="dropdown-enter absolute inset-x-0 top-full z-50 mt-1 flex origin-top flex-col overflow-hidden rounded-[12px] border border-line bg-surface p-1 shadow-[0_24px_48px_-16px_black]"
          >
            {options.map((p, i) => (
              <li key={p.userId}>
                <button
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(p)}
                  className={`flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] ${i === active ? "bg-raised text-ink" : "text-ink-soft"}`}
                >
                  <Avatar name={p.name} size={20} />
                  <span className="flex-1 truncate">{p.name}</span>
                  <span className="font-mono text-[11px] text-ink-faint">
                    @{p.handle}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto hidden font-mono text-[10px] text-ink-faint sm:inline">
          ⌘/Ctrl + Enter envia
        </span>
        {onCancel ? (
          <button
            type="button"
            className="btn btn-ghost h-8 px-3 text-xs"
            onClick={onCancel}
          >
            Cancelar
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-ember h-8 px-3 text-xs"
          disabled={!text.trim() || busy}
          onClick={submit}
        >
          {busy ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <Send className="size-3.5" />
          )}{" "}
          {submitLabel}
        </button>
      </div>
    </div>
  );
}

function CommentItem({
  c,
  people,
  meId,
  onEdit,
  onDelete,
}: {
  c: ThreadComment;
  people: Mentionable[];
  meId: string;
  onEdit: (body: string) => Promise<boolean>;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const claude = c.authorKind === "claude";
  return (
    <li className="group flex gap-2.5">
      {claude ? (
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ember/15 text-ember">
          <Sparkles className="size-3.5" />
        </span>
      ) : (
        <Avatar name={c.authorName} size={24} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span
            className={`text-[12px] font-semibold ${claude ? "text-ember" : "text-ink"}`}
          >
            {c.authorName}
          </span>
          <time
            className="font-mono text-[10px] text-ink-faint"
            dateTime={c.createdAt}
            title={new Date(c.createdAt).toLocaleString("pt-BR")}
          >
            {relativeTime(c.createdAt)}
            {c.editedAt ? " · editado" : ""}
          </time>
          {!editing && (c.canEdit || c.canDelete) ? (
            <span className="ml-auto flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
              {c.canEdit ? (
                <button
                  type="button"
                  aria-label="Editar comentário"
                  className="rounded-[6px] p-1 text-ink-faint hover:text-ink"
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="size-3.5" />
                </button>
              ) : null}
              {c.canDelete ? (
                <button
                  type="button"
                  aria-label="Apagar comentário"
                  className="rounded-[6px] p-1 text-ink-faint hover:text-ember"
                  onClick={onDelete}
                >
                  <Trash2 className="size-3.5" />
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
        {editing ? (
          <Composer
            people={people}
            initial={c.body}
            busy={busy}
            submitLabel="Salvar"
            onCancel={() => setEditing(false)}
            onSubmit={async (body) => {
              setBusy(true);
              const ok = await onEdit(body);
              setBusy(false);
              if (ok) setEditing(false);
              return ok;
            }}
          />
        ) : (
          <Body text={c.body} people={people} meId={meId} />
        )}
      </div>
    </li>
  );
}

export function ThreadPanel({
  siteId,
  targetType,
  targetId,
  meId,
  canSeeHistory,
}: {
  siteId: string;
  targetType: CommentTarget;
  targetId: string;
  meId: string;
  canSeeHistory: boolean;
}) {
  const [tab, setTab] = useState<"comments" | "history">("comments");
  const [thread, setThread] = useState<Thread | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setThread(await commentsApi.thread(siteId, targetType, targetId));
    } catch {
      setError("Não foi possível carregar os comentários.");
    }
  }, [siteId, targetType, targetId]);

  useEffect(() => {
    setThread(null);
    setActivity(null);
    setTab("comments");
    setError(null);
    load();
  }, [load]);

  useEffect(() => {
    if (tab !== "history" || activity) return;
    commentsApi
      .activity(siteId, targetType, targetId)
      .then((rows) => setActivity(collapseActivity(rows)))
      .catch(() => setActivity([]));
  }, [tab, activity, siteId, targetType, targetId]);

  const fail = (msg: string) => {
    setError(msg);
    return false;
  };

  return (
    <section className="flex flex-col gap-3" aria-label="Conversa e histórico">
      <div className="segmented w-full [&>button]:flex-1" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "comments"}
          aria-pressed={tab === "comments"}
          onClick={() => setTab("comments")}
        >
          Comentários
          {thread?.comments.length ? ` · ${thread.comments.length}` : ""}
        </button>
        {canSeeHistory ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "history"}
            aria-pressed={tab === "history"}
            onClick={() => setTab("history")}
          >
            Histórico
          </button>
        ) : null}
      </div>

      {error ? <p className="text-[12px] text-ember">{error}</p> : null}

      {tab === "comments" ? (
        !thread ? (
          <p className="flex items-center gap-2 text-[12px] text-ink-faint">
            <LoaderCircle className="size-3.5 animate-spin" /> Carregando…
          </p>
        ) : (
          <>
            {thread.comments.length ? (
              <ul className="flex flex-col gap-4">
                {thread.comments.map((c) => (
                  <CommentItem
                    key={c.id}
                    c={c}
                    people={thread.mentionable}
                    meId={meId}
                    onEdit={async (body) => {
                      try {
                        const saved = await commentsApi.edit(
                          siteId,
                          c.id,
                          body,
                        );
                        setThread(
                          (t) =>
                            t && {
                              ...t,
                              comments: t.comments.map((x) =>
                                x.id === c.id ? saved : x,
                              ),
                            },
                        );
                        setActivity(null);
                        return true;
                      } catch {
                        return fail(
                          "Não deu para salvar a edição. Só quem escreveu pode editar, até 24 h depois.",
                        );
                      }
                    }}
                    onDelete={async () => {
                      if (!confirm("Apagar este comentário?")) return;
                      try {
                        await commentsApi.remove(siteId, c.id);
                        setThread(
                          (t) =>
                            t && {
                              ...t,
                              comments: t.comments.filter((x) => x.id !== c.id),
                            },
                        );
                        setActivity(null);
                      } catch {
                        fail("Não foi possível apagar o comentário.");
                      }
                    }}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-[12px] text-ink-faint">
                Nenhum comentário ainda.
              </p>
            )}
            {thread.canWrite ? (
              <Composer
                people={thread.mentionable}
                busy={busy}
                submitLabel="Comentar"
                onSubmit={async (body) => {
                  setBusy(true);
                  setError(null);
                  try {
                    const c = await commentsApi.add(
                      siteId,
                      targetType,
                      targetId,
                      body,
                    );
                    setThread(
                      (t) => t && { ...t, comments: [...t.comments, c] },
                    );
                    setActivity(null);
                    return true;
                  } catch {
                    return fail("Não foi possível enviar o comentário.");
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            ) : (
              <p className="text-[11px] text-ink-faint">
                Você pode ler, mas não comentar aqui.
              </p>
            )}
          </>
        )
      ) : !activity ? (
        <p className="flex items-center gap-2 text-[12px] text-ink-faint">
          <LoaderCircle className="size-3.5 animate-spin" /> Carregando…
        </p>
      ) : activity.length ? (
        <ol className="relative flex flex-col gap-3 border-l border-line pl-4">
          {activity.map((a) => (
            <li key={a.id} className="relative text-[12px] leading-snug">
              <span
                aria-hidden
                className="absolute -left-[21px] top-1.5 size-2 rounded-full border border-line bg-raised"
              />
              <span className="font-medium text-ink">{a.actorName}</span>{" "}
              <span className="text-ink-soft">{describeActivity(a)}</span>
              <time
                className="block font-mono text-[10px] text-ink-faint"
                dateTime={a.ts}
                title={new Date(a.ts).toLocaleString("pt-BR")}
              >
                {relativeTime(a.ts)}
              </time>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-[12px] text-ink-faint">Sem atividade registrada.</p>
      )}
    </section>
  );
}
