import { describe, expect, it } from "vitest";
import { can, checkInvite, effectivePermissions, sitesWhere, type Actor } from "./index";

const owner: Actor = { isOrgOwner: true, sites: {} };
const joao: Actor = { sites: { loja: { role: "operator" } } };
const ana: Actor = { sites: { blog: { role: "viewer", grants: ["costs.view"] } } };

describe("effective permissions", () => {
  it("roles stack: operator includes viewer", () => {
    const p = effectivePermissions({ role: "operator" });
    expect(p.has("incidents.view")).toBe(true);
    expect(p.has("incidents.manage")).toBe(true);
    expect(p.has("claude.approve")).toBe(false);
  });

  it("grants add and revokes remove", () => {
    const p = effectivePermissions({ role: "viewer", grants: ["costs.view"], revokes: ["incidents.comment"] });
    expect(p.has("costs.view")).toBe(true);
    expect(p.has("incidents.comment")).toBe(false);
  });

  it("role-only permissions cannot be granted", () => {
    expect(effectivePermissions({ role: "viewer", grants: ["site.manage"] }).has("site.manage")).toBe(false);
  });

  it("revoking site.view removes everything", () => {
    expect(effectivePermissions({ role: "owner", revokes: ["site.view"] }).size).toBe(0);
  });
});

describe("developer role", () => {
  it("builds on operator and adds board, code and logs", () => {
    const p = effectivePermissions({ role: "developer" });
    for (const x of ["incidents.manage", "board.edit", "board.move", "code.view", "logs.view"] as const) expect(p.has(x)).toBe(true);
  });

  it("keeps deploy, env names, board admin and money opt-in", () => {
    const p = effectivePermissions({ role: "developer" });
    for (const x of ["deploy.trigger", "env.view", "board.manage", "costs.view", "claude.approve"] as const) expect(p.has(x)).toBe(false);
    expect(effectivePermissions({ role: "developer", grants: ["deploy.trigger"] }).has("deploy.trigger")).toBe(true);
  });

  it("operators can see the board but not change it", () => {
    const p = effectivePermissions({ role: "operator" });
    expect(p.has("board.view")).toBe(true);
    expect(p.has("board.edit")).toBe(false);
  });
});

describe("site scoping", () => {
  it("a member only sees their own sites", () => {
    expect(can(joao, "loja", "incidents.view")).toBe(true);
    expect(can(joao, "blog", "incidents.view")).toBe(false);
    expect(sitesWhere(ana, "notifications.receive", ["loja", "blog", "saas"])).toEqual(["blog"]);
  });

  it("org owner can do everything everywhere", () => {
    expect(can(owner, "anything", "integrations.manage")).toBe(true);
  });
});

describe("invites", () => {
  it("requires members.invite", () => {
    expect(checkInvite(joao, "loja", { role: "viewer" }).ok).toBe(false);
  });

  it("blocks privilege escalation", () => {
    const lead: Actor = { sites: { loja: { role: "operator", grants: ["members.invite"] } } };
    expect(checkInvite(lead, "loja", { role: "viewer" }).ok).toBe(true);
    const r = checkInvite(lead, "loja", { role: "viewer", grants: ["costs.view"] });
    expect(r.ok).toBe(false);
  });

  it("only owners create owners", () => {
    const lead: Actor = { sites: { loja: { role: "operator", grants: ["members.invite"] } } };
    expect(checkInvite(lead, "loja", { role: "owner" }).ok).toBe(false);
    expect(checkInvite(owner, "loja", { role: "owner" }).ok).toBe(true);
  });
});
