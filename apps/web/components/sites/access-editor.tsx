"use client";

import { Check, Code2, Crown, Eye, Lock, Wrench } from "lucide-react";
import { PERMISSIONS, ROLE_ONLY, ROLES, effectivePermissions, type Permission, type Role } from "@aero/permissions";

export interface Access {
  role: Role;
  grants: Permission[];
  revokes: Permission[];
}

const GROUPS: { title: string; hint: string; items: Permission[] }[] = [
  { title: "Acompanhar", hint: "ver o que está acontecendo", items: ["site.view", "metrics.view", "incidents.view", "notifications.receive", "activity.view"] },
  { title: "Colaborar", hint: "agir no dia a dia", items: ["incidents.comment", "incidents.manage", "claude.ask"] },
  { title: "Desenvolvimento", hint: "construir o site", items: ["board.view", "board.edit", "board.move", "board.manage", "code.view", "logs.view", "env.view", "deploy.trigger"] },
  { title: "Sensível", hint: "dinheiro, chaves e pessoas", items: ["claude.approve", "costs.view", "integrations.manage", "members.invite", "site.manage"] },
];

export const ROLE_ICON: Record<Role, typeof Eye> = { viewer: Eye, operator: Wrench, developer: Code2, owner: Crown };

/** Short human summary of tweaks vs. the role ("+ ver custos · − comentar"). */
export function tweaksSummary(a: Access): string[] {
  const short: Partial<Record<Permission, string>> = {
    "costs.view": "custos",
    "claude.approve": "aprovar ações",
    "claude.ask": "pedir diagnóstico",
    "incidents.comment": "comentar",
    "incidents.manage": "resolver incidentes",
    "members.invite": "convidar",
    "integrations.manage": "chaves",
    "notifications.receive": "notificações",
    "activity.view": "histórico",
    "metrics.view": "métricas",
    "incidents.view": "incidentes",
    "board.view": "quadro",
    "board.edit": "editar cartões",
    "board.move": "mover cartões",
    "board.manage": "admin do quadro",
    "code.view": "código",
    "logs.view": "logs",
    "env.view": "nomes de env",
    "deploy.trigger": "deploy",
  };
  return [...a.grants.map((p) => `+ ${short[p] ?? p}`), ...a.revokes.map((p) => `− ${short[p] ?? p}`)];
}

/**
 * Role cards + per-permission switches. Switching away from the role's default records a
 * grant or a revoke. Anything the current user can't hand out is locked (no escalation).
 */
export function AccessEditor({ value, onChange, grantable }: { value: Access; onChange: (a: Access) => void; grantable: readonly Permission[] }) {
  const effective = effectivePermissions(value);
  const roleDefaults = new Set(ROLES[value.role].permissions);
  const canGrantOwner = grantable.includes("site.manage");

  function toggle(p: Permission) {
    const on = effective.has(p);
    const grants = new Set(value.grants);
    const revokes = new Set(value.revokes);
    if (on) {
      if (roleDefaults.has(p)) revokes.add(p);
      else grants.delete(p);
    } else {
      if (roleDefaults.has(p)) revokes.delete(p);
      else grants.add(p);
    }
    onChange({ ...value, grants: [...grants], revokes: [...revokes] });
  }

  return (
    <div className="flex flex-col gap-5">
      <fieldset>
        <legend className="mb-2 text-[12px] font-medium text-ink-soft">Papel</legend>
        <div className="grid grid-cols-2 gap-2">
          {(["viewer", "operator", "developer", "owner"] as const).map((r) => {
            const Icon = ROLE_ICON[r];
            const selected = value.role === r;
            const disabled = r === "owner" && !canGrantOwner;
            return (
              <button
                key={r}
                type="button"
                disabled={disabled}
                aria-pressed={selected}
                onClick={() => onChange({ role: r, grants: [], revokes: [] })}
                className={`well flex flex-col items-start gap-1.5 p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  selected ? "!border-ember/60 bg-ember/[0.06]" : "hover:border-secondary/40"
                }`}
              >
                <Icon className={`size-4 ${selected ? "text-ember" : "text-ink-soft"}`} />
                <span className="text-[13px] font-semibold text-ink">{ROLES[r].label}</span>
                <span className="text-[11px] leading-snug text-ink-faint">{ROLES[r].description}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[12px] font-medium text-ink-soft">Ajuste fino</span>
          {value.grants.length + value.revokes.length > 0 ? (
            <button type="button" className="font-mono text-[11px] text-ink-faint hover:text-ink" onClick={() => onChange({ ...value, grants: [], revokes: [] })}>
              voltar ao padrão do papel
            </button>
          ) : (
            <span className="font-mono text-[11px] text-ink-faint">padrão do papel</span>
          )}
        </div>
        {GROUPS.map((g) => (
          <div key={g.title}>
            <p className="eyebrow mb-1.5">
              {g.title} · <span className="normal-case tracking-normal">{g.hint}</span>
            </p>
            <ul className="well divide-y divide-line">
              {g.items.map((p) => {
                const on = effective.has(p);
                const changed = (on && !roleDefaults.has(p)) || (!on && roleDefaults.has(p));
                const locked =
                  p === "site.view" || (ROLE_ONLY.includes(p) && !roleDefaults.has(p)) || (!on && !grantable.includes(p)) || (ROLE_ONLY.includes(p) && roleDefaults.has(p));
                const lockReason =
                  p === "site.view"
                    ? "sempre ligado"
                    : ROLE_ONLY.includes(p)
                      ? "só com o papel Dono"
                      : !grantable.includes(p)
                        ? "você não tem essa permissão"
                        : "";
                return (
                  <li key={p}>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      disabled={locked}
                      onClick={() => toggle(p)}
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left disabled:cursor-not-allowed"
                    >
                      <span className={`flex-1 text-[13px] ${on ? "text-ink" : "text-ink-faint"}`}>
                        {PERMISSIONS[p]}
                        {changed ? <span className="ml-2 font-mono text-[10px] text-ember">ajustado</span> : null}
                        {locked && lockReason ? <span className="ml-2 font-mono text-[10px] text-ink-faint">{lockReason}</span> : null}
                      </span>
                      {locked && p !== "site.view" ? <Lock className="size-3.5 text-ink-faint" /> : null}
                      <span
                        aria-hidden
                        className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${on ? "border-ok/60 bg-ok/25" : "border-line bg-bg/60"} ${locked ? "opacity-50" : ""}`}
                      >
                        <span
                          className={`absolute top-0.5 flex size-3.5 items-center justify-center rounded-full transition-all ${on ? "left-[18px] bg-ok shadow-[0_0_8px_#38eac1aa]" : "left-0.5 bg-ink-faint"}`}
                        >
                          {on ? <Check className="size-2.5 text-bg" strokeWidth={3} /> : null}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
