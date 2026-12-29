// Builds the Claude Desktop bridge (packages/mcp/src/bridge.ts) into one file the Aero web serves at
// /aero-mcp.mjs (Conta → Claude → Baixar a ponte). Runs before `next dev` and `next build`.
// Not minified on purpose: whoever downloads it can read what it does.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const started = Date.now();
await build({
  entryPoints: [`${root}packages/mcp/src/bridge.ts`],
  outfile: `${root}apps/web/public/aero-mcp.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  legalComments: "eof",
  logLevel: "warning",
  banner: {
    js: [
      "// Aero · ponte MCP para o Claude Desktop (gerado de packages/mcp/src/bridge.ts).",
      "// Uso: AERO_URL=https://seu-aero AERO_MCP_TOKEN=aero_mcp_… node aero-mcp.mjs",
      "// Não guarda dados nem regras: só repassa o que o servidor do Aero oferece.",
      'import { createRequire as __aeroRequire } from "node:module"; const require = __aeroRequire(import.meta.url);',
    ].join("\n"),
  },
});
console.log(`[mcp] ponte gerada em apps/web/public/aero-mcp.mjs (${Date.now() - started} ms)`);
