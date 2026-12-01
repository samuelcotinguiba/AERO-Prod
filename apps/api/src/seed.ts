/**
 * Dados de teste no banco (dev). Recria os sites "Loja do João", "Blog da Ana" e "Meu SaaS"
 * na organização da conta SEED_EMAIL (padrão teste@aero.local), com pessoas, convites, quadros,
 * cartões e dois endereços do Uptime. Se a conta não existir, cria com SEED_PASSWORD (e-mail já
 * confirmado). Pode rodar quantas vezes quiser: apaga e recria só esses sites.
 *
 *   npm run db:seed
 *
 * João e Ana entram com a senha SEED_PASSWORD (padrão Teste-Aero-123!) para testar o "ver como".
 */
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { DEFAULT_COLUMNS, makePrefix, rebalance } from "@aero/board";
import { encryptSecret, loadMasterKeys, secretContext } from "@aero/crypto";
import { createDb, schema } from "@aero/db";

const { organization, integrations, user, account, member, sites, resources, siteResources, siteMembers, siteInvitations, notificationPrefs, boards, boardColumns, boardLabels, cards, cardAssignees, cardLinks } = schema;

if (process.env.NODE_ENV === "production") throw new Error("seed é só para desenvolvimento");

const db = createDb();
const OWNER_EMAIL = process.env.SEED_EMAIL ?? "teste@aero.local";
const PASSWORD = process.env.SEED_PASSWORD ?? "Teste-Aero-123!";
const day = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * day);

const hash = await hashPassword(PASSWORD);

/* ── conta dona: usa a existente ou cria (com a organização "Pessoal", como no cadastro) ── */
let [owner] = await db.select().from(user).where(eq(user.email, OWNER_EMAIL));
if (!owner) {
  const id = randomUUID();
  [owner] = await db.insert(user).values({ id, name: "Conta de teste", email: OWNER_EMAIL, emailVerified: true }).returning();
  await db.insert(account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: hash });
  const orgId = randomUUID();
  await db.insert(organization).values({ id: orgId, name: "Pessoal", slug: `pessoal-${id.slice(0, 8)}` });
  await db.insert(member).values({ id: randomUUID(), organizationId: orgId, userId: id, role: "owner" });
  console.log(`conta ${OWNER_EMAIL} criada (senha: SEED_PASSWORD)`);
}
const [org] = await db.select({ id: member.organizationId }).from(member).where(and(eq(member.userId, owner!.id), eq(member.role, "owner")));
if (!org) throw new Error(`${OWNER_EMAIL} não tem organização própria.`);

/* ── pessoas fictícias (podem entrar com a senha de teste) ── */
async function person(name: string, email: string) {
  const [found] = await db.select().from(user).where(eq(user.email, email));
  if (found) return found.id;
  const id = randomUUID();
  await db.insert(user).values({ id, name, email, emailVerified: true });
  await db.insert(account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: hash });
  return id;
}
const joao = await person("João Pereira", "joao@exemplo.com");
const ana = await person("Ana Lima", "ana@exemplo.com");
const bruno = await person("Bruno Alves", "bruno@exemplo.com");

/* ── recria os três sites ── */
const SLUGS = ["loja", "blog", "saas"];
const old = await db.select({ id: sites.id }).from(sites).where(and(eq(sites.organizationId, org.id), inArray(sites.slug, SLUGS)));
if (old.length) {
  // Endpoints belong to the organization; remove the ones of these sites so they stop being checked.
  const linked = await db.select({ id: siteResources.resourceId }).from(siteResources).where(inArray(siteResources.siteId, old.map((s) => s.id)));
  if (linked.length) await db.delete(resources).where(inArray(resources.id, linked.map((r) => r.id)));
  await db.delete(sites).where(inArray(sites.id, old.map((s) => s.id)));
}

type CardSeed = {
  n: number;
  col: number;
  title: string;
  labels?: string[];
  priority?: "low" | "medium" | "high" | "urgent";
  due?: number;
  who?: string[];
  description?: string;
  claude?: boolean;
  checklist?: { text: string; done: boolean }[];
  link?: { kind: "branch" | "pull_request"; title: string };
};

