import { describe, expect, it } from "vitest";
import { actionOut, decisionBlock } from "./actions";

const now = new Date("2026-12-08T15:00:00Z");
const later = new Date("2026-12-08T16:00:00Z");
const base = { canApprove: true, status: "proposed", expiresAt: later, now, approving: true, hasCredential: true, allowed: true };

describe("decisionBlock", () => {
  it("lets someone with claude.approve decide a pending, unexpired proposal", () => {
    expect(decisionBlock(base)).toBeNull();
    expect(decisionBlock({ ...base, approving: false })).toBeNull();
  });

  it("without claude.approve: 403, even to reject", () => {
    expect(decisionBlock({ ...base, canApprove: false })?.status).toBe(403);
    expect(decisionBlock({ ...base, canApprove: false, approving: false })?.status).toBe(403);
  });

  it("decided or expired proposals can't be decided again", () => {
    for (const status of ["approved", "rejected", "running", "succeeded", "failed", "expired"]) expect(decisionBlock({ ...base, status })?.code).toBe("DECIDED");
    expect(decisionBlock({ ...base, expiresAt: now })?.code).toBe("EXPIRED");
  });

  it("approving needs the write key still saved and the action still on; rejecting doesn't", () => {
    expect(decisionBlock({ ...base, hasCredential: false })?.code).toBe("NO_CREDENTIAL");
    expect(decisionBlock({ ...base, allowed: false })?.code).toBe("NOT_ALLOWED");
    expect(decisionBlock({ ...base, hasCredential: false, allowed: false, approving: false })).toBeNull();
  });
});

describe("actionOut", () => {
  const row = {
    id: "a1",
    organizationId: "o",
    sessionId: null,
    integrationId: "i",
    actionId: "render.restart",
    params: {},
    rationale: "Caiu.",
    status: "proposed" as const,
    decidedBy: null,
    decidedAt: null,
    result: null,
    createdAt: now,
    incidentId: "inc",
    diagnosisId: null,
    resourceId: "r",
    siteId: "s",
    proposedBy: "u",
    expiresAt: later,
    startedAt: null,
    finishedAt: null,
    notifiedAt: null,
  };

  it("labels in pt-BR and says whether it still waits", () => {
    const o = actionOut(row, "api-loja", null, now);
    expect(o).toMatchObject({ label: "Reiniciar o serviço", provider: "render", resource: "api-loja", statusLabel: "aguardando aprovação", open: true });
    expect(actionOut(row, "api-loja", null, later).open).toBe(false);
  });

  it("shows the message only on success and the error only on failure", () => {
    expect(actionOut({ ...row, status: "succeeded", result: { message: "ok", error: "x" } }, "a", "Ana", now)).toMatchObject({ message: "ok", error: null, decidedBy: "Ana" });
    expect(actionOut({ ...row, status: "failed", result: { error: "sem permissão" } }, null, null, now)).toMatchObject({ message: null, error: "sem permissão", resource: "recurso removido" });
  });
});
