import { beforeAll, describe, expect, it } from "vitest";
import { calendarBody, makeState, readState } from "./calendar";

beforeAll(() => {
  process.env.BETTER_AUTH_SECRET ??= "test-secret-for-calendar-state-0123456789";
});

describe("OAuth state", () => {
  it("round-trips for the same browser (nonce cookie) and user", () => {
    expect(readState(makeState("user-1", "n1"), "n1")).toBe("user-1");
  });

  it("rejects another browser, a tampered state, and an expired one", () => {
    const s = makeState("user-1", "n1");
    expect(readState(s, "n2")).toBeNull();
    expect(readState(s, undefined)).toBeNull();
    const [b64, mac] = s.split(".");
    const forged = Buffer.from(Buffer.from(b64!, "base64url").toString().replace("user-1", "user-2")).toString("base64url");
    expect(readState(`${forged}.${mac}`, "n1")).toBeNull();
    expect(readState(makeState("user-1", "n1", Date.now() - 11 * 60_000), "n1")).toBeNull();
  });
});

describe("calendarBody", () => {
  it("accepts partial settings and nothing unknown", () => {
    expect(calendarBody.safeParse({ incidents: "warning" }).success).toBe(true);
    expect(calendarBody.safeParse({ siteIds: null }).success).toBe(true);
    expect(calendarBody.safeParse({ cards: "everything" }).success).toBe(false);
    expect(calendarBody.safeParse({ calendarId: "x" }).success).toBe(false);
  });
});
