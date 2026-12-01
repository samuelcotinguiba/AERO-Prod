"use client";

import { Check, ExternalLink, GitBranch, LoaderCircle, Lock, RefreshCw, Unplug } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FormError } from "@/components/auth/fields";
import { StatusPill } from "@/components/status";
import { ApiError, api, relativeTime } from "@/lib/api";

export interface GithubView {
  canManage: boolean;
  prefix: string | null;
  integration: {
    account: string | null;
    hint: string | null;
    classic: boolean;
    status: "healthy" | "sleeping" | "degraded" | "down" | "unknown";
    lastSyncAt: string | null;
    lastError: string | null;
    autoMove: boolean;
    repos: { fullName: string; private: boolean }[] | null;
    truncated: number;
    linkedCards: number;
  } | null;
}

const msg = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.message !== e.code ? e.message : fallback);

/** The GitHub mark (lucide has no brand icons). */
function GithubMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={className} fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function TokenForm({ busy, onSubmit, label, prefix }: { busy: boolean; onSubmit: (token: string) => void; label: string; prefix: string | null }) {
  const [token, setToken] = useState("");
  const example = (prefix ?? "LOJA").toLowerCase();
  return (
    <div className="flex flex-col gap-3">
      <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-ink-soft">
        <li>
          Abra{" "}
          <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-ink underline-offset-2 hover:underline">
            github.com → Fine-grained tokens → Generate new token <ExternalLink className="size-3" />
          </a>
          . Nome “Aero”, validade de até 1 ano.
        </li>
        <li>
          Em <b className="text-ink">Repository access</b>: “Only select repositories” e escolha os repositórios deste site.
        </li>
        <li>
          Em <b className="text-ink">Permissions → Repository</b>: <b className="text-ink">Contents</b> e <b className="text-ink">Pull requests</b> como <b className="text-ink">Read-only</b> (Metadata entra sozinho). Nada
          de escrita.
        </li>
        <li>Gere e cole aqui. O Aero confere com o GitHub antes de guardar, cifrado.</li>
      </ol>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) onSubmit(token.trim());
        }}
      >
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="github_pat_…"
          aria-label="Token do GitHub"
          className="well h-10 min-w-0 flex-1 px-3 font-mono text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
        />
        <button type="submit" className="btn btn-ember h-10 px-4 text-xs" disabled={!token.trim() || busy}>
          {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : null} {label}
        </button>
      </form>
      <p className="text-[11px] text-ink-faint">
        Como ligar um cartão: o código dele no nome da branch (<code className="font-mono text-ink-soft">{example}-12-busca</code>), no título do PR ou no commit. O cartão aberto tem o botão “copiar
        branch”.
      </p>
    </div>
  );
}

