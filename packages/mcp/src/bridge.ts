/**
 * aero-mcp bridge (Parte 6d): a local stdio MCP server that relays everything to the Aero API's /api/mcp,
 * for clients that only start local commands (Claude Desktop). It holds no data and no rules of its own:
 * tools, prompts, completions and the instructions come from the Aero server, so the guarantees stay there,
 * and a new tool on the server reaches Claude Desktop without a new bridge.
 *
 * Two ways to run it (both need only Node 18+ and the token):
 *   - the single file downloaded from Aero (Conta → Claude): AERO_URL=… AERO_MCP_TOKEN=… node aero-mcp.mjs
 *   - from the repository: node packages/mcp/src/bridge.ts (Node 22.18+ strips the types)
 * The single file is built by `npm run mcp:bridge` (scripts/build-bridge.mjs), before the web's dev and build.
 *
 * Only imports the SDK (no workspace code). Logs go to stderr: stdout is the MCP channel.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, CompleteRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

export const BRIDGE_VERSION = "1.1.0";
const log = (m: string) => process.stderr.write(`[aero-mcp] ${m}\n`);

/** Plain-language reason for a failure talking to Aero (never the token). */
export function bridgeProblem(e: unknown, base: string): string {
  const msg = String((e as Error)?.message ?? e);
  if (/\b401\b|invalid_token|inválido|revogado|expirou/i.test(msg)) return "O Aero recusou o token (revogado, expirado ou errado). Crie outro em Conta → Claude e troque na configuração.";
  if (/\b429\b/.test(msg)) return "Muitas chamadas seguidas ao Aero. Espere 1 minuto.";
  if (/só pela chave de API/i.test(msg)) return "No Aero, você escolheu usar o Claude só pela chave de API. Para usar por aqui, mude em Conta → Claude → Como você usa o Claude.";
  if (/\b403\b/.test(msg)) return "O Aero recusou o pedido (origem não permitida).";
  if (/ECONNREFUSED|ENOTFOUND|fetch failed|EAI_AGAIN|ETIMEDOUT/i.test(msg)) return `Não consegui falar com ${base}. O Aero está no ar e o endereço está certo?`;
  return `Falha ao falar com o Aero: ${msg.slice(0, 200)}`;
}

/** Checks the settings before connecting. */
export function checkEnv(env: NodeJS.ProcessEnv): { base: string; token: string } {
  const base = (env.AERO_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.AERO_MCP_TOKEN ?? "").trim();
  if (!/^https?:\/\/[^/\s]+/.test(base)) throw new Error("Defina AERO_URL com o endereço do Aero (ex.: https://seu-aero.duckdns.org).");
  if (!/^aero_mcp_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Defina AERO_MCP_TOKEN com o token criado em Conta → Claude (começa com aero_mcp_).");
  if (base.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base)) throw new Error("Use https:// (o token não pode viajar sem criptografia fora do seu computador).");
  return { base, token };
}

export async function startBridge(env: NodeJS.ProcessEnv = process.env) {
  const { base, token } = checkEnv(env);
  const client = new Client({ name: "aero-bridge", version: BRIDGE_VERSION });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  } catch (e) {
    throw new Error(bridgeProblem(e, base));
  }

  // Offer exactly what the Aero server offers.
  const caps = client.getServerCapabilities() ?? {};
  const server = new Server(client.getServerVersion() ?? { name: "aero", version: "1.0.0" }, {
    capabilities: { ...(caps.tools ? { tools: {} } : {}), ...(caps.prompts ? { prompts: {} } : {}), ...(caps.completions ? { completions: {} } : {}) },
    instructions: client.getInstructions(),
  });
  async function relay<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw new Error(bridgeProblem(e, base));
    }
  }
  if (caps.tools) {
    server.setRequestHandler(ListToolsRequestSchema, (req) => relay(() => client.listTools(req.params)));
    // A tool failure becomes an answer Claude can read (e.g. the token was revoked mid-conversation).
    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      try {
        return (await client.callTool(req.params)) as never;
      } catch (e) {
        return { content: [{ type: "text" as const, text: JSON.stringify({ error: "AERO_UNAVAILABLE", message: bridgeProblem(e, base) }) }], isError: true };
      }
    });
  }
  if (caps.prompts) {
    server.setRequestHandler(ListPromptsRequestSchema, (req) => relay(() => client.listPrompts(req.params)));
    server.setRequestHandler(GetPromptRequestSchema, (req) => relay(() => client.getPrompt(req.params)));
  }
  if (caps.completions) server.setRequestHandler(CompleteRequestSchema, (req) => relay(() => client.complete(req.params)));
  await server.connect(new StdioServerTransport());
  log(`conectado a ${base} (ponte ${BRIDGE_VERSION})`);
  return { client, server };
}

/** Run directly (node bridge.ts / node aero-mcp.mjs), not when imported by tests. */
if (/(?:bridge\.ts|aero-mcp\.m?js)$/.test(process.argv[1] ?? "")) {
  startBridge().catch((e) => {
    log((e as Error).message);
    process.exit(1);
  });
}
