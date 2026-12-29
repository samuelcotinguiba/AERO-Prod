# Desenvolvimento

## Requisitos

- Node 22+ (o projeto roda em Node 26)
- Docker Desktop aberto (Postgres + TimescaleDB e Redis)
- npm (workspaces + Turborepo)

## Rodar tudo

```bash
cp .env.example .env          # preencha MASTER_KEY e BETTER_AUTH_SECRET (comandos no próprio arquivo)
npm install
npm run db:up                 # sobe Postgres/Timescale e Redis
npm run db:migrate            # aplica as migrações 0000–0024 (as novas: ver Migrações)
npm run dev                   # web :3000 · api :4000 · worker
```

| Serviço | Porta | Pasta |
|---|---|---|
| Web (Next.js 16, PWA) | 3000 | `apps/web` |
| API (Fastify + Better Auth) | 4000 | `apps/api` |
| Worker (BullMQ) | — | `apps/worker` |
| Postgres + TimescaleDB (Docker) | **5433** | `docker-compose.yml` |
| Redis (Docker) | 6379 | `docker-compose.yml` |

Os dois contêineres têm `restart: unless-stopped`: voltam sozinhos quando o Docker reinicia e só param com `npm run db:down`. Deixe o Docker Desktop abrindo no login (Configurações → General → *Start Docker Desktop when you sign in*), porque o worker depende do Redis local.

O Postgres do Docker usa a porta **5433** porque a 5432 costuma estar ocupada por um Postgres instalado no Mac; nessa porta as conexões iam para o banco errado ("role aero does not exist").

### Backend Java

```bash
cd backend && ./mvnw spring-boot:run    # Java 25, porta 4100; no PowerShell, .\mvnw.cmd
```

