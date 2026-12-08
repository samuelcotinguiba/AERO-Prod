import { describe, expect, it } from "vitest";
import { approvalRecipients, buildDigest, pushRecipients, shouldPush, type Person, type SiteStats } from "./index";

const ORG = "org-samuel";
const loja = { siteId: "loja", organizationId: ORG };
const blog = { siteId: "blog", organizationId: ORG };

const samuel: Person = { userId: "samuel", ownsOrgOf: new Set([ORG]), memberships: {}, prefs: {} };
const joao: Person = { userId: "joao", ownsOrgOf: new Set(), memberships: { loja: { role: "operator" } }, prefs: {} };
const ana: Person = {
  userId: "ana",
  ownsOrgOf: new Set(),
  memberships: { blog: { role: "viewer" } },
  prefs: { blog: { push: true, minSeverity: "critical", emailDigest: "daily" } },
};
const muted: Person = { userId: "muted", ownsOrgOf: new Set(), memberships: { loja: { role: "viewer", revokes: ["notifications.receive"] } }, prefs: {} };

describe("push routing", () => {
  it("only people with access to the incident's site are notified", () => {
    expect(pushRecipients([samuel, joao, ana], { severity: "critical", sites: [loja] })).toEqual(["samuel", "joao"]);
  });

  it("respects the minimum severity per site", () => {
    expect(shouldPush(ana, { severity: "warning", sites: [blog] })).toBe(false);
    expect(shouldPush(ana, { severity: "critical", sites: [blog] })).toBe(true);
    // default minimum is "warning": info stays quiet
    expect(shouldPush(joao, { severity: "info", sites: [loja] })).toBe(false);
  });

  it("respects a revoked notification permission and push switched off", () => {
    expect(shouldPush(muted, { severity: "critical", sites: [loja] })).toBe(false);
    const off: Person = { ...joao, prefs: { loja: { push: false, minSeverity: "info", emailDigest: "off" } } };
    expect(shouldPush(off, { severity: "critical", sites: [loja] })).toBe(false);
  });

  it("a resource in two sites notifies a person once", () => {
    expect(pushRecipients([samuel], { severity: "critical", sites: [loja, blog] })).toEqual(["samuel"]);
  });
});

describe("Claude sugere (approval push)", () => {
  it("goes only to who may approve on that site, with push on", () => {
    const approver: Person = { userId: "bia", ownsOrgOf: new Set(), memberships: { loja: { role: "operator", grants: ["claude.approve"] } }, prefs: {} };
    const silent: Person = { ...approver, userId: "cal", prefs: { loja: { push: false, minSeverity: "info", emailDigest: "off" } } };
    // joao is an operator without claude.approve; ana is on another site.
    expect(approvalRecipients([samuel, joao, ana, approver, silent], loja)).toEqual(["samuel", "bia"]);
  });

  it("a high minimum severity does not hide the question", () => {
    const strict: Person = { userId: "dan", ownsOrgOf: new Set([ORG]), memberships: {}, prefs: { loja: { push: true, minSeverity: "critical", emailDigest: "off" } } };
    expect(approvalRecipients([strict], loja)).toEqual(["dan"]);
  });
});

describe("digest", () => {
  const stats: SiteStats[] = [
    { ...loja, name: "Loja do João", uptime: 99.82, incidentsOpened: 2, incidentsResolved: 5, worst: { title: "CPU alta", severity: "warning" }, cost: { amountUsd: 120, budgetUsd: 200 } },
    { ...blog, name: "Blog da Ana", uptime: 100, incidentsOpened: 0, incidentsResolved: 1 },
  ];

  it("includes only the person's sites and frequency", () => {
    const d = buildDigest({ ...joao, name: "João" }, "weekly", stats)!;
    expect(d.siteCount).toBe(1);
    expect(d.text).toContain("Loja do João");
    expect(d.text).not.toContain("Blog da Ana");
    expect(buildDigest({ ...joao, name: "João" }, "daily", stats)).toBeNull();
  });

  it("hides costs without costs.view and shows them with it", () => {
    expect(buildDigest({ ...joao, name: "João" }, "weekly", stats)!.text).not.toContain("custo");
    const withCosts: Person = { ...joao, memberships: { loja: { role: "operator", grants: ["costs.view"] } } };
    expect(buildDigest({ ...withCosts, name: "João" }, "weekly", stats)!.text).toContain("60% do orçamento");
  });

  it("org owner gets every site in their default frequency", () => {
    expect(buildDigest({ ...samuel, name: "Samuel" }, "weekly", stats)!.siteCount).toBe(2);
  });
});
