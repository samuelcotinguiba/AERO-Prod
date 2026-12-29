#!/usr/bin/env node
/**
 * Compares .env with .env.example WITHOUT ever printing values.
 *
 *   npm run env:check   # lists missing and empty variable names
 *   npm run env:sync    # appends missing names to .env (with the example's non-secret default, or empty)
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const envPath = `${root}.env`;
const examplePath = `${root}.env.example`;

/** name → value, in file order; ignores comments and blank lines. */
const dupes = new Set();
function parse(text, track = false) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (!m) continue;
    if (track && out.has(m[1])) dupes.add(m[1]);
    out.set(m[1], m[2].trim()); // last one wins, like Node's --env-file
  }
  return out;
}

const example = parse(readFileSync(examplePath, "utf8"));
const env = existsSync(envPath) ? parse(readFileSync(envPath, "utf8"), true) : new Map();
const missing = [...example.keys()].filter((k) => !env.has(k));
const empty = [...env.entries()].filter(([, v]) => v === "").map(([k]) => k);
const extra = [...env.keys()].filter((k) => !example.has(k));

if (process.argv[2] === "sync") {
  if (missing.length) {
    // Group the appended names under the same headings as the example, keeping its comments.
    const lines = readFileSync(examplePath, "utf8").split(/\r?\n/);
    let block = [];
    const chunks = [];
    for (const line of lines) {
      const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
      if (m) {
        if (missing.includes(m[1])) chunks.push(...block, line);
        block = [];
      } else if (line.startsWith("#")) block.push(line);
      else block = [];
    }
    appendFileSync(envPath, `\n# ── Acrescentado por npm run env:sync ──\n${chunks.join("\n")}\n`, { mode: 0o600 });
    console.log(`acrescentadas ao .env (${missing.length}): ${missing.join(", ")}`);
  } else console.log("nada a acrescentar: o .env já tem todos os nomes do .env.example");
} else {
  if (missing.length) console.log(`faltam no .env (${missing.length}): ${missing.join(", ")}  → rode npm run env:sync`);
  console.log(empty.length ? `vazias (${empty.length}): ${empty.join(", ")}` : "nenhuma vazia");
  if (extra.length) console.log(`só no .env, não existem no modelo: ${extra.join(", ")}`);
  if (dupes.size) console.log(`ATENÇÃO, repetidas no .env (vale a ÚLTIMA): ${[...dupes].join(", ")}`);
  // Where DATABASE_URL points, without revealing it.
  const db = env.get("DATABASE_URL");
  if (db) {
    try {
      const h = new URL(db).hostname;
      const kind = h.endsWith("supabase.com") || h.endsWith("supabase.co") ? "Supabase" : h === "localhost" || h === "127.0.0.1" ? "Docker local" : "outro servidor";
      const local = kind === "Docker local";
      const ssl = local ? "sem TLS, normal no seu Mac" : env.get("DATABASE_CA_PATH") ? "TLS com certificado verificado" : "TLS obrigatório";
      // The region is part of the pooler host name (aws-0-sa-east-1.pooler…): not a secret.
      const region = /^aws-\d+-([a-z]+-[a-z]+-\d)\./.exec(h)?.[1];
      console.log(`banco: ${kind} (${ssl})${region ? ` · região ${region}${region === "sa-east-1" ? " (São Paulo)" : ""}` : ""}`);
      if (kind === "Supabase") {
        // Shape checks only: yes/no answers, never the user or password themselves.
        const u = new URL(db);
        const raw = db.slice(db.indexOf("://") + 3, db.lastIndexOf("@"));
        const rawPass = raw.includes(":") ? raw.slice(raw.indexOf(":") + 1) : "";
        const pooler = h.includes("pooler.supabase.com");
        const checks = [
          [pooler, "endereço do pooler (pooler.supabase.com)", "use a string de Connect → Session pooler"],
          [!pooler || /^postgres\.[a-z0-9]{15,}$/.test(decodeURIComponent(u.username)), "usuário no formato postgres.<código do projeto>", "no pooler o usuário é postgres.<código>, não só postgres"],
          [u.port === "5432" || u.port === "", "porta 5432 (Session pooler)", "6543 é o Transaction pooler; use 5432"],
          [rawPass.length > 0, "senha preenchida", "falta a senha entre ':' e '@'"],
          [!/YOUR-PASSWORD|\[|\]/i.test(rawPass), "sem [YOUR-PASSWORD] nem colchetes", "tire os colchetes e o texto de exemplo"],
          [!/[@#/?:&\s]/.test(rawPass) || /%[0-9A-F]{2}/i.test(rawPass), "senha sem caracteres que quebram o endereço", "troque a senha por letras e números (ou codifique @ # / ? : &)"],
          [u.pathname === "/postgres", "banco /postgres", "o nome do banco no Supabase é postgres"],
        ];
        for (const [ok, what, fix] of checks) console.log(`  ${ok ? "✓" : "✗"} ${what}${ok ? "" : ` → ${fix}`}`);
      }
    } catch {
      console.log("banco: DATABASE_URL não é uma URL válida");
    }
  }
}