const LABELS = [
  { name: "front", color: "mint" },
  { name: "infra", color: "teal" },
  { name: "bug", color: "ember" },
  { name: "melhoria", color: "lime" },
];

async function site(slug: string, name: string, url: string | null, people: { userId: string; role: "developer" | "operator" | "viewer"; grants?: string[]; revokes?: string[] }[], cardSeeds: CardSeed[]) {
  const [s] = await db.insert(sites).values({ organizationId: org!.id, name, slug, url, createdBy: owner!.id }).returning();
  const siteId = s!.id;
  if (people.length)
    await db.insert(siteMembers).values(people.map((p) => ({ siteId, userId: p.userId, role: p.role, grants: p.grants ?? [], revokes: p.revokes ?? [], invitedBy: owner!.id })));

  const [board] = await db.insert(boards).values({ siteId, prefix: makePrefix(name), nextNumber: Math.max(...cardSeeds.map((c) => c.n)) + 1 }).returning();
  const positions = rebalance(DEFAULT_COLUMNS.length);
  const cols = await db
    .insert(boardColumns)
    .values(DEFAULT_COLUMNS.map((c, i) => ({ boardId: board!.id, name: c.name, kind: c.kind, wipLimit: c.wipLimit, position: positions[i]! })))
    .returning();
  cols.sort((a, b) => a.position - b.position);
  const labels = await db.insert(boardLabels).values(LABELS.map((l) => ({ boardId: board!.id, ...l }))).returning();
  const labelId = (n: string) => labels.find((l) => l.name === n)!.id;

  const perColumn = new Map<number, number>();
  for (const c of cardSeeds) {
    const pos = (perColumn.get(c.col) ?? 0) + 1024;
    perColumn.set(c.col, pos);
    const [card] = await db
      .insert(cards)
      .values({
        boardId: board!.id,
        columnId: cols[c.col]!.id,
        number: c.n,
        title: c.title,
        description: c.description ?? "",
        priority: c.priority ?? "medium",
        dueAt: c.due !== undefined ? at(c.due) : null,
        position: pos,
        labelIds: (c.labels ?? []).map(labelId),
        checklist: (c.checklist ?? []).map((i) => ({ id: randomUUID(), ...i })),
        createdBy: c.claude ? null : owner!.id,
        createdByClaude: c.claude ?? false,
      })
      .returning();
    if (c.who?.length) await db.insert(cardAssignees).values(c.who.map((userId) => ({ cardId: card!.id, userId })));
    if (c.link)
      await db.insert(cardLinks).values({ cardId: card!.id, kind: c.link.kind, provider: "github", externalId: `${slug}-${c.n}`, url: "#", title: c.link.title, state: "open" });
  }
  return siteId;
}

