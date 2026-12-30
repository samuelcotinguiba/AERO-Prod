# AGENTS.md — regras do projeto Aero (para qualquer agente: Codex, Claude Code etc.)

Aero é um monitor de infraestrutura multi-cloud: painel único (AWS, Azure, Cloudflare, Supabase, MongoDB Atlas, Render, uptime HTTP), alertas push no celular (PWA), sites compartilhados com amigos/colaboradores, quadro kanban por site e diagnóstico pelo Claude com ações só após aprovação humana.

Leia antes de mexer: `README.md`, `docs/README.md`, `docs/arquitetura.md`, `docs/decisoes.md` e o topo do `CHANGELOG.md`.

## Regras fixas

1. **Pasta `secrets/` é proibida.** Nunca leia, liste, copie, abra ou imprima nada dentro de `secrets/`. Ela guarda certificados e credenciais reais. Referencie os arquivos só **pelo caminho** em variáveis do `.env` (ex.: `AWS_CA_PATH=./secrets/aws-ca.pem`). O app lê o conteúdo em tempo de execução, o agente não.
2. **Não abra nem edite o `.env`** (bloqueado em `.claude/settings.json`). Só o dono edita. Para saber o que falta, use `npm run env:check` (mostra só nomes); para acrescentar nomes novos, coloque-os no `.env.example` e rode `npm run env:sync`. Nunca imprima valores. Credenciais digitadas pelo usuário na tela "Conectar" vão para o banco criptografadas com `@aero/crypto` (envelope), nunca para arquivos.
3. **Uma parte por vez.** Termine a parte pedida, rode as verificações e pare com um resumo. Não comece a próxima sem o usuário pedir.
4. **Nunca faça commit:** quem commita é o usuário. Quando a mudança alterar arquivos, termine sugerindo o nome do commit no formato `tipo(escopo): descrição em português` (`feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`; escopo opcional). Não faça push nem apague dados sem o usuário pedir.
5. **Português do Brasil** na interface, nos textos e em todo código novo: nomes (sem acento), comentários e descrições de teste. O que já existe em inglês fica como está; não renomeie sem o usuário pedir.

## Stack e comandos

- Monorepo npm workspaces + Turborepo, TypeScript ponta a ponta, Node 22+ (roda em Node 26).
- `apps/web` Next.js 16 (PWA). **Atenção:** é uma versão nova com mudanças. Leia `apps/web/AGENTS.md` e a doc em `node_modules/next/dist/docs/` antes de usar APIs do Next.
- `apps/api` Fastify + Better Auth · `apps/worker` BullMQ (cliente `ioredis` pronto, ESM) · `packages/db` Drizzle + PostgreSQL/TimescaleDB · `packages/permissions`, `packages/board`, `packages/notify`, `packages/connectors`, `packages/crypto`, `packages/ai` (Claude), `packages/mcp` (aero-mcp).
- `backend/` Java 25 + Spring Boot (Maven, Spring Modulith): começo do refactor. Por enquanto reconhece a sessão do Node e não tem rotas de negócio. Exige `BETTER_AUTH_SECRET` e `MASTER_KEY`. Testes: `./mvnw verify` dentro de `backend/`, com o Docker ligado e o `node` no PATH.

```bash
npm run db:up        # Docker: Postgres/Timescale na porta 5433 (a 5432 é de um Postgres local), Redis 6379
npm run db:migrate   # migrações 0000–0024; as novas são do Flyway (backend/)
npm run db:seed      # sites/pessoas/quadros de teste na conta teste@aero.local
npm run dev          # web :3000 · api :4000 · worker
npm run deploy:env   # gera os .env das VMs da Oracle (pergunta o que é novo, não mostra valores)
npx vitest run       # testes
npm run typecheck    # typecheck de todos os pacotes
```

Modo demonstração sem banco: `NEXT_PUBLIC_DEMO=1 AUTH_OPTIONAL=1 npx next dev -p 3001` em `apps/web`.

Produção (Oracle, duas VMs): passo a passo em `docs/deploy-oracle.md`; arquivos em `deploy/`. Na VM do app, atualizar é `./update.sh`.

Conta de teste: `teste@aero.local` / `Teste-Aero-123!` (João, Ana e Bruno do seed usam a mesma senha).

## Padrões que já existem (siga, não reinvente)

