(pre refactor)

# Aero — monitor de infraestrutura multi-cloud

Painel único para AWS, Azure, Cloudflare, Supabase, MongoDB Atlas, Render, Oracle Cloud e uptime HTTP, com alertas push no celular (PWA) e diagnóstico pelo Claude (ações só com aprovação).

## Estrutura

```
apps/
  web/          Next.js 16 PWA — painel, login, sites e pessoas, conta
  api/          Fastify + Better Auth — sites, convites, acesso, preferências
  worker/       BullMQ — coleta, push por incidente, resumos por e-mail
packages/
  db/           Drizzle + PostgreSQL (TimescaleDB opcional), migrações e retenção
  permissions/  papéis e permissões por site
  notify/       quem recebe push/resumo + envio de e-mail
  connectors/   interface comum dos provedores + uptime HTTP
  crypto/       criptografia envelope das credenciais
  ai/           Claude: modelos, preços, teto e o loop de diagnóstico
  mcp/          aero-mcp: ferramentas só de leitura para o Claude
docs/           documentação (comece por docs/README.md)
```

## Rodando localmente

Requisitos: Node 22+, Docker Desktop aberto.

```bash
cp .env.example .env            # preencha MASTER_KEY e BETTER_AUTH_SECRET (comandos no arquivo)
npm install
npm run db:up                   # Postgres+TimescaleDB e Redis
npm run db:migrate              # cria tabelas, hypertable e agregado de 5 min
npm run dev                     # web :3000 · api :4000 · worker
```

Para abrir também no celular, no mesmo Wi-Fi: `python3 app.py` ([detalhes](docs/desenvolvimento.md#abrir-no-celular-rede-local)).

Testes: `npx vitest run` · Typecheck: `npm run typecheck` · Telas sem banco: ver [modo demonstração](docs/desenvolvimento.md#modo-demonstração-sem-banco)

**Documentação completa:** [docs/README.md](docs/README.md) · [CHANGELOG](CHANGELOG.md)

## Roadmap

1. ✅ Fundação — monorepo, schema, auth, crypto, design system, Visão Geral (dados mock)
   - ✅ Sites compartilhados: permissões, login completo, convites, painel/push/resumo por site
2. ✅ Conectores I — HTTP, AWS, Cloudflare + coleta agendada
   - ✅ Uptime HTTP real + coleta agendada (tela Integrações)
   - ✅ AWS, Cloudflare e Supabase só leitura, com tela Conectar e custo da AWS ([conectores](docs/conectores.md))
3. ✅ Alertas + Web Push ([notificações](docs/notificacoes.md))
4. Conectores II — Azure, MongoDB Atlas, Render (com estado "dormindo" para planos free)
5. Claude — MCP próprio (`aero-mcp`), só especialista em cloud, fontes oficiais obrigatórias, ações com aprovação ([spec](docs/claude-integration.md))
6. Lançamento pessoal — deploy, backups, hardening
7. Rumo a SaaS — organizações, billing, onboarding
(pre refactor)