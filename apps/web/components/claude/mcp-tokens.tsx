"use client";

import { Download, KeyRound, LoaderCircle, Plus, ShieldCheck, TerminalSquare, Trash2, TriangleAlert, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FormError } from "@/components/auth/fields";
import { CopyBox, clientName } from "./shared";
import { ApiError, api, relativeTime } from "@/lib/api";

interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  /** null = every organization (also ones shared later). */
  organizations: string[] | null;
  createdAt: string;
  lastUsedAt: string | null;
  lastClient: string | null;
  expiresAt: string | null;
  expired: boolean;
  expiresSoon: boolean;
}
interface OrgChoice {
  id: string;
  name: string;
  isOwner: boolean;
  sites: { name: string; covered: boolean }[];
}
interface OtherToken {
  id: string;
  name: string;
  prefix: string;
  person: string;
  lastUsedAt: string | null;
  lastClient: string | null;
  expiresAt: string | null;
}
interface TokensInfo {
  organizations: OrgChoice[];
  tokens: TokenRow[];
  others: OtherToken[];
}
interface Created {
  token: string;
  prefix: string;
  sites: string[];
  allOrganizations: boolean;
  expiresAt: string | null;
}

/** Read-only tools Claude Code may call without asking each time (propose_action keeps asking). */
const READ_TOOLS = [
  "list_sites",
  "list_incidents",
  "get_incident_context",
  "get_incident_history",
  "list_resources",
  "get_metrics",
  "get_events",
  "get_costs",
  "get_uptime",
  "get_alert_setup",
  "get_provider_limits",
  "search_docs_cache",
  "list_actions",
];

const DAYS = [
  { value: 30, label: "30 dias" },
  { value: 90, label: "90 dias" },
  { value: 365, label: "1 ano" },
  { value: 0, label: "Sem validade" },
] as const;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "America/Sao_Paulo",
  });

/**
 * Conta → Claude → "Claude Code e Claude Desktop" (Parte 6d): personal tokens for aero-mcp. The token shows
 * once, right after creation, with ready-to-paste setup; afterwards only its first characters, where it was
 * last used and when it expires. Owners also see who else reads their sites through Claude.
 */
