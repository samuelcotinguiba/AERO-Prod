/**
 * propose_action (Parte 6c): the only aero-mcp tool that is not a pure read, and it still changes nothing.
 * It records a proposal in memory; the worker saves it in ai_actions as `proposed`, and only a person with
 * claude.approve can turn it into something that runs.
 *
 * Claude may only pick from `options`: the actions that fit a resource of the incident's site right now,
 * switched on for its integration, with a write credential saved. Anything else is refused with the list.
 * The definition is fixed (part of the cached prefix); the options travel in the first user message.
 */
import { z } from "zod";

/** One action Claude may propose for this incident (computed by the worker). */
export interface ActionOption {
  actionId: string;
  resourceId: string;
  resourceName: string;
  /** pt-BR verb ("Reiniciar o serviço"). */
  label: string;
  /** What it does (pt-BR). */
  effect: string;
}

export interface Proposal {
  actionId: string;
  resourceId: string;
  rationale: string;
}

export const MAX_PROPOSALS_PER_DIAGNOSIS = 2;

export const PROPOSE_ACTION_TOOL = {
  name: "propose_action",
  description:
    "Propose ONE of the actions listed as available in the first message, for a person to approve. It does not run anything: a human decides. Only propose when it addresses the probable cause you found (e.g. restart a crashed service), never 'just in case'. At most 2 per diagnosis. Mention the proposal in your steps.",
  input_schema: {
    type: "object",
    properties: {
      action_id: { type: "string", description: "Exactly as listed, e.g. render.restart." },
      resource_id: { type: "string", description: "Resource UUID, exactly as listed with that action." },
      rationale: { type: "string", description: "Why, in 1–2 sentences, pt-BR, citing the evidence." },
    },
    required: ["action_id", "resource_id", "rationale"],
    additionalProperties: false,
  },
} as const;

const input = z.object({ action_id: z.string().max(60), resource_id: z.string().max(60), rationale: z.string().trim().min(10).max(600) }).strict();

/** Checks one call against the options; the answer goes back to Claude as the tool_result. */
export function checkProposal(options: readonly ActionOption[], raw: unknown, already: readonly Proposal[]): { ok: true; proposal: Proposal; content: string } | { ok: false; content: string } {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, content: JSON.stringify({ error: "INVALID", message: "Use action_id, resource_id and a rationale of 10 to 600 characters." }) };
  const { action_id, resource_id, rationale } = parsed.data;
  const listed = options.map((o) => ({ action_id: o.actionId, resource_id: o.resourceId, resource: o.resourceName }));
  const opt = options.find((o) => o.actionId === action_id && o.resourceId === resource_id);
  if (!opt) return { ok: false, content: JSON.stringify({ error: "NOT_AVAILABLE", message: "Only these actions can be proposed for this incident.", available: listed }) };
  if (already.some((p) => p.actionId === action_id && p.resourceId === resource_id)) return { ok: false, content: JSON.stringify({ error: "DUPLICATE", message: "Already proposed." }) };
  if (already.length >= MAX_PROPOSALS_PER_DIAGNOSIS) return { ok: false, content: JSON.stringify({ error: "LIMIT", message: `At most ${MAX_PROPOSALS_PER_DIAGNOSIS} proposals per diagnosis.` }) };
  return {
    ok: true,
    proposal: { actionId: action_id, resourceId: resource_id, rationale },
    content: JSON.stringify({ status: "proposed", message: `Recorded. "${opt.label}" on ${opt.resourceName} waits for a person to approve; nothing ran.` }),
  };
}

/** The part of the first message that lists what may be proposed (empty string when nothing is). */
export function actionsBrief(options: readonly ActionOption[]): string {
  if (!options.length) return "";
  const lines = options.map((o) => `- action_id=${o.actionId} resource_id=${o.resourceId} (${o.resourceName}): ${o.label}. ${o.effect}`);
  return `\n\nAções disponíveis para propor com propose_action (só se tratarem a causa provável; uma pessoa aprova antes de qualquer execução):\n${lines.join("\n")}`;
}