/** Integrações → GitHub: one read-only token per site; branches, PRs and commits on the cards. */
export function GithubPanel({ siteId }: { siteId: string }) {
  const [view, setView] = useState<GithubView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<"connect" | "token" | "sync" | "off" | "auto" | null>(null);
  const [swap, setSwap] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const base = `/api/sites/${siteId}/github`;

  const load = useCallback(
    () =>
      api<GithubView>(base)
        .then(setView)
        .catch(() => setError("Não consegui carregar o GitHub. Rode npm run db:migrate se acabou de atualizar.")),
    [base],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function run(kind: NonNullable<typeof busy>, fn: () => Promise<unknown>, ok?: string) {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (ok) setNotice(ok);
      await load();
      return true;
    } catch (e) {
      setError(msg(e, "Não deu certo. Tente de novo."));
      return false;
    } finally {
      setBusy(null);
    }
  }

  const i = view?.integration ?? null;

  return (
    <section id="github" className="glass flex scroll-mt-6 flex-col gap-4 p-5 sm:p-6" aria-labelledby="gh-title">
      <header className="flex flex-wrap items-center gap-3">
        <span className="tile flex size-10 shrink-0 items-center justify-center">
          <GithubMark className="size-5 text-ink" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="gh-title" className="text-[15px] font-semibold text-ink">
            GitHub no quadro
          </h2>
          <p className="text-[12px] text-ink-soft">Branches, PRs e commits aparecem no cartão; o cartão anda sozinho quando o PR abre ou é mergeado.</p>
        </div>
        {i ? <StatusPill status={i.status} /> : null}
      </header>

      <FormError message={error} />
      {notice ? (
        <p role="status" className="flex items-center gap-2 text-[12px] text-ok">
          <Check className="size-3.5" /> {notice}
        </p>
      ) : null}

      {!view ? (
        error ? null : <div className="h-24 animate-pulse rounded-[10px] bg-raised/40" />
      ) : !i ? (
        view.canManage ? (
          <TokenForm busy={busy === "connect"} label="Conectar" prefix={view.prefix} onSubmit={(token) => run("connect", () => api(base, { method: "POST", json: { token } }), "Conectado. A primeira leitura sai em até 1 minuto.")} />
        ) : (
          <p className="text-[13px] text-ink-soft">O GitHub não está conectado neste site. Quem gerencia as integrações pode conectar.</p>
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-ink-faint">
            <span className="text-ink-soft">@{i.account ?? "…"}</span>
            {i.hint ? <span>{i.hint}</span> : null}
            <span>{i.lastSyncAt ? `lido ${relativeTime(i.lastSyncAt)}` : "lendo…"} · a cada 1 min</span>
            <span>
              {i.linkedCards} {i.linkedCards === 1 ? "cartão ligado" : "cartões ligados"}
            </span>
          </div>
          {i.lastError ? <p className="rounded-[10px] border border-ember/40 bg-ember/[0.06] px-3 py-2 text-[12px] text-ink">{i.lastError}</p> : null}
          {i.classic ? <p className="text-[12px] text-warn">Este é um token clássico: ele enxerga todos os seus repositórios. Prefira um fine-grained, só com os repositórios deste site.</p> : null}

          {i.repos ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-ink-soft">Repositórios lidos ({i.repos.length})</span>
              <ul className="flex flex-wrap gap-1.5">
                {i.repos.map((r) => (
                  <li key={r.fullName} className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 font-mono text-[11px] text-ink-soft">
                    {r.private ? <Lock className="size-3" /> : <GitBranch className="size-3" />} {r.fullName}
                  </li>
                ))}
              </ul>
              {i.truncated ? <span className="text-[11px] text-warn">+{i.truncated} repositórios ficaram de fora (o Aero lê até 20, os com push mais recente).</span> : null}
            </div>
          ) : null}

          {view.canManage ? (
            <>
              <label className="flex items-start gap-3 text-[13px] text-ink">
                <button
                  type="button"
                  role="switch"
                  aria-checked={i.autoMove}
                  aria-label="Mover cartões sozinho"
                  disabled={busy === "auto"}
                  onClick={() => run("auto", () => api(base, { method: "PATCH", json: { autoMove: !i.autoMove } }))}
                  className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors ${i.autoMove ? "border-ok/60 bg-ok/25" : "border-line bg-bg/60"}`}
                >
                  <span className={`absolute top-0.5 size-[18px] rounded-full transition-all ${i.autoMove ? "left-[22px] bg-ok shadow-[0_0_8px_#38eac1aa]" : "left-0.5 bg-ink-faint"}`} />
                </button>
                <span>
                  Mover cartões sozinho
                  <span className="block text-[11px] text-ink-faint">PR aberto → Revisão · PR mergeado → Feito. Só quando o PR muda: se você mover o cartão de volta, ele fica onde você pôs.</span>
                </span>
              </label>

              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" disabled={!!busy} onClick={() => run("sync", () => api(`${base}/sync`, { method: "POST" }), "Pedido feito: lido em até 15 segundos.")}>
                  {busy === "sync" ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Ler agora
                </button>
                <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" onClick={() => setSwap((v) => !v)} aria-expanded={swap}>
                  Trocar token
                </button>
                <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" onClick={() => setConfirmOff((v) => !v)} aria-expanded={confirmOff}>
                  <Unplug className="size-3.5" /> Desconectar
                </button>
              </div>
              {swap ? (
                <TokenForm
                  busy={busy === "token"}
                  label="Trocar"
                  prefix={view.prefix}
                  onSubmit={async (token) => {
                    if (await run("token", () => api(base, { method: "PATCH", json: { token } }), "Token trocado.")) setSwap(false);
                  }}
                />
              ) : null}
              {confirmOff ? (
                <div className="well flex flex-col gap-3 p-3">
                  <p className="text-[12px] text-ink-soft">O Aero esquece o token e tira dos cartões as branches, PRs e commits ligados. Os cartões não mudam de coluna. Apague o token no GitHub também.</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-ember h-8 px-3 text-[11px]"
                      disabled={!!busy}
                      onClick={async () => {
                        if (await run("off", () => api(base, { method: "DELETE" }), "GitHub desconectado.")) setConfirmOff(false);
                      }}
                    >
                      {busy === "off" ? <LoaderCircle className="size-3.5 animate-spin" /> : null} Desconectar
                    </button>
                    <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" onClick={() => setConfirmOff(false)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
