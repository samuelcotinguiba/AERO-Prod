#!/usr/bin/env node
/**
 * Creates the Web Push (VAPID) keys and writes them straight into .env, WITHOUT printing them.
 *
 *   npm run push:keys
 *
 * Only fills VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY when they are empty: replacing existing keys would
 * silently cut off every phone already subscribed (each would have to turn notifications on again).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import webpush from "web-push";

const envPath = fileURLToPath(new URL("../.env", import.meta.url));
if (!existsSync(envPath)) {
  console.log("✗ não achei o .env na raiz do projeto (copie o .env.example para .env primeiro)");
  process.exit(1);
}
let text = readFileSync(envPath, "utf8");
const value = (name) => (new RegExp(`^\\s*${name}\\s*=(.*)$`, "m").exec(text)?.[1] ?? "").trim();
if (value("VAPID_PUBLIC_KEY") && value("VAPID_PRIVATE_KEY")) {
  console.log("✓ as chaves de push já existem no .env: nada mudou");
  process.exit(0);
}
const keys = webpush.generateVAPIDKeys();
const set = (name, v) => {
  const re = new RegExp(`^\\s*${name}\\s*=.*$`, "m");
  text = re.test(text) ? text.replace(re, `${name}=${v}`) : `${text.replace(/\n?$/, "\n")}${name}=${v}\n`;
};
set("VAPID_PUBLIC_KEY", keys.publicKey);
set("VAPID_PRIVATE_KEY", keys.privateKey);
writeFileSync(envPath, text, { mode: 0o600 });
console.log("✓ chaves de push criadas e gravadas no .env (VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY)");
console.log("  Reinicie o npm run dev para a API e o worker lerem as chaves.");
if (!value("VAPID_SUBJECT")) console.log("  Opcional: preencha VAPID_SUBJECT com mailto:seu-email (contato exigido pelo padrão Web Push).");