const me = owner!.id;
const loja = await site(
  "loja",
  "Loja do João",
  "https://lojadojoao.com.br",
  [
    { userId: joao, role: "operator", grants: ["costs.view"] },
    { userId: ana, role: "viewer", revokes: ["incidents.comment"] },
    { userId: bruno, role: "developer" },
  ],
  [
    { n: 1, col: 0, title: "Página de rastreio de pedido", labels: ["front", "melhoria"], priority: "low" },
    { n: 2, col: 0, title: "Trocar imagens por WebP/AVIF", labels: ["front"], priority: "low" },
    { n: 3, col: 1, title: "Cache na rota /api/catalog", labels: ["infra"], priority: "high", who: [bruno], due: 2, description: "Diminuir a carga no Postgres nos picos.\n\n- TTL de 60 s\n- invalidar quando o estoque muda" },
    { n: 4, col: 1, title: "Checkout: validar CEP antes do frete", labels: ["front", "bug"], who: [joao] },
    { n: 6, col: 2, title: "Menu mobile com busca", labels: ["front"], who: [joao, bruno], due: -1, link: { kind: "branch", title: "loja-6-menu-mobile" } },
    { n: 7, col: 3, title: "Banner de frete grátis", labels: ["front", "melhoria"], who: [joao], link: { kind: "pull_request", title: "Banner de frete grátis" } },
    { n: 8, col: 4, title: "Configurar domínio no Cloudflare", labels: ["infra"], who: [me], checklist: [{ text: "DNS", done: true }, { text: "SSL", done: true }] },
  ],
);
const blog = await site("blog", "Blog da Ana", "https://blogdaana.dev", [{ userId: ana, role: "viewer" }], [
  { n: 1, col: 0, title: "Newsletter semanal", labels: ["melhoria"], priority: "low" },
  { n: 2, col: 1, title: "Renovar SSL de status.seudominio.dev", labels: ["infra"], priority: "high", due: 3, who: [me] },
  {
    n: 5,
    col: 2,
    title: "Corrigir: cluster analytics sem métricas",
    labels: ["infra", "bug"],
    priority: "urgent",
    claude: true,
    who: [me],
    description: "Criado pelo Claude a partir do INC-142 (cluster parou de enviar métricas).\n\nProvável causa: chave de API do Atlas sem permissão após rotação.",
    checklist: [
      { text: "Conferir a chave de API no Atlas", done: true },
      { text: "Reautorizar o IP do coletor", done: false },
      { text: "Confirmar métricas chegando", done: false },
    ],
  },
  { n: 3, col: 4, title: "Modo escuro nos posts", labels: ["front"], who: [me] },
]);
const saas = await site("saas", "Meu SaaS", null, [], [
  { n: 1, col: 0, title: "Plano anual com desconto", labels: ["melhoria"] },
  {
    n: 4,
    col: 1,
    title: "Escalar api-prod para 3 instâncias",
    labels: ["infra"],
    priority: "high",
    claude: true,
    description: "Criado pelo Claude a partir do INC-141 (CPU acima de 85% por 10 min; diagnóstico: carga real, 2,4× mais requisições).",
  },
  { n: 2, col: 2, title: "Migrar sessões para Redis", labels: ["infra"], who: [me], link: { kind: "pull_request", title: "Sessões no Redis" } },
  { n: 3, col: 3, title: "Onboarding com tour guiado", labels: ["front"], who: [me] },
]);

/* ── Uptime: um endereço saudável (a própria API) e um sempre fora do ar (porta fechada) ── */
const [masterKey] = loadMasterKeys();
let [uptime] = await db.select().from(integrations).where(and(eq(integrations.organizationId, org.id), eq(integrations.provider, "http")));
if (!uptime) [uptime] = await db.insert(integrations).values({ organizationId: org.id, provider: "http", name: "Uptime HTTP", credentials: encryptSecret(masterKey!, {}, secretContext.integration(org.id, "http")), pollIntervalSec: 60 }).returning();
for (const e of [
  { name: "API local", url: "http://localhost:4000/health", intervalSec: 30 },
  { name: "Serviço desligado", url: "http://localhost:4999/", intervalSec: 60 },
]) {
  const meta = { url: e.url, intervalSec: e.intervalSec, expectStatus: 200, timeoutMs: 5000, slowMs: 1500, headers: null, headerNames: [], failStreak: 0 };
  const [r] = await db.insert(resources).values({ organizationId: org.id, integrationId: uptime!.id, externalId: randomUUID(), kind: "http.endpoint", name: e.name, status: "unknown", meta }).returning();
  await db.insert(siteResources).values({ siteId: loja, resourceId: r!.id });
}

/* ── convites (um pendente, um expirado) ── */
const token = () => randomBytes(24).toString("hex");
await db.insert(siteInvitations).values([
  { siteId: loja, email: "carla@exemplo.com", role: "viewer", tokenHash: token(), invitedBy: me, expiresAt: at(5), createdAt: at(-2) },
  { siteId: loja, email: "diego@exemplo.com", role: "operator", tokenHash: token(), invitedBy: me, status: "expired", expiresAt: at(-1), createdAt: at(-9) },
]);

/* ── preferências de notificação do dono ── */
await db
  .insert(notificationPrefs)
  .values([
    { userId: me, siteId: blog, push: true, minSeverity: "warning", emailDigest: "weekly" },
    { userId: me, siteId: loja, push: true, minSeverity: "critical", emailDigest: "daily" },
    { userId: me, siteId: saas, push: false, minSeverity: "warning", emailDigest: "off" },
  ])
  .onConflictDoNothing();

console.log(`seed ok → ${OWNER_EMAIL}: Loja do João (com 2 endereços no Uptime), Blog da Ana, Meu SaaS · João, Ana e Bruno entram com a mesma senha`);
process.exit(0);
