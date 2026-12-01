import { describe, expect, it } from "vitest";
import { settingsBody } from "./ai";

describe("Claude settings body", () => {
  it("accepts the screen's choices", () => {
    expect(settingsBody.safeParse({ model: "claude-sonnet-5-5", effort: "low", webSearch: false, maxSearches: 0, autoDiagnose: "critical", monthlyBudgetUsd: 10 }).success).toBe(true);
    expect(settingsBody.safeParse({ monthlyBudgetUsd: 2 }).success).toBe(true);
  });
  it("refuses unknown models, too many searches, a cap out of range and extra fields (like the key)", () => {
    expect(settingsBody.safeParse({ model: "gpt-5" }).success).toBe(false);
    expect(settingsBody.safeParse({ maxSearches: 9 }).success).toBe(false);
    expect(settingsBody.safeParse({ monthlyBudgetUsd: 0 }).success).toBe(false);
    expect(settingsBody.safeParse({ monthlyBudgetUsd: 10_000 }).success).toBe(false);
    expect(settingsBody.safeParse({ apiKey: "sk-ant-x" }).success).toBe(false);
  });
});