- **Permissões por site** sempre checadas no servidor com `@aero/permissions` (`guard(...)` nas rotas). A UI só esconde; quem barra é a API.
- **Consultas ao banco:** as independentes vão juntas em `Promise.all`, nunca uma atrás da outra. Com o banco na internet cada rodada custa ~200 ms. `accessFor` já traz `organizationId`; não busque o site de novo.
- **Migrações** novas só no Flyway: `backend/src/main/resources/db/migration/V0025__nome.sql` em diante. Nada novo pelo Drizzle (não rode `drizzle-kit generate`); se o Node precisar da mudança, ajuste à mão o schema em `packages/db/src/schema/`. Não edite um arquivo que o Flyway já aplicou. Como rodar: `docs/desenvolvimento.md#migrações`.
- **Design system "Arctic Terminal"** (`docs/design-system.md`): Mint = sistema vivo, **Ember `#FF784F` = precisa de você** (incidentes, Aprovar, foco), âmbar = atenção. Superfícies de vidro, bolhas, transição "pilha de vidro". Sem cores fora da paleta. Funciona no celular (390 px) e no desktop.
- Dados de exemplo da Visão geral ficam em `apps/web/lib/mock.ts`, ligados aos sites pelo slug (`loja`, `blog`, `saas`) até cada conector virar real.

## Nomes de métodos e funções

Vale para Java e TypeScript e segue a [convenção da Oracle](https://www.oracle.com/java/technologies/javase/codeconventions-namingconventions.html): **verbo** em lowerCamelCase (a 1ª letra minúscula e a 1ª de cada palavra seguinte maiúscula), sem `_`.

- Nome curto, que diz o que a função faz, e não uma frase inteira: `buscarPessoa`, `extrairToken`, `criarSessao`. Sem artigo no começo.
- Classes, records e tipos são substantivos em UpperCamelCase (`Pessoa`, `CookieAssinado`); constantes em `MAIUSCULAS_COM_SUBLINHADO`.
- Teste em Java começa com `deve`: `deveRecusarCookieVencido`, `deveLerArquivoEnv`.
- Exceções, porque o nome não é livre ou é um substantivo por costume: acesso de `record`, método `@Bean` (o nome é o do bean), método sobrescrito de uma interface ou do framework, componente React (UpperCamelCase) e hook (`use…`).

## Sintaxe

Não há formatador nem linter configurado: siga o arquivo vizinho e não reformate linhas que a mudança não toca.

- **Java:** indentação com tab, linhas de até 120 colunas, chaves também em bloco de uma linha só. Imports em grupos separados por linha em branco (`static`; `java` e `jakarta`; `app`; os demais). Injeção pelo construtor, em campos `final`. `var` quando o tipo está claro na própria linha. SQL em text block, com `JdbcClient` e parâmetros nomeados.
- **TypeScript:** 2 espaços, aspas duplas e ponto e vírgula.

## Comentários

Curtos, em português, explicando o **porquê** (a regra, a armadilha, a ordem que importa), não o que o código já diz. Em Java, Javadoc de uma linha (`/** … */`) na classe e no método cujo nome não basta.

## Testes

- Toda regra de negócio nova ganha teste.
- **Java:** JUnit 5 + AssertJ, em `backend/src/test/java`, no mesmo pacote da classe, com o nome `<Classe>Tests`. Banco de verdade pelo Testcontainers (`TestcontainersConfiguration`).
- **TypeScript:** Vitest, ao lado do código (`*.test.ts`).
- Só dados e segredos fictícios. O segredo de teste do Java fica em `backend/src/test/resources/config/application.yaml`.
- Cubra também os casos de recusa (ausente, alterado, vencido), não só o caminho feliz.
- Cada teste deixa o banco como encontrou: `@Transactional` ou, quando há requisição HTTP de verdade, apagando os dados no `@AfterEach`.

## Verificações (ao terminar cada parte)

Rode **todas**, mesmo que a mudança tenha sido só em um dos lados. É o mesmo que o CI faz.

1. `npm run typecheck`
2. `npx vitest run`
3. `./mvnw verify` dentro de `backend/`, com o Docker ligado e o `node` no PATH (no PowerShell, `.\mvnw.cmd verify`).
4. Se mexeu em tela: conferir em 390 px e 1280 px.

Se alguma falhar ou não puder rodar, diga qual e mostre o erro. No fim, um resumo curto: o que mudou, o que foi testado, o que ficou pendente e o que precisa do usuário (ex.: uma credencial em `secrets/`).
