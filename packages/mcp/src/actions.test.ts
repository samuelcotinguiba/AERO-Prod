import { describe, expect, it } from "vitest";
import { actionsBrief, checkProposal, type ActionOption } from "./actions";

const R1 = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";
const options: ActionOption[] = [
  { actionId: "render.restart", resourceId: R1, resourceName: "api-loja", label: "Reiniciar o serviço", effect: "Reinicia." },
  { actionId: "render.redeploy", resourceId: R1, resourceName: "api-loja", label: "Refazer o deploy", effect: "Deploy." },
  { actionId: "cloudflare.purge_cache", resourceId: R2, resourceName: "loja.com", label: "Limpar o cache da zona", effect: "Limpa." },
];
const why = "O serviço caiu com server_failed às 14:02 e não voltou.";

describe("propose_action", () => {
  it("accepts a listed action and says nothing ran", () => {
    const r = checkProposal(options, { action_id: "render.restart", resource_id: R1, rationale: why }, []);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.proposal).toEqual({ actionId: "render.restart", resourceId: R1, rationale: why });
    expect(r.content).toContain("nothing ran");
  });

  it("refuses an action not listed, or listed for another resource, and shows the list", () => {
    const a = checkProposal(options, { action_id: "render.restart", resource_id: R2, rationale: why }, []);
    expect(a.ok).toBe(false);
    expect(JSON.parse(a.content).available).toHaveLength(3);
    expect(checkProposal(options, { action_id: "render.delete_service", resource_id: R1, rationale: why }, []).ok).toBe(false);
  });

  it("refuses duplicates, more than 2, extra fields and empty rationale", () => {
    const p = { actionId: "render.restart", resourceId: R1, rationale: why };
    expect(JSON.parse(checkProposal(options, { action_id: "render.restart", resource_id: R1, rationale: why }, [p]).content).error).toBe("DUPLICATE");
    const two = [p, { ...p, actionId: "render.redeploy" }];
    expect(JSON.parse(checkProposal(options, { action_id: "cloudflare.purge_cache", resource_id: R2, rationale: why }, two).content).error).toBe("LIMIT");
    expect(checkProposal(options, { action_id: "render.restart", resource_id: R1, rationale: why, params: { force: true } }, []).ok).toBe(false);
    expect(checkProposal(options, { action_id: "render.restart", resource_id: R1, rationale: "  " }, []).ok).toBe(false);
  });

  it("brief lists every option, and is empty without options", () => {
    expect(actionsBrief([])).toBe("");
    const b = actionsBrief(options);
    expect(b).toContain(`action_id=render.restart resource_id=${R1}`);
    expect(b.split("\n- ")).toHaveLength(4);
  });
});
