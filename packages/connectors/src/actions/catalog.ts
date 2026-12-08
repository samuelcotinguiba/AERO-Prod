/**
 * Actions Claude may PROPOSE (Parte 6c). Pure data, safe for the web bundle: who executes them lives in
 * ./execute.ts (server only). Nothing here runs anything.
 *
 * Every action needs, on its integration:
 *  - a separate write credential (`integrations.action_credentials`, encrypted), never the read key;
 *  - the action switched on by someone who manages the integration (`meta.allowedActions`);
 *  - a human with `claude.approve` on the incident's site tapping "Aprovar".
 *
 * Only reversible, low-blast-radius operations are listed: restart, redeploy of the current branch,
 * start a stopped VM, purge a CDN cache. Never delete, scale, change config or touch data.
 */
import type { HealthStatus } from "../types";

export type ActionProvider = "render" | "oracle" | "aws" | "cloudflare";

export interface ActionDef {
  id: string;
  provider: ActionProvider;
  /** Resource kinds it applies to (resources.kind). */
  kinds: readonly string[];
  /** Short pt-BR verb for buttons and push ("Reiniciar"). */
  label: string;
  /** What it does, in plain pt-BR, shown before approving. */
  effect: string;
  /** Resource states where it makes sense (e.g. "ligar" only a stopped VM). Undefined = any state. */
  when?: readonly HealthStatus[];
}

export const ACTIONS = [
  {
    id: "render.restart",
    provider: "render",
    kinds: ["render.web_service", "render.private_service", "render.background_worker"],
    label: "Reiniciar o serviço",
    effect: "Reinicia o serviço no Render com a mesma versão que está no ar. Fica fora do ar por alguns segundos.",
  },
  {
    id: "render.redeploy",
    provider: "render",
    kinds: ["render.web_service", "render.private_service", "render.background_worker", "render.static_site"],
    label: "Refazer o deploy",
    effect: "Faz um novo deploy do último commit da branch ligada ao serviço, sem limpar o cache de build. A versão atual continua no ar até a nova subir.",
  },
  {
    id: "oracle.softreset",
    provider: "oracle",
    kinds: ["oci.instance"],
    label: "Reiniciar a VM",
    effect: "Reinicia a instância de forma limpa (SOFTRESET): o sistema operacional recebe o comando de desligar e a VM liga de novo. Fica fora do ar por 1 a 3 minutos.",
    when: ["healthy", "degraded", "down", "unknown"],
  },
  {
    id: "oracle.start",
    provider: "oracle",
    kinds: ["oci.instance"],
    label: "Ligar a VM",
    effect: "Liga a instância que está parada (START). A Oracle pode não ter capacidade A1 livre na hora; nesse caso nada muda.",
    when: ["sleeping"],
  },
  {
    id: "aws.ec2.reboot",
    provider: "aws",
    kinds: ["ec2.instance"],
    label: "Reiniciar a instância EC2",
    effect: "Reinicia a instância (RebootInstances). Se ela não desligar sozinha em alguns minutos, a AWS força o reinício. O IP e os discos continuam os mesmos.",
    when: ["healthy", "degraded", "down", "unknown"],
  },
  {
    id: "cloudflare.purge_cache",
    provider: "cloudflare",
    kinds: ["cloudflare.zone"],
    label: "Limpar o cache da zona",
    effect: "Apaga tudo o que a Cloudflare guardou em cache desta zona. As próximas visitas buscam as páginas de novo no seu servidor, que pode ficar mais carregado por alguns minutos.",
  },
] as const satisfies readonly ActionDef[];

export type ActionId = (typeof ACTIONS)[number]["id"];
export const ACTION_IDS = ACTIONS.map((a) => a.id) as readonly ActionId[];
export const isActionId = (v: unknown): v is ActionId => typeof v === "string" && (ACTION_IDS as readonly string[]).includes(v);
export const actionDef = (id: ActionId): ActionDef => ACTIONS.find((a) => a.id === id)!;
export const actionsOfProvider = (provider: string): ActionDef[] => ACTIONS.filter((a) => a.provider === provider);
export const hasActions = (provider: string) => ACTIONS.some((a) => a.provider === provider);

/** Actions that fit this resource now, among the ones switched on for its integration. */
export function actionsFor(r: { provider: string; kind: string; status: HealthStatus }, allowed: readonly string[]): ActionDef[] {
  return ACTIONS.filter((a) => a.provider === r.provider && allowed.includes(a.id) && (a.kinds as readonly string[]).includes(r.kind) && (!("when" in a) || (a.when as readonly string[]).includes(r.status)));
}

/** A proposal waits this long for a human; after that it expires (the situation has likely changed). */
export const PROPOSAL_TTL_MS = 2 * 3600_000;
/** At most this many proposals per diagnosis. */
export const MAX_PROPOSALS = 2;
/** An action stuck in `running` this long (worker died) is marked failed: check the provider. */
export const ACTION_STALE_MS = 10 * 60_000;

export type ActionStatus = "proposed" | "approved" | "rejected" | "running" | "succeeded" | "failed" | "expired";

export const ACTION_STATUS_PT: Record<ActionStatus, string> = {
  proposed: "aguardando aprovação",
  approved: "aprovada, na fila",
  rejected: "recusada",
  running: "executando",
  succeeded: "feita",
  failed: "falhou",
  expired: "expirou sem resposta",
};

/** What to fill to give an integration its write credential, per provider (labels + help, pt-BR). */
export const ACTION_CREDENTIAL_HELP: Record<ActionProvider, string> = {
  render:
    "Crie uma API key separada só para as ações (Account Settings → API Keys). Ela pode reiniciar e fazer deploy, então guarde-a só aqui. Se a sua key de leitura foi criada como \"Read only\", ela não serve para as ações.",
  oracle:
    "Use um usuário separado, num grupo AeroAcoes com a política \"Allow group AeroAcoes to use instances in tenancy\" e uma chave de API própria. O usuário de leitura continua só lendo.",
  aws: "Crie um usuário IAM separado (ex.: aero-acoes) com uma política que permite só ec2:RebootInstances, e uma chave de acesso dele. O usuário de leitura continua sem poder mudar nada.",
  cloudflare: "Crie um API Token separado com a permissão de zona \"Cache Purge\" (Purge), só para as zonas que o Aero pode limpar.",
};
