import { describe, expect, it, vi } from "vitest";
import { forget, memo } from "./memo";

describe("memo", () => {
  it("reuses within the ttl, reloads after, and forgets by prefix", async () => {
    const load = vi.fn(async () => 1);
    await memo("uptime:a", 1000, load, 0);
    await memo("uptime:a", 1000, load, 500);
    expect(load).toHaveBeenCalledTimes(1);
    await memo("uptime:a", 1000, load, 1500);
    expect(load).toHaveBeenCalledTimes(2);
    forget("uptime:");
    await memo("uptime:a", 1000, load, 1600);
    expect(load).toHaveBeenCalledTimes(3);
  });
  it("does not remember failures", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(2);
    await expect(memo("k", 1000, load, 0)).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    await expect(memo("k", 1000, load, 1)).resolves.toBe(2);
  });
});
