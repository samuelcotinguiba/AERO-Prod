#!/usr/bin/env node
/**
 * Builds the production env files for the two Oracle VMs, WITHOUT printing any value:
 *   deploy/app/.env  → VM do app (web, API, worker)
 *   deploy/db/.env   → VM do banco
 *
 *   npm run deploy:env
 *
 * Copies from your local .env what must stay the same in production (MASTER_KEY: without it the cloud
 * keys saved in the database don't open; BETTER_AUTH_SECRET, VAPID, Google/GitHub login, Claude) and
 * asks for what is new (DuckDNS, the database VM's private IP, Gmail). Generates the database password.
 * Run it again to change an answer: existing values are offered as the default (shown masked).
 * Both files are git-ignored (.env) and written with mode 600.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
// Only for testing this script with fake values: read/write other files instead of the real ones.
const T = process.env.DEPLOY_ENV_TEST_DIR;
const parse = (path) => {
  const out = new Map();
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (m) out.set(m[1], m[2].trim());
  }
  return out;
};
const local = parse(T ? `${T}/local.vars` : `${root}.env`);
const appPath = T ? `${T}/app.vars` : `${root}deploy/app/.env`;
const dbPath = T ? `${T}/db.vars` : `${root}deploy/db/.env`;
const prevApp = parse(appPath);
const prevDb = parse(dbPath);

const tty = !!process.stdin.isTTY;
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: tty });
// Lines are queued: pasted (or piped) answers that arrive before their question are not lost.
const lines = [];
const waiting = [];
rl.on("line", (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
rl.on("close", () => waiting.splice(0).forEach((w) => w("")));
const nextLine = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((r) => waiting.push(r)));
let hidden = false;
if (tty) {
  const write = rl._writeToOutput.bind(rl);
  rl._writeToOutput = (s) => (hidden ? undefined : write(s)); // nothing echoes while a secret is typed
}

/** Asks one value; `secret` hides the typing. Enter keeps the previous value. */
async function ask(question, { secret = false, previous = "", check } = {}) {
  const hint = previous ? (secret ? " [Enter mantém o atual]" : ` [${previous}]`) : "";
  for (;;) {
    process.stdout.write(`${question}${hint}: `);
    hidden = secret;
    const answer = await nextLine();
    hidden = false;
    if (secret || !tty) process.stdout.write("\n");
    const v = answer.trim() || previous;
    const err = check?.(v);
    if (!err) return v;
    console.log(`  ${err}`);
    if (!tty && !lines.length && rl.closed) process.exit(1);
  }
}

console.log("Arquivos de produção do Aero (Oracle). Nenhum valor é mostrado.\n");
if (!local.get("MASTER_KEY")) {
  console.log("Seu .env local não tem MASTER_KEY: sem a mesma chave, as integrações copiadas do banco não abrem. Pare e confira o .env.");
  process.exit(1);
}

const sub = await ask("Subdomínio do DuckDNS (só o nome, ex.: aero-samuel)", {
  previous: prevApp.get("DUCKDNS_SUBDOMAIN") ?? "",
  check: (v) => (/^[a-z0-9-]{1,63}$/.test(v) ? null : "Use só letras minúsculas, números e hífen."),
});
const duckToken = await ask("Token do DuckDNS (aparece no topo de duckdns.org depois do login)", {
  secret: true,
  previous: prevApp.get("DUCKDNS_TOKEN") ?? "",
  check: (v) => (/^[0-9a-f-]{36}$/i.test(v) ? null : "O token tem 36 caracteres, como 1a2b3c4d-…"),
});
const dbIp = await ask("IP PRIVADO da VM do banco (página da instância → Primary VNIC → Private IPv4, ex.: 10.0.0.12)", {
  previous: prevApp.get("DATABASE_URL") ? new URL(prevApp.get("DATABASE_URL")).hostname : "",
  check: (v) => (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v) ? null : "É um endereço 10.x.x.x (o privado, não o público)."),
});
const gmail = await ask("Gmail que envia os e-mails do Aero (ex.: aero.alertas@gmail.com)", {
  previous: prevApp.get("SMTP_USER") ?? "",
  check: (v) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? null : "Digite um e-mail."),
});
const gmailPass = await ask("Senha de app desse Gmail (16 letras, de myaccount.google.com/apppasswords)", {
  secret: true,
  previous: prevApp.get("SMTP_PASS") ?? "",
  check: (v) => (v.replace(/\s+/g, "").length === 16 ? null : "A senha de app tem 16 letras (os espaços não contam)."),
});
const par = await ask("URL pré-autenticada do bucket de backup (Enter para deixar para depois)", {
  secret: true,
  previous: prevDb.get("BACKUP_PAR_URL") ?? "",
});
rl.close();

const host = `${sub}.duckdns.org`;
const url = `https://${host}`;
const dbPassword = prevDb.get("POSTGRES_PASSWORD") || randomBytes(24).toString("hex");

/** Same in production as today: copied from the local .env when present. */
const KEEP = [
  "MASTER_KEY",
  "MASTER_KEY_PREVIOUS",
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "AI_MONTHLY_BUDGET_USD",
  "RATE_LIMIT_LOGIN_PER_MIN",
  "RATE_LIMIT_API_PER_MIN",
];
const app = [
  ["# Gerado por npm run deploy:env. Fica só na VM do app (~/aero/deploy/app/.env)."],
  ["AERO_HOST", host],
  ["BETTER_AUTH_URL", url],
  ["WEB_ORIGIN", url],
  ["DUCKDNS_SUBDOMAIN", sub],
  ["DUCKDNS_TOKEN", duckToken],
  ["DATABASE_URL", `postgres://aero:${dbPassword}@${dbIp}:5432/aero?sslmode=require`],
  ["DB_POOL_MAX", "10"],
  ["SMTP_HOST", "smtp.gmail.com"],
  ["SMTP_PORT", "465"],
  ["SMTP_USER", gmail],
  ["SMTP_PASS", gmailPass.replace(/\s+/g, "")],
  ["EMAIL_FROM", `Aero <${gmail}>`],
  ["LOG_LEVEL", "info"],
  ...KEEP.map((k) => [k, local.get(k) ?? ""]),
];
const db = [
  ["# Gerado por npm run deploy:env. Fica só na VM do banco (~/aero-db/.env)."],
  ["POSTGRES_PASSWORD", dbPassword],
  ["BACKUP_PAR_URL", par],
];
const write = (path, rows) => writeFileSync(path, rows.map((r) => (r.length === 1 ? r[0] : `${r[0]}=${r[1]}`)).join("\n") + "\n", { mode: 0o600 });
write(appPath, app);
write(dbPath, db);

const empty = app.filter((r) => r.length === 2 && !r[1]).map((r) => r[0]);
console.log(`\nGravados: deploy/app/.env (${app.length - 1} nomes) e deploy/db/.env (${db.length - 1} nomes).`);
console.log(`Endereço do Aero: ${url}`);
if (empty.length) console.log(`Vazios (opcionais, ficam desligados): ${empty.join(", ")}`);
if (!par) console.log("Sem URL de backup: o backup diário fica só na VM do banco até você preencher.");
console.log("\nPróximo passo (docs/deploy-oracle.md): copiar cada arquivo para a sua VM com scp.");
