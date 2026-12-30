// Compara as respostas do Node e do Java nas rotas que o Java já atende.
// Precisa dos dois no ar e do seed (npm run db:seed). Uso: node backend/contrato/contrato.mjs

import { existsSync, readFileSync } from "node:fs";

// O seed lê o .env da raiz: sem ele aqui, a conta e a senha poderiam não ser as que o seed criou.
const arquivoEnv = new URL("../../.env", import.meta.url);
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);

const NODE_URL = process.env.NODE_URL || "http://localhost:4000";
const SPRING_URL = process.env.SPRING_URL || "http://localhost:4100";
const ORIGEM = process.env.WEB_ORIGIN || "http://localhost:3000";
// `??`, como no seed.
const SENHA = process.env.SEED_PASSWORD ?? "Teste-Aero-123!";
const DONO = process.env.SEED_EMAIL ?? "teste@aero.local";

// Papéis diferentes: é o que revela erro de permissão.
const PESSOAS = [DONO, "joao@exemplo.com", "ana@exemplo.com", "bruno@exemplo.com"];
// Uma rota por linha. As antigas ficam, para conferir tudo de novo a cada entrega.
const ROTAS = readFileSync(new URL("rotas.txt", import.meta.url), "utf8")
  .split("\n")
  .map((linha) => linha.trim())
  .filter(Boolean);

async function chamar(base, rota, opcoes = {}) {
  try {
    return await fetch(new URL(rota, base), { ...opcoes, signal: AbortSignal.timeout(10_000) });
  } catch (erro) {
    throw new Error(`sem resposta de ${base}${rota}: ${erro.cause?.code ?? erro.message}`);
  }
}

/** O login é só no Node; o Java reconhece a mesma sessão. */
async function entrar(email) {
  const resposta = await chamar(NODE_URL, "/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGEM },
    body: JSON.stringify({ email, password: SENHA }),
  });
  if (resposta.status === 429) throw new Error("limite de login do Node (5 por minuto): espere 1 minuto e rode de novo");
  if (!resposta.ok) throw new Error(`login de ${email} recusado (${resposta.status}): o seed foi rodado?`);
  const cookie = resposta.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  try {
    // Com 2FA o Node responde 200 sem criar a sessão: os dois dariam 401 e passaria como "igual".
    if ((await resposta.json()).twoFactorRedirect) throw new Error(`${email} tem login em duas etapas: desligue nessa conta`);
    const { corpo } = await buscar(NODE_URL, "/api/auth/get-session", cookie);
    if (corpo?.user?.email !== email) throw new Error(`o login de ${email} não abriu uma sessão dessa conta`);
  } catch (erro) {
    // Quem chamou não recebe o cookie: a saída é aqui, sem deixar uma falha nela esconder o erro.
    await sair(cookie).catch((falha) => console.warn(`aviso: ${falha.message}`));
    throw erro;
  }
  return cookie;
}

/** Apaga a sessão criada, para o banco ficar como estava. */
async function sair(cookie) {
  const resposta = await chamar(NODE_URL, "/api/auth/sign-out", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGEM, cookie },
    body: "{}",
  });
  if (!resposta.ok) console.warn(`aviso: não consegui sair da sessão (${resposta.status})`);
}

async function buscar(base, rota, cookie) {
  const resposta = await chamar(base, rota, { headers: cookie ? { cookie } : {} });
  const texto = await resposta.text();
  try {
    return { status: resposta.status, corpo: JSON.parse(texto) };
  } catch {
    return { status: resposta.status, corpo: texto };
  }
}

/** Uma entrada por campo diferente. A ordem das listas também faz parte do contrato. */
function comparar(node, spring, campo) {
  if (Object.is(node, spring)) return [];
  const ehObjeto = (v) => typeof v === "object" && v !== null;
  if (!ehObjeto(node) || !ehObjeto(spring) || Array.isArray(node) !== Array.isArray(spring)) {
    return [{ campo, node, spring }];
  }
  const chaves = new Set([...Object.keys(node), ...Object.keys(spring)]);
  return [...chaves].flatMap((chave) =>
    comparar(node[chave], spring[chave], Array.isArray(node) ? `${campo}[${chave}]` : `${campo}.${chave}`),
  );
}

// Campo que falta é diferente de campo com null.
const mostrar = (valor) => (valor === undefined ? "(ausente)" : JSON.stringify(valor));

async function conferir(pessoa, cookie) {
  let total = 0;
  for (const rota of ROTAS) {
    const [node, spring] = await Promise.all([buscar(NODE_URL, rota, cookie), buscar(SPRING_URL, rota, cookie)]);
    const diferencas = comparar(node, spring, "resposta");
    total += diferencas.length;
    console.log(`${diferencas.length ? "DIFERE" : "igual "}  ${pessoa}  GET ${rota}  (${node.status}/${spring.status})`);
    for (const d of diferencas) {
      console.log(`        ${pessoa}  GET ${rota}  ${d.campo}: node=${mostrar(d.node)} spring=${mostrar(d.spring)}`);
    }
  }
  return total;
}

try {
  // Sem rotas, "nenhuma diferença" seria um falso ok.
  if (!ROTAS.length) throw new Error("rotas.txt está vazio");
  let total = await conferir("sem login");
  for (const email of PESSOAS) {
    const cookie = await entrar(email);
    try {
      total += await conferir(email, cookie);
    } finally {
      await sair(cookie);
    }
  }
  console.log(total ? `\n${total} diferença(s).` : "\nNenhuma diferença.");
  process.exitCode = total ? 1 : 0;
} catch (erro) {
  console.error(`erro: ${erro.message}`);
  process.exitCode = 1;
}