export function McpTokens() {
  const [info, setInfo] = useState<TokensInfo | null>(null);
  const [name, setName] = useState("Claude Code no Mac");
  const [days, setDays] = useState<number>(90);
  /** null = all organizations. */
  const [orgs, setOrgs] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const load = useCallback(() => {
    api<TokensInfo>("/api/me/mcp/tokens")
      .then(setInfo)
      .catch(() => setError("Não foi possível carregar os tokens."));
  }, []);
  useEffect(load, [load]);

  const chosen = info?.organizations.filter((o) => !orgs || orgs.includes(o.id)) ?? [];
  const covered = chosen.flatMap((o) => o.sites.filter((s) => s.covered).map((s) => (info!.organizations.length > 1 ? `${s.name} (${o.name})` : s.name)));
  const left = chosen.flatMap((o) => o.sites.filter((s) => !s.covered).map((s) => s.name));

  async function create() {
    setBusy("create");
    setError(null);
    try {
      const r = await api<Created>("/api/me/mcp/tokens", {
        method: "POST",
        json: { name: name.trim(), days, organizationIds: orgs },
      });
      setCreated(r);
      load();
    } catch (e) {
      setError(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível criar agora.");
    } finally {
      setBusy(null);
    }
  }

  async function revoke(t: TokenRow) {
    if (!t.expired && !confirm(`Revogar "${t.name}"? Quem estiver usando este token perde o acesso na hora.`)) return;
    setBusy(t.id);
    try {
      await api(`/api/me/mcp/tokens/${t.id}`, { method: "DELETE" });
      load();
    } catch {
      setError("Não foi possível revogar agora.");
    } finally {
      setBusy(null);
    }
  }

  const toggleOrg = (id: string) => setOrgs((cur) => ((cur ?? []).includes(id) ? (cur ?? []).filter((x) => x !== id) : [...(cur ?? []), id]));

  const origin = typeof window === "undefined" ? "https://seu-aero" : window.location.origin;
  const tok = created?.token ?? "aero_mcp_…";
  const codeCmd = `claude mcp add --transport http --scope user aero ${origin}/api/mcp \\\n  --header "Authorization: Bearer ${tok}"`;
  const allowJson = JSON.stringify({ permissions: { allow: READ_TOOLS.map((t) => `mcp__aero__${t}`) } }, null, 2);
  const desktopJson = JSON.stringify(
    {
      mcpServers: {
        aero: {
          command: "node",
          args: ["/Users/SEU-USUARIO/aero/aero-mcp.mjs"],
          env: { AERO_URL: origin, AERO_MCP_TOKEN: tok },
        },
      },
    },
    null,
    2,
  );

  return (
    <section className="glass flex flex-col gap-3 p-5 sm:p-6" aria-labelledby="mcp-title">
      <h2 id="mcp-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
        <TerminalSquare className="size-4 text-ember" /> Claude Code e Claude Desktop
      </h2>
      <p className="text-[13px] leading-relaxed text-ink-soft">
        Pergunte da sua infraestrutura direto no Claude Code ou no Claude Desktop (&quot;o que está fora do ar?&quot;, &quot;por que a api-loja caiu?&quot;, &quot;por que não fui avisado?&quot;). Cada
        token é um acesso: crie um por computador e revogue o que não usar mais.
      </p>
      <ul className="flex flex-col gap-1.5 text-[12px] leading-snug text-ink-soft">
        <li className="flex gap-2">
          <ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" /> Ao conectar, o Claude recebe as regras do Aero: só dados das ferramentas, fonte oficial com link, nada inventado. Elas valem
          para a sua infraestrutura e não atrapalham o resto (programar continua igual).
        </li>
        <li className="flex gap-2">
          <ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" /> Vê só o que você vê, inclusive sites que amigos compartilharam com você, com as suas permissões de cada site, conferidas a
          cada pergunta.
        </li>
        <li className="flex gap-2">
          <ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" /> Não muda nada: no máximo sugere uma ação, que espera alguém aprovar na página do incidente (até 10 por dia), e salva o
          diagnóstico que você pediu no incidente.
        </li>
      </ul>

      {created ? (
        <div className="flex flex-col gap-3 rounded-[12px] border border-ember/40 bg-ember/[0.06] p-3">
          <p className="flex items-start gap-2 text-[12px] leading-snug text-ink">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-ember" />
            <span>
              Copie agora: o token aparece só esta vez. Ele lê {created.sites.join(", ")}
              {created.allOrganizations ? " e os sites que compartilharem com você depois" : ""}
              {created.expiresAt ? `, até ${day(created.expiresAt)}` : ", sem validade"}. Trate como uma senha.
            </span>
          </p>
          <CopyBox label="Token" value={created.token} />
          <CopyBox label="Claude Code (terminal ou VS Code): rode uma vez; vale em todas as pastas" value={codeCmd} />
          <details className="text-[12px] text-ink-soft">
            <summary className="cursor-pointer">Claude Code sem perguntar a cada leitura (opcional)</summary>
            <p className="mt-2 leading-snug">
              Junte isto ao <span className="font-mono">~/.claude/settings.json</span>. Só libera as leituras: sugerir uma ação continua pedindo a sua confirmação.
            </p>
            <div className="mt-2">
              <CopyBox label="Permissões" value={allowJson} />
            </div>
          </details>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-ink-soft">Claude Desktop: 1. baixe a ponte (precisa do Node 18 ou mais novo) e guarde numa pasta fixa</span>
            <a href="/aero-mcp.mjs" download="aero-mcp.mjs" className="btn btn-ghost h-9 self-start px-3 text-xs">
              <Download className="size-3.5" /> Baixar a ponte (aero-mcp.mjs)
            </a>
          </div>
          <CopyBox label="2. Em Configurações → Desenvolvedor → Editar configuração, cole e troque o caminho pelo da pasta" value={desktopJson} />
          <p className="text-[11px] leading-snug text-ink-faint">
            Se o Desktop não achar o <span className="font-mono">node</span>, use o caminho completo (no Mac, rode <span className="font-mono">which node</span> no terminal). Reinicie o Desktop depois
            de salvar.
          </p>
          <button type="button" className="btn btn-ghost h-9 self-start px-3 text-xs" onClick={() => setCreated(null)}>
            Já copiei
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 rounded-[12px] border border-line p-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-ink-soft">Nome</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              className="well h-10 px-3 text-[13px] text-ink placeholder:text-ink-faint focus:border-ember focus:outline-none"
              placeholder="Claude Code no Mac"
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-ink-soft">Validade</span>
            <div className="segmented w-fit flex-wrap" role="group" aria-label="Validade do token">
              {DAYS.map((d) => (
                <button key={d.value} type="button" aria-pressed={days === d.value} onClick={() => setDays(d.value)}>
                  {d.label}
                </button>
              ))}
            </div>
          </div>
          {info && info.organizations.length > 1 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-ink-soft">O que ele lê</span>
              <div className="segmented w-fit flex-wrap" role="group" aria-label="Organizações do token">
                <button type="button" aria-pressed={!orgs} onClick={() => setOrgs(null)}>
                  Todos os meus sites
                </button>
                <button type="button" aria-pressed={!!orgs} onClick={() => setOrgs(info.organizations.filter((o) => o.isOwner).map((o) => o.id))}>
                  Escolher organizações
                </button>
              </div>
              {orgs ? (
                <div className="flex flex-col gap-1 pt-1">
                  {info.organizations.map((o) => (
                    <label key={o.id} className="flex items-center gap-2 text-[13px] text-ink">
                      <input type="checkbox" checked={orgs.includes(o.id)} onChange={() => toggleOrg(o.id)} className="accent-[#FF784F]" />
                      {o.name}
                      {o.isOwner ? <span className="text-[11px] text-ink-faint">(sua)</span> : <span className="text-[11px] text-ink-faint">(compartilhada com você)</span>}
                    </label>
                  ))}
                </div>
              ) : (
                <span className="text-[11px] text-ink-faint">Inclui os sites que compartilharem com você depois.</span>
              )}
            </div>
          ) : null}
          {info ? (
            <p className="text-[12px] leading-snug text-ink-soft">
              {covered.length ? (
                <>
                  Vai ler: <span className="text-ink">{covered.join(", ")}</span>.
                </>
              ) : (
                <span className="text-warn">Nenhum site escolhido deixa você pedir diagnóstico ao Claude.</span>
              )}
              {left.length ? <span className="text-ink-faint"> Fora (sem &quot;Pedir diagnóstico ao Claude&quot;): {left.join(", ")}.</span> : null}
            </p>
          ) : null}
          <FormError message={error} />
          <button type="button" className="btn btn-ember h-10 self-start px-4 text-[13px]" disabled={!!busy || !name.trim() || !covered.length} onClick={create}>
            {busy === "create" ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />} Criar token
          </button>
        </div>
      )}

      {info?.tokens.length ? (
        <ul className="flex flex-col divide-y divide-line rounded-[12px] border border-line">
          {info.tokens.map((t) => (
            <li key={t.id} className={`flex items-center gap-3 px-3 py-2.5 ${t.expired ? "opacity-70" : ""}`}>
              <KeyRound className={`size-4 shrink-0 ${t.expired || t.expiresSoon ? "text-warn" : "text-ink-faint"}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink">{t.name}</span>
                <span className="block font-mono text-[10px] leading-relaxed text-ink-faint">
                  {t.prefix} · {t.organizations ? t.organizations.join(", ") : "todos os sites"} ·{" "}
                  {t.lastUsedAt ? `usado ${relativeTime(t.lastUsedAt)}${t.lastClient ? ` no ${clientName(t.lastClient)}` : ""}` : "nunca usado"} ·{" "}
                  {t.expired ? (
                    <span className="text-warn">expirou</span>
                  ) : t.expiresAt ? (
                    <span className={t.expiresSoon ? "text-warn" : ""}>
                      {t.expiresSoon ? "vence " : "vale até "}
                      {t.expiresSoon ? relativeTime(t.expiresAt) : day(t.expiresAt)}
                    </span>
                  ) : (
                    "sem validade"
                  )}
                </span>
              </span>
              <button type="button" className="btn btn-ghost h-8 px-2.5 text-[11px]" disabled={!!busy} onClick={() => revoke(t)}>
                {busy === t.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} {t.expired ? "Tirar" : "Revogar"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {info?.others.length ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="flex items-center gap-2 text-[12px] font-medium text-ink-soft">
            <Users className="size-3.5" /> Outras pessoas que leem os seus sites pelo Claude
          </h3>
          <ul className="flex flex-col divide-y divide-line rounded-[12px] border border-line">
            {info.others.map((t) => (
              <li key={t.id} className="px-3 py-2">
                <span className="block truncate text-[13px] text-ink">
                  {t.person} · {t.name}
                </span>
                <span className="block font-mono text-[10px] leading-relaxed text-ink-faint">
                  {t.prefix} · {t.lastUsedAt ? `usado ${relativeTime(t.lastUsedAt)}${t.lastClient ? ` no ${clientName(t.lastClient)}` : ""}` : "nunca usado"} ·{" "}
                  {t.expiresAt ? `vale até ${day(t.expiresAt)}` : "sem validade"}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] leading-snug text-ink-faint">
            Cada um só vê os sites em que você deu a permissão &quot;Pedir diagnóstico ao Claude&quot;. Para cortar, tire essa permissão em Sites e pessoas: vale na próxima pergunta.
          </p>
        </div>
      ) : null}
    </section>
  );
}