Precisa do Postgres do Docker no ar, do `BETTER_AUTH_SECRET` e da `MASTER_KEY` no `.env` da raiz, os mesmos do Node: **sem eles o backend não sobe**. Rode de dentro de `backend/` (numa IDE, use essa pasta como diretório de execução), senão o `.env` não é encontrado. Em contêiner, passe as variáveis (`docker run -e BETTER_AUTH_SECRET -e MASTER_KEY …`; sem `=valor`, o Docker copia a do terminal). Como ele reconhece o login: [autenticacao.md](autenticacao.md#backend-java-refactor).

## Abrir no celular (rede local)

```bash
python3 app.py                # sobe tudo, verifica e mostra o endereço (ex.: http://192.168.0.10:3000)
python3 app.py --verificar    # verifica, desliga e sai com erro se algo falhar
python3 app.py --completo     # também roda typecheck e testes
python3 app.py --banco-env    # usa o DATABASE_URL do .env em vez do Postgres local
```

- Celular e computador precisam estar no mesmo Wi-Fi. No computador, use o mesmo endereço: `localhost:3000` não responde neste modo.
- O script troca os endereços só nos processos que abre; o `.env` continua igual. Logs em `.logs/`.
- Qualquer pessoa na mesma rede alcança a tela de login, e a senha da conta de teste é pública no repositório. Use só em rede de confiança.
- É HTTP: push, passkey e instalação completa do PWA precisam de HTTPS (veja [notificações](notificacoes.md)). Login com Google ou GitHub também não volta para um IP da rede.
- Se o celular não abrir, libere o `node` no Firewall do macOS e confira se o Wi-Fi não é uma rede de convidados, que isola os aparelhos.

## Dados de teste no banco (`npm run db:seed`)

Recria, na organização da conta `teste@aero.local` (ou `SEED_EMAIL`), os sites **Loja do João**, **Blog da Ana** e **Meu SaaS** com os mesmos dados do modo demonstração:

- pessoas fictícias **João** (operador da Loja, + custos), **Ana** (observadora da Loja e do Blog) e **Bruno** (desenvolvedor da Loja). Todos entram com a senha de teste `Teste-Aero-123!` (ou `SEED_PASSWORD`);
- quadros com etiquetas e cartões (inclusive os criados pelo Claude), convites pendente/expirado e preferências de notificação.

- no Uptime da Loja: **API local** (`localhost:4000/health`, saudável) e **Serviço desligado** (`localhost:4999`, fora do ar), para testar os dois estados e, depois, os alertas.

Pode rodar de novo quando quiser: apaga e recria só esses três sites. Se a conta `SEED_EMAIL` não existir, o seed cria com `SEED_PASSWORD` (e-mail já confirmado).

Até os conectores reais existirem, provedores, incidentes, custos e o diagnóstico da Visão geral vêm de `apps/web/lib/mock.ts`, ligados aos sites pelo **slug** (`loja`, `blog`, `saas`).

## Testar o Uptime HTTP localmente

Em desenvolvimento, endereços internos são aceitos. Para ver os dois estados sem depender da internet:

- `http://localhost:4000/health` (a própria API) fica **saudável**;
- `http://localhost:4999/` (porta fechada) vira **fora do ar** na 2ª checagem seguida ("conexão recusada"). Suba algo nessa porta e ele volta ao normal na checagem seguinte.

O worker checa a cada 15 s quem está no prazo. As checagens ficam em `metrics` (`http.up`, `http.latency_ms`, `http.status_code`) e as mudanças de estado em `events`.

## Métricas: 7 dias brutas, 90 dias em resumo por hora

- `metrics` guarda cada checagem por **7 dias**; `metrics_hourly` guarda média, mínima, máxima, p95 e número de amostras por hora por **90 dias**.
- O worker refaz os resumos a cada 5 min e limpa o que passou do prazo a cada hora (`packages/db/src/retention.ts`).
- Funciona com TimescaleDB (Docker local) e sem ele (Supabase): a migração 0001 só cria a hypertable se a extensão existir.

## Banco na internet (Supabase)

**No dia a dia, programe no Docker local.** Do Brasil até o Supabase em us-east-1 cada consulta leva ~220 ms (`npm run db:status` mostra), e as telas ficam lentas; no Docker é ~1 ms. Deixe as duas linhas no `.env` e alterne com `#`:

```
# DATABASE_URL=postgresql://postgres.<código>:<senha>@aws-0-us-east-1.pooler.supabase.com:5432/postgres
DATABASE_URL=postgres://aero:aero@localhost:5433/aero
```

Depois de trocar: `npm run env:check` (confere o destino), `npm run db:migrate` e reinicie o `npm run dev`.

1. Crie um **projeto separado** só para o Aero (não use o dos seus sites).
2. Em **Connect → Session pooler**, copie a connection string e acrescente `?sslmode=require` no fim.
3. No `.env`: `DATABASE_URL=` com essa string e `DB_POOL_MAX=5`.
4. `npm run db:migrate` e reinicie o `npm run dev`. Crie a conta em `/criar-conta` (é outro banco) e, se quiser os dados de teste, `npm run db:seed`.

O Redis continua no Docker local enquanto o worker roda no seu Mac.

Esses passos levam o banco até a migração 0024. As seguintes são do backend Java, que usa outras variáveis: ver [Migrar o Supabase](#migrar-o-supabase).

- **TLS é obrigatório** para qualquer banco fora do computador (`sslOptions` em `packages/db/src/index.ts`), mesmo sem `?sslmode` no endereço.
- **A API REST do Supabase é trancada pela migração:** RLS em todas as tabelas de `public` e nenhum acesso para `anon`/`authenticated`. O Aero conecta como dono das tabelas e não usa essa API.
- `npm run env:check` confere a forma do endereço (✓/✗, sem mostrar nada); `npm run db:status` mostra o estado do banco.
- Erro `password authentication failed for user "postgres"` no pooler: quase sempre é a senha (colchetes de `[YOUR-PASSWORD]` ou caractere especial). O pooler mostra "postgres" mesmo com o usuário `postgres.<código>` certo.

## Backup

```bash
npm run db:backup               # backups/aero-AAAA-MM-DD-HHMM.dump (sem métricas brutas)
npm run db:backup -- --verify   # e restaura num Postgres temporário para conferir
```

Usa o `pg_dump` da imagem `postgres:17` pelo Docker (precisa ser da mesma versão do servidor ou mais nova) e só os esquemas do Aero (`public` e `drizzle`), não os do Supabase. Guarda os 14 mais recentes em `backups/`, fora do git. Para restaurar de verdade: `pg_restore --no-owner --no-privileges -d <url> backups/<arquivo>.dump` num banco vazio.

## O arquivo `.env`

- `.env.example` tem **todas** as variáveis do projeto, com explicação e a parte em que cada uma começa a ser usada. Credenciais das clouds não vão no `.env`: são digitadas em Integrações e vão cifradas para o banco.
- `npm run env:check` mostra o que falta ou está vazio (só nomes, nunca valores); `npm run env:sync` acrescenta ao `.env` os nomes novos do modelo.
- O `.env` é só do dono: o Claude Code não lê nem edita (`.claude/settings.json`).

## Certificados e credenciais: pasta `secrets/`

Coloque certificados, chaves `.pem`/`.p12`, JSONs de contas de serviço etc. em `secrets/` na raiz do projeto.

- **Fora do git:** só `secrets/.gitkeep` é versionado.
- **Fora do alcance do Claude Code:** `.claude/settings.json` nega leitura, escrita e comandos de terminal nessa pasta. O Claude só referencia os arquivos **pelo caminho** (ex.: `AWS_CA_PATH=./secrets/aws-ca.pem` no `.env`); quem lê o conteúdo é o próprio app em tempo de execução.
- Pasta com permissão `700` (só o seu usuário).
- Credenciais de API digitadas no painel ("Conectar") continuam indo para o banco com criptografia envelope (`@aero/crypto`), não para esta pasta.

O web encaminha `/api/*` para a API (rewrite em `apps/web/next.config.ts`), então tudo é servido em `localhost:3000`: os cookies de sessão ficam no mesmo domínio e os retornos de OAuth chegam no lugar certo.

## Testar os conectores de nuvem

Conecte pela tela **Integrações** com as chaves só de leitura (passo a passo na própria tela e em [conectores.md](conectores.md)). O teste da conexão e a primeira coleta usam a rede de verdade; os testes automáticos não usam rede (respostas gravadas em `packages/connectors/src/cloud/fixtures.ts`). No modo demonstração, a tela de Integrações mostra uma AWS e uma Cloudflare de exemplo.

## Chaves guardadas

**Push:** `npm run push:keys` cria as chaves VAPID direto no `.env` (sem mostrar) e não troca chaves existentes. Depois reinicie o `npm run dev`. Teste em Conta → Notificações (no Mac, o `localhost` basta; iPhone precisa de HTTPS e do app instalado). Veja [notificacoes.md](notificacoes.md).

`npm run keys:audit` confere as chaves cifradas no banco (só ✓/✗). `npm run keys:rotate` recifra tudo com a `MASTER_KEY` atual; use ao trocar a chave-mestra ou ao apontar para um banco com chaves no formato antigo (o Supabase: rode depois do `db:migrate`). Detalhes em [conectores.md](conectores.md#segurança-das-chaves).

## Modo demonstração (sem banco)

Para ver e revisar telas sem Docker:

```bash
cd apps/web
NEXT_PUBLIC_DEMO=1 AUTH_OPTIONAL=1 npx next dev -p 3001
```

No Windows (PowerShell):

```powershell
cd apps/web
$env:NEXT_PUBLIC_DEMO="1"; $env:AUTH_OPTIONAL="1"; npx next dev -p 3001
```

- `AUTH_OPTIONAL=1` desliga o bloqueio de login (**só fora de produção**). Sem ela, o login é obrigatório em toda tela, menos entrar, criar conta, recuperar/redefinir senha e convite (`apps/web/lib/safe-next.ts`); o `proxy.ts` confirma a sessão com a API.
- `NEXT_PUBLIC_DEMO=1` faz o front usar dados de exemplo (`apps/web/lib/api.ts`, `apps/web/lib/access.ts`).
- Na Visão geral aparece o seletor **"ver como"**: você (dono), João (operador da Loja, + custos) e Ana (observadora do Blog) — para conferir o filtro por permissão.
- O **Quadro** no modo demonstração guarda as mudanças em memória (arrastar, criar, editar funcionam até recarregar a página).
- Atalhos úteis: `/sites/loja?convidar=1` abre o painel de convite; `/convite/<qualquer-token-longo>` mostra a página de convite.

## E-mails em desenvolvimento

Sem provedor configurado, todo e-mail (confirmação, nova senha, convite, resumo) é **impresso no terminal da API/worker** (`packages/notify/src/mailer.ts`). Com `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` vai por SMTP (ex.: Gmail com senha de app, que entrega a qualquer pessoa sem domínio próprio); senão, com `RESEND_API_KEY`, pelo Resend (sem domínio verificado, só para o dono da conta). Produção: [deploy-oracle.md](deploy-oracle.md).

## Testes e checagens

```bash
npx vitest run                 # todos os testes (267 hoje)
npm run typecheck              # tsc em todos os pacotes
cd apps/web && npx next build  # build de produção do front
```

| Pacote | O que os testes garantem |
|---|---|
| `packages/db` | janelas de resumo por hora, prazos de retenção, disponibilidade ponderada por número de checagens |
| `packages/crypto` | criptografia envelope: ida e volta, chave por segredo, rejeita chave errada e adulteração de qualquer parte, envelope copiado para outra conta/uso, rebaixamento de versão; rotação; chave-mestra fraca |
| `packages/connectors` | probe HTTP: saudável, lento, fora do ar, erro de rede; validação de endpoints. Nuvens com respostas gravadas (`cloud/fixtures.ts`): janela de coleta sem sobreposição, formato das chaves, mapeamento de estados, métricas, custo e previsão, permissões faltando viram aviso, chave recusada para a coleta |
| `apps/api` (cloud-view) | quem gerencia cada integração, texto de cada recurso e card, gráfico (soma × média) |
| `packages/permissions` | papéis, ajuste fino, escopo por site, sem escalonamento de privilégio |
| `packages/notify` | quem recebe push; resumo por e-mail só com os sites e custos permitidos |
| `packages/board` | chaves de cartão, referências em branch/PR, ordenação, WIP, efeitos de mover, cartão automático do Claude, @menções |
| `apps/api` (invites) | token guardado só como hash, validade, só o e-mail convidado e verificado aceita |

## Migrações

As novas são do **Flyway**, em `backend/src/main/resources/db/migration`, a partir de `V0025__descricao_curta.sql`.

- **Não crie mais migrações pelo Drizzle** (não rode `drizzle-kit generate`). Se o Node precisar da tabela ou coluna, ajuste à mão o schema em `packages/db/src/schema/`.
- **Não edite um arquivo que o Flyway já aplicou:** ele confere o conteúdo e o backend não sobe. Para corrigir, crie a próxima.
- **Quem aplica é o backend Java**, ao subir (`./mvnw spring-boot:run` em `backend/`, com Java 25). O `npm run db:migrate` só aplica as antigas, de `packages/db/migrations`.
- **Em banco novo, a ordem importa:** primeiro `npm run db:migrate`, depois o backend. Ao contrário, o `db:migrate` falha porque as tabelas já existem.
- **Banco fora do computador (Supabase):** o backend não vai para lá sozinho. Ver abaixo.

As antigas (0000 a 0024) foram copiadas para o Flyway. As primeiras:

| # | Conteúdo |
|---|---|
| 0000 | tabelas de auth, organizações e domínio de monitoramento |
| 0001 | TimescaleDB: `metrics` vira hypertable, compressão (7 d) e retenção (90 d) |
| 0002 | provedor `render` e estado `sleeping` |
| 0003 | sites, membros, convites, comentários, histórico, preferências de notificação |
| 0004 | tabelas de 2FA e passkey |
| 0005 | papel `developer`; remove `incident_comments` (substituída por `comments`) |
| 0006 | quadro: `boards`, `board_columns`, `board_labels`, `cards`, `card_assignees`, `card_links`, `comments` |
| 0007 | uptime: `last_check_at` nos recursos |
| 0008 | `metrics_hourly`; bruto com retenção de 7 dias; remove `metrics_5m` |
| 0009 | integrações de nuvem: `site_id`, `meta` (conta, custo, avisos) e `metrics_cursor` |
| 0010 | alertas: regras por site (`site_id`, `key`), incidentes com `site_id` e `detail`, um incidente vivo por fingerprint, `alert_state` |

A 0001 é condicional: só usa TimescaleDB se o servidor tiver a extensão.

### Migrar o Supabase

O backend **não usa o `DATABASE_URL`**, e as variáveis abaixo só valem no terminal, não no `.env`. Sem elas, ele migra o banco local (`localhost:5433/aero`) e o Supabase fica como estava.

1. Rode `npm run db:migrate` com o `DATABASE_URL` do Supabase. O banco precisa estar na 0024, porque o Flyway assume isso sem conferir.
2. No mesmo terminal, defina as variáveis com os dados de **Connect → Session pooler** e suba o backend:

   ```bash
   export SPRING_DATASOURCE_URL='jdbc:postgresql://aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require'
   export SPRING_DATASOURCE_USERNAME='postgres.<código>'
   read -rs SPRING_DATASOURCE_PASSWORD && export SPRING_DATASOURCE_PASSWORD   # digite a senha; ela não aparece
   cd backend && ./mvnw spring-boot:run
   ```

   No PowerShell:

   ```powershell
   $env:SPRING_DATASOURCE_URL = 'jdbc:postgresql://aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require'
   $env:SPRING_DATASOURCE_USERNAME = 'postgres.<código>'
   $senha = Read-Host 'Senha' -AsSecureString   # aparece só como asteriscos
   $env:SPRING_DATASOURCE_PASSWORD = [System.Net.NetworkCredential]::new('', $senha).Password
   cd backend; .\mvnw.cmd spring-boot:run
   ```

   - A URL começa com `jdbc:postgresql://`, e usuário e senha ficam fora dela.
   - **Mantenha o `?sslmode=require`:** o Node exige TLS sozinho, o Java não.
   - Se o Node usa `DATABASE_CA_PATH` para conferir o certificado, troque por `?sslmode=verify-full&sslrootcert=<caminho completo do certificado>`.
   - No log, confira o endereço na linha `Database:`. Depois de `Started BackendApplication`, pare com Ctrl+C.

3. Feche o terminal (ou apague as variáveis), para o próximo `spring-boot:run` voltar ao banco local.

Tabela nova já fica trancada na API REST: o `afterMigrate.sql` roda ao fim de cada migração do Flyway.

## Convenções

- TypeScript estrito em tudo; pacotes internos exportam `src/*.ts` direto (sem build).
- Next.js 16: `searchParams`/`params`/`cookies()` são **assíncronos**; o antigo `middleware.ts` agora é `proxy.ts`. Em caso de dúvida, consultar `node_modules/next/dist/docs/`.
- Textos da interface em português; código e comentários em inglês.
