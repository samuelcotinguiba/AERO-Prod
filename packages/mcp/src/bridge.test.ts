import { describe, expect, it } from "vitest";
import { bridgeProblem, checkEnv } from "./bridge";

const TOKEN = `aero_mcp_${"A".repeat(43)}`;

describe("bridge settings", () => {
  it("accepts https anywhere and http only on this computer", () => {
    expect(checkEnv({ AERO_URL: "https://aero.duckdns.org/", AERO_MCP_TOKEN: TOKEN })).toEqual({ base: "https://aero.duckdns.org", token: TOKEN });
    expect(checkEnv({ AERO_URL: "http://localhost:3000", AERO_MCP_TOKEN: ` ${TOKEN} ` }).token).toBe(TOKEN);
    expect(() => checkEnv({ AERO_URL: "http://aero.duckdns.org", AERO_MCP_TOKEN: TOKEN })).toThrow(/https/);
    expect(() => checkEnv({ AERO_URL: "http://localhost.evil.com", AERO_MCP_TOKEN: TOKEN })).toThrow(/https/);
  });

  it("refuses a missing address or a token that is not an Aero token", () => {
    expect(() => checkEnv({ AERO_MCP_TOKEN: TOKEN })).toThrow(/AERO_URL/);
    expect(() => checkEnv({ AERO_URL: "https://a.b", AERO_MCP_TOKEN: "sk-ant-123" })).toThrow(/AERO_MCP_TOKEN/);
  });

  it("explains failures in plain words, never echoing the token", () => {
    expect(bridgeProblem(new Error("Error POSTing to endpoint (HTTP 401): Token do Aero inválido"), "https://a.b")).toMatch(/recusou o token/);
    expect(bridgeProblem(new Error("HTTP 403: O Aero está configurado para usar o Claude só pela chave de API."), "https://a.b")).toMatch(/mude em Conta → Claude/);
    expect(bridgeProblem(new Error("HTTP 429"), "https://a.b")).toMatch(/1 minuto/);
    expect(bridgeProblem(new Error("fetch failed"), "https://a.b")).toMatch(/Não consegui falar com https:\/\/a\.b/);
  });
});
