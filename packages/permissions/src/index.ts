/**
 * Site-scoped permissions.
 *
 * Model: a person is invited to a SITE (a group of resources across providers, e.g.
 * "Loja do João" = Render service + Supabase db + Cloudflare zone) with a ROLE, plus
 * optional fine-tuning: extra GRANTS and REVOKES on top of the role.
 *
 *   effective = role permissions ∪ grants − revokes
 *
 * The organization owner implicitly has every permission on every site.
 */

export const PERMISSIONS = {
  "site.view": "Ver o site e seus recursos",
  "metrics.view": "Ver métricas e gráficos",
  "incidents.view": "Ver incidentes",
  "notifications.receive": "Receber notificações push e resumo por e-mail",
  "incidents.comment": "Comentar em incidentes e cartões",
  "incidents.manage": "Marcar incidentes como vistos ou resolvidos",
  "claude.ask": "Pedir diagnóstico ao Claude",
  "claude.approve": "Aprovar ações propostas pelo Claude",
  "costs.view": "Ver custos",
  // development (collaborators)
  "board.view": "Ver o quadro de desenvolvimento",
  "board.edit": "Criar e editar cartões",
  "board.move": "Mover e concluir cartões",
  "board.manage": "Gerenciar colunas, etiquetas e automações do quadro",
  "code.view": "Ver repositório, branches e PRs ligados",
  "deploy.trigger": "Disparar deploy ou rollback",
  "logs.view": "Ver logs dos serviços",
  "env.view": "Ver nomes das variáveis de ambiente (nunca os valores)",
  "activity.view": "Ver histórico de atividade",
  "integrations.manage": "Gerenciar integrações e chaves de API",
  "members.invite": "Convidar e gerenciar pessoas",
  "site.manage": "Editar e excluir o site",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export type Role = "owner" | "developer" | "operator" | "viewer";

const VIEWER: Permission[] = [
  "site.view",
  "metrics.view",
  "incidents.view",
  "notifications.receive",
  "incidents.comment",
  "activity.view",
];
const OPERATOR: Permission[] = [...VIEWER, "incidents.manage", "claude.ask", "board.view"];
/** Builds the site and watches what they shipped. Deploy and env names are opt-in (sensitive). */
const DEVELOPER: Permission[] = [...OPERATOR, "board.edit", "board.move", "code.view", "logs.view"];

export const ROLES: Record<Role, { label: string; description: string; permissions: readonly Permission[] }> = {
  viewer: {
    label: "Observador",
    description: "Acompanha o site, recebe alertas e comenta.",
    permissions: VIEWER,
  },
  operator: {
    label: "Operador",
    description: "Cuida do dia a dia: resolve incidentes e pede diagnósticos.",
    permissions: OPERATOR,
  },
  developer: {
    label: "Desenvolvedor",
    description: "Constrói o site: quadro, código e logs, e acompanha a infra.",
    permissions: DEVELOPER,
  },
  owner: {
    label: "Dono",
    description: "Controle total do site, inclusive chaves, custos e pessoas.",
    permissions: ALL_PERMISSIONS,
  },
};

/** Only the role itself can carry these; they cannot be granted à la carte. */
export const ROLE_ONLY: readonly Permission[] = ["site.manage"];

export interface SiteMembership {
  role: Role;
  grants?: readonly Permission[];
  revokes?: readonly Permission[];
}

export interface Actor {
  /** Owner of the whole organization: everything, everywhere. */
  isOrgOwner?: boolean;
  /** siteId → membership */
  sites: Readonly<Record<string, SiteMembership>>;
}

export function effectivePermissions(m: SiteMembership): Set<Permission> {
  const out = new Set<Permission>(ROLES[m.role].permissions);
  for (const p of m.grants ?? []) if (!ROLE_ONLY.includes(p)) out.add(p);
  for (const p of m.revokes ?? []) out.delete(p);
  // Nothing works without being able to see the site.
  if (!out.has("site.view")) return new Set();
  return out;
}

export function can(actor: Actor, siteId: string, permission: Permission): boolean {
  if (actor.isOrgOwner) return true;
  const m = actor.sites[siteId];
  return m ? effectivePermissions(m).has(permission) : false;
}

/** Sites where the actor holds a permission — used to filter dashboards, incidents and push fan-out. */
export function sitesWhere(actor: Actor, permission: Permission, allSiteIds: readonly string[]): string[] {
  return allSiteIds.filter((id) => can(actor, id, permission));
}

export type InviteCheck = { ok: true } | { ok: false; reason: string };

/**
 * Rules for inviting or changing someone's access:
 * - the inviter needs `members.invite` on that site;
 * - nobody can hand out a permission they don't hold themselves (no privilege escalation);
 * - only org owners or site owners can create other owners.
 */
export function checkInvite(inviter: Actor, siteId: string, target: SiteMembership): InviteCheck {
  if (!can(inviter, siteId, "members.invite")) return { ok: false, reason: "Você não pode convidar pessoas para este site." };
  if (target.role === "owner" && !inviter.isOrgOwner && inviter.sites[siteId]?.role !== "owner") {
    return { ok: false, reason: "Só donos podem adicionar outro dono." };
  }
  for (const p of effectivePermissions(target)) {
    if (!can(inviter, siteId, p)) return { ok: false, reason: `Você não pode conceder "${PERMISSIONS[p]}" porque não tem essa permissão.` };
  }
  return { ok: true };
}
