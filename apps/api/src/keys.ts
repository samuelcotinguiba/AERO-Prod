/**
 * Stored-credential health, without ever printing a secret.
 *
 *   npm run keys:audit    # every envelope opens, is bound to its owner, and no secret sits in plain text anywhere
 *   npm run keys:rotate   # re-encrypt everything with MASTER_KEY (after moving the old key to MASTER_KEY_PREVIOUS)
 *
 * Output is only ✓/✗ and counts.
 */
import { eq, isNotNull, sql } from "drizzle-orm";
import { createDb, schema } from "@aero/db";
import { loadMasterKeys, openEnvelope, reencrypt, secretContext, type Envelope } from "@aero/crypto";

const { integrations, resources, aiSettings, calendarLinks } = schema;
const db = createDb();
const mode = process.argv[2] ?? "audit";
let problems = 0;
const line = (ok: boolean, text: string, fix?: string) => {
  if (!ok) problems++;
  console.log(`  ${ok ? "✓" : "✗"} ${text}${!ok && fix ? ` → ${fix}` : ""}`);
};

/** Every string inside a decrypted secret that is long enough to be worth hunting for. */
function secretStrings(value: unknown): string[] {
  if (typeof value === "string") return value.length >= 8 ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(secretStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(secretStrings);
  return [];
}

interface Sealed {
  where: string;
  envelope: Envelope;
  context: string;
  save: (e: Envelope) => Promise<unknown>;
}

async function collect(): Promise<Sealed[]> {
  const [ints, res, ai, cal] = await Promise.all([
    db
      .select({ id: integrations.id, org: integrations.organizationId, provider: integrations.provider, credentials: integrations.credentials, actionCredentials: integrations.actionCredentials })
      .from(integrations),
    db
      .select({ id: resources.id, org: resources.organizationId, meta: resources.meta })
      .from(resources)
      .where(sql`${resources.meta} ? 'headers' and ${resources.meta}->'headers' <> 'null'::jsonb`),
    db.select({ userId: aiSettings.userId, apiKey: aiSettings.apiKey }).from(aiSettings).where(isNotNull(aiSettings.apiKey)),
    db.select({ userId: calendarLinks.userId, token: calendarLinks.refreshToken }).from(calendarLinks),
  ]);
  return [
    ...ints.map((i) => ({
      where: `integração ${i.provider}`,
      envelope: i.credentials as Envelope,
      context: secretContext.integration(i.org, i.provider),
      save: (e: Envelope) => db.update(integrations).set({ credentials: e }).where(eq(integrations.id, i.id)),
    })),
    ...ints
      .filter((i) => i.actionCredentials)
      .map((i) => ({
        where: `chave de ações ${i.provider}`,
        envelope: i.actionCredentials as Envelope,
        context: secretContext.integrationAction(i.org, i.provider),
        save: (e: Envelope) => db.update(integrations).set({ actionCredentials: e }).where(eq(integrations.id, i.id)),
      })),
    ...res.map((r) => ({
      where: "cabeçalho do Uptime",
      envelope: (r.meta as { headers: Envelope }).headers,
      context: secretContext.uptimeHeaders(r.org),
      save: (e: Envelope) =>
        db
          .update(resources)
          .set({ meta: { ...(r.meta as object), headers: e } })
          .where(eq(resources.id, r.id)),
    })),
    ...ai.map((a) => ({
      where: "chave do Claude",
      envelope: a.apiKey as Envelope,
      context: secretContext.aiKey(a.userId),
      save: (e: Envelope) => db.update(aiSettings).set({ apiKey: e }).where(eq(aiSettings.userId, a.userId)),
    })),
    ...cal.map((c) => ({
      where: "acesso ao Google Agenda",
      envelope: c.token as Envelope,
      context: secretContext.calendar(c.userId),
      save: (e: Envelope) => db.update(calendarLinks).set({ refreshToken: e }).where(eq(calendarLinks.userId, c.userId)),
    })),
  ];
}

/** How many rows, in any text/json column of the app's tables, contain this exact string. */
async function plaintextHits(needle: string, columns: { table: string; column: string }[]): Promise<number> {
  let hits = 0;
  for (const c of columns) {
    const rows = (await db.execute(sql`select count(*)::int as n from ${sql.identifier(c.table)} where strpos(${sql.identifier(c.column)}::text, ${needle}) > 0`)) as unknown as { n: number }[];
    hits += rows[0]?.n ?? 0;
  }
  return hits;
}

const keys = (() => {
  try {
    return loadMasterKeys();
  } catch (e) {
    console.log(`✗ ${(e as Error).message}`);
    process.exit(1);
  }
})();

const items = await collect();

if (mode === "rotate") {
  let done = 0;
  const failed: string[] = [];
  for (const it of items) {
    try {
      await it.save(reencrypt(keys, it.envelope, it.context));
      done++;
    } catch {
      failed.push(it.where);
    }
  }
  console.log(`recifradas com a MASTER_KEY atual e amarradas ao dono: ${done} de ${items.length}`);
  if (failed.length) console.log(`✗ não abriram (${failed.length}): ${failed.join(", ")} → confira MASTER_KEY_PREVIOUS ou use Trocar chave na tela`);
  else if (keys.length > 1) console.log("✓ pronto: agora pode apagar MASTER_KEY_PREVIOUS do .env e reiniciar");
  process.exit(failed.length ? 1 : 0);
}

console.log("Chave-mestra");
line(true, "MASTER_KEY presente, 32 bytes, aleatória");
if (keys.length > 1) line(true, "MASTER_KEY_PREVIOUS presente (rotação em andamento: rode npm run keys:rotate)");

console.log(`Chaves guardadas (${items.length})`);
let opened = 0;
let onPrevious = 0;
let legacy = 0;
const secrets: string[] = [];
for (const it of items) {
  const shape = !!it.envelope && typeof it.envelope.wrappedKey === "string" && typeof it.envelope.data === "string" && (it.envelope.v === 1 || it.envelope.v === 2);
  if (!shape) {
    line(false, `${it.where}: não está em envelope cifrado`, "use Trocar chave para gravar de novo");
    continue;
  }
  try {
    const { value, keyIndex } = openEnvelope(keys, it.envelope, it.context);
    opened++;
    if (keyIndex > 0) onPrevious++;
    if (it.envelope.v === 1) legacy++;
    secrets.push(...secretStrings(value));
  } catch {
    line(false, `${it.where}: não abre com a chave-mestra (ou foi copiada de outra conta)`, "use Trocar chave na tela");
  }
}
line(opened === items.length, `${opened} de ${items.length} abrem com a chave-mestra, no contexto do dono`);
line(legacy === 0, `${items.length - legacy} amarradas ao dono (v2)${legacy ? `, ${legacy} no formato antigo` : ""}`, "rode npm run keys:rotate");
if (keys.length > 1) line(onPrevious === 0, `${onPrevious} ainda dependem da chave antiga`, "rode npm run keys:rotate");

console.log("Vazamento em texto puro");
const columns = (await db.execute(sql`
  select table_name as table, column_name as column from information_schema.columns
  where table_schema = 'public' and data_type in ('text', 'jsonb', 'json', 'character varying')`)) as unknown as { table: string; column: string }[];
let leaked = 0;
for (const s of [...new Set(secrets)]) if ((await plaintextHits(s, columns)) > 0) leaked++;
line(leaked === 0, `${new Set(secrets).size} segredos procurados em ${columns.length} colunas de texto: ${leaked} encontrados às claras`, "apague a linha com vazamento e troque a chave no provedor");
let keyLeak = 0;
for (const k of keys) keyLeak += await plaintextHits(k.toString("base64"), columns);
line(keyLeak === 0, "a chave-mestra não aparece no banco", "troque a MASTER_KEY (veja docs/conectores.md)");

console.log(problems ? `\n${problems} problema(s).` : "\nTudo certo.");
process.exit(problems ? 1 : 0);
