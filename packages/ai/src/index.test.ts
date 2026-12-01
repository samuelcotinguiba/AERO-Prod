import { describe, expect, it } from "vitest";
import { budgetState, checkApiKey, costOf, diagnosesFor, estimateAutoMonth, estimateDiagnosis, usd } from "./index";

describe("Claude costs", () => {
  it("cost from reported usage (official prices; cache reads cheap; searches US$ 0,01 each)", () => {
    expect(costOf("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 0 })).toBe(4);
    expect(costOf("claude-opus-5-5", { inputTokens: 0, outputTokens: 1_000_000 })).toBe(20);
    expect(costOf("claude-sonnet-5-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 })).toBe(0.1);
    expect(costOf("claude-haiku-5-5", { inputTokens: 0, outputTokens: 0, webSearches: 3 })).toBe(0.03);
  });

  it("estimate per diagnosis: Opus > Sonnet > Haiku, more effort costs more, no search is cheaper", () => {
    const base = { effort: "medium" as const, webSearch: true, maxSearches: 2 };
    const opus = estimateDiagnosis({ ...base, model: "claude-opus-5-5" });
    const sonnet = estimateDiagnosis({ ...base, model: "claude-sonnet-5-5" });
    const haiku = estimateDiagnosis({ ...base, model: "claude-haiku-5-5" });
    expect(opus).toBeGreaterThan(sonnet);
    expect(sonnet).toBeGreaterThan(haiku);
    expect(opus).toBeGreaterThan(0.05);
    expect(opus).toBeLessThan(0.25);
    expect(estimateDiagnosis({ ...base, model: "claude-opus-5-5", effort: "high" })).toBeGreaterThan(opus);
    expect(estimateDiagnosis({ ...base, model: "claude-opus-5-5", webSearch: false })).toBeLessThan(opus);
  });

  it("budget: diagnoses that fit, automatic month, warning at 80%, stop at the cap", () => {
    expect(diagnosesFor(5, 0.12)).toBe(41);
    expect(estimateAutoMonth(3, 0.12)).toBe(0.36);
    expect(budgetState(1, 5)).toBe("ok");
    expect(budgetState(4.2, 5)).toBe("warn");
    expect(budgetState(5, 5)).toBe("over");
  });

  it("API key: shape only, never an admin key; the hint shows only the last 4 characters", () => {
    expect(checkApiKey(" sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123 ")).toEqual({ ok: true, key: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123", hint: "sk-ant-…0123" });
    expect(checkApiKey("sk-ant-admin01-abcdefghijklmnopqrstuvwxyz").ok).toBe(false);
    expect(checkApiKey("sbp_123").ok).toBe(false);
    expect(checkApiKey("").ok).toBe(false);
  });

  it("money in Portuguese, never reading a fraction of a cent as free", () => {
    expect(usd(0.12)).toBe("US$ 0,12");
    expect(usd(0.004)).toBe("US$ 0,004");
    expect(usd(5)).toBe("US$ 5,00");
  });
});
