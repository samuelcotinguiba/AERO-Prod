import { describe, expect, it } from "vitest";
import { clientLabel } from "./mcp";

describe("clientLabel", () => {
  it("reads the MCP client's name and version from initialize, also inside a batch", () => {
    expect(clientLabel({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "claude-code", version: "2.1.3" } } })).toBe("claude-code 2.1.3");
    expect(clientLabel([{ method: "ping" }, { method: "initialize", params: { clientInfo: { name: "claude-ai" } } }])).toBe("claude-ai");
  });

  it("ignores other calls and strips anything odd", () => {
    expect(clientLabel({ method: "tools/call", params: {} })).toBeNull();
    expect(clientLabel(null)).toBeNull();
    expect(clientLabel({ method: "initialize", params: { clientInfo: { name: "<script>x</script>", version: "1" } } })).toBe("scriptx/script 1");
    expect(clientLabel({ method: "initialize", params: { clientInfo: { name: "a".repeat(200) } } })!.length).toBe(60);
  });
});
