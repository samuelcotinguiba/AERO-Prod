# Arquitetura

## Visão geral

```
                 ┌──────────────────────────── navegador / PWA no celular ────────────────────────────┐
                 │  apps/web (Next.js 16)  — telas, proxy de login, /api/* reescrito para a API       │
                 └──────────────────────────────────────┬─────────────────────────────────────────────┘
                                                        │ mesmo domínio (cookies de sessão)
                 ┌──────────────────────────────────────▼─────────────────────────────────────────────┐
                 │  apps/api (Fastify)  — Better Auth (/api/auth/*), sites, convites, preferências     │
                 └───────────────┬───────────────────────────────────────────────┬────────────────────┘
                                 │                                               │
                ┌────────────────▼───────────────┐              ┌────────────────▼──────────────────┐
                │ PostgreSQL 16 + TimescaleDB    │◄─────────────┤ apps/worker (BullMQ + Redis)       │
                │ métricas, incidentes, sites…   │              │ coleta, alertas, push, resumos, IA │
                └────────────────────────────────┘              └───────────────────────────────────┘
```

## Pacotes

| Pasta | Responsabilidade |
|---|---|
| `apps/web` | Interface. Server Components para páginas com dados de acesso (Visão geral), Client Components para formulários. `proxy.ts` bloqueia toda tela não pública sem sessão válida. |
| `apps/api` | HTTP. `auth.ts` (Better Auth + plugins), `routes/sites.ts` (sites, membros, convites), `routes/me.ts` (acesso e preferências), `invites.ts` (regras puras de convite). |
| `apps/worker` | Filas. Coleta a cada minuto (fase 2), `notifications.ts` (push por incidente e resumos agendados), `calendar.ts` (Google Agenda). |
| `packages/db` | Schema Drizzle (`auth.ts`, `platform.ts`, `sharing.ts`), migrações, cliente. |
| `packages/permissions` | Papéis e permissões por site — lógica pura e testada, usada por API, worker e web. |
| `packages/notify` | Quem recebe o quê (push e resumo) + envio de e-mail + Google Agenda (`/calendar`: OAuth, eventos e plano de sincronização). |
| `packages/board` | Regras do quadro de desenvolvimento: chaves `LOJA-12`, posição ao arrastar, limite WIP, @menções, cartão automático do Claude, cartão concluído resolve incidente. |
| `packages/connectors` | Interface comum dos provedores + conector HTTP/uptime. |
| `packages/crypto` | Criptografia envelope (AES-256-GCM) das credenciais das clouds. |

## Modelo de dados (resumo)

- **Tenancy:** `organization` → cada conta nova ganha uma organização "Pessoal" da qual é dona.
- **Monitoramento:** `integrations` (credencial cifrada) → `resources` → `metrics` (bruto, 7 dias; hypertable quando há Timescale) → `metrics_hourly` (resumo por hora, 90 dias) / `events` / `incidents`.
- **Compartilhamento:** `sites` agrupam `resources` (`site_resources`, muitos-para-muitos). Pessoas entram em sites (`site_members`) com papel + ajustes; convites em `site_invitations`.
- **Feedback:** `notification_prefs` (por pessoa e site), `comments` (um sistema só para incidentes e cartões, com @menções e autor humano ou Claude), `activity_log` (só acrescenta).
- **Desenvolvimento (colaboradores):** cada site tem um `boards` (prefixo e numeração dos cartões, regra de cartão automático do Claude) com `board_columns` personalizáveis (tipo + limite WIP), `board_labels` (só cores da paleta), `cards` (responsáveis em `card_assignees`, checklist, prioridade, prazo, incidente ligado) e `card_links` (branches, PRs, commits e deploys). O GitHub entra por um token só de leitura por site (`/api/sites/:id/github`); o worker (`github.ts`) lê a cada 1 min com ETag, liga pelo código do cartão e move o cartão quando o PR abre ou é mergeado. Detalhes em [conectores.md](conectores.md#github-quadro).
- **Claude (fase 5):** `ai_sessions`, `ai_actions` (proposta → aprovação → execução, auditada).

## Fluxos principais

**Login:** web → `/api/auth/*` (proxy) → Better Auth → cookie de sessão. `proxy.ts` confirma a sessão com a API (`/api/auth/get-session`) antes de qualquer tela não pública, inclusive endereços inexistentes, e bloqueia se a API não responder. A API continua validando sessão e permissão em cada rota: o proxy é o porteiro, não a autoridade.

**Incidentes (página):** `/incidentes` lista `GET /api/me/incidents?status=&days=&site=`. `/incidentes/<id>` lê `GET /api/me/incidents/:id`, que monta a história inteira: a regra em uma frase, os dados úteis do recurso (lista fechada de campos), a métrica-chave de 2 h antes a 1 h depois (no máximo 120 pontos), a linha do tempo (`activity_log` + `events`), as repetições do mesmo fingerprint em 30 dias e o cartão. O acesso é checado no site do incidente, e quem não vê recebe 404. "Visto" e "Resolver" usam `POST /api/me/incidents/:id/status` (`incidents.manage`), com update condicional. Resolver aqui conclui o cartão, e concluir o cartão resolve o incidente. As funções puras ficam em `apps/api/src/incident-view.ts`, e esse resumo será o contexto do diagnóstico do Claude.

**Recursos (página):** `/recursos` lê `GET /api/me/resources?site=`. São os recursos ligados (`site_resources`) aos sites que a pessoa vê, um por recurso com todos os sites dele, com os problemas primeiro, a linha de detalhe de `cloud-view` e a contagem de incidentes abertos. `/recursos/<id>` lê `GET /api/me/resources/:id`: dados da lista fechada (`resourceFacts`), gráficos de 24 h (`resourceCharts`), eventos de 7 dias e incidentes de 30 dias. Visível só por um site da pessoa; números exigem `metrics.view`, incidentes exigem `incidents.view`. **Alertas (página):** `/alertas` reúne as regras do site (`/api/sites/:id/alert-rules`) e o push do aparelho.

**Visão geral filtrada:** a página (Server Component) chama `/api/me/access` com o cookie → recebe os sites visíveis e as permissões efetivas → filtra provedores, incidentes, custos e ações. O seletor de site muda `?site=` e a página refaz o filtro.

**Convite:** dono cria o convite → API guarda o hash do token e manda o link por e-mail → convidado abre `/convite/<token>` → entra com o mesmo e-mail (verificado) → API cria a participação numa transação e registra no histórico.

**Alertas e push (Parte 4):** a cada 30 s, a fila `evaluate-alerts` (uma rodada por vez) garante as regras padrão de cada site e cruza regras × recursos do site. As decisões são funções puras em `@aero/notify/alerts`: condição agora, espera e abrir/resolver; a memória fica em `alert_state`. Abrir cria o incidente (índice único no fingerprint vivo), registra no histórico, cria o cartão automático se o quadro pedir e enfileira `incident` em `send-push`. Resolver fecha o incidente, leva o cartão para "Feito" e enfileira o "resolvido". O `send-push` usa `@aero/notify` para escolher quem recebe (só o site da regra, `notifications.receive`, preferência e gravidade) e `@aero/notify/push` para enviar com VAPID, apagando inscrições mortas. O navegador recebe no `public/sw.js`. A inscrição passa por `/api/me/push`, que só aceita serviços de push oficiais. Detalhes em [notificacoes.md](notificacoes.md).

**Uptime HTTP (fase 2):** quem gerencia integrações cadastra um endereço em **Integrações** → API valida (só http/https; endereços internos recusados em produção) e cria um recurso `http.endpoint` ligado ao site, com cabeçalhos opcionais cifrados → o worker roda um `tick` a cada 15 s, vê quais endereços estão no prazo (30 s / 1 min / 5 min) e enfileira um `probe` por endereço → cada checagem grava `http.up`, `http.latency_ms` e `http.status_code` em `metrics` e atualiza o estado do recurso. "Fora do ar" só depois de **2 falhas seguidas**; a primeira resposta (mesmo lenta) tira do "fora do ar". "Lento" só depois de **3 respostas lentas seguidas**, e volta ao normal só depois de **2 rápidas seguidas**, para um site no limite não ficar alternando. Cada mudança de estado vira um registro em `events` (a fase 3 transforma em incidente e push). A Visão geral lê `/api/me/uptime`: disponibilidade de 24 h e p95 (do bruto), 30 d (dos resumos por hora) e latência por hora.

**Nuvens (AWS, Cloudflare, Supabase — Parte 3):** em **Integrações → Conectar**, a API testa a chave (`parseCredentials` + uma descoberta), cria a integração com a chave cifrada e o site de origem, grava os recursos e liga ao site os escolhidos. O mesmo `tick` de 15 s agenda um `sync` por integração vencida (AWS 10 min, demais 5 min). O `sync` abre a chave, descobre, faz upsert dos recursos, marca os que sumiram, liga os novos ao site, grava a janela de métricas depois do `metrics_cursor` (sem duplicar), registra mudanças de estado em `events` e atualiza estado, avisos e custo da integração. Uma chave recusada deixa a integração fora do ar com o motivo (`meta.failing`). A Visão geral lê `/api/me/providers` (um card por provedor e site, custo por conta AWS só com `costs.view`). Detalhes em [conectores.md](conectores.md).

**Cópias em memória na API:** `accessFor` (sites e permissões de uma pessoa) usa 1 consulta e fica 30 s em RAM, e é apagado por `invalidateAccess()` em toda rota que muda acesso. `memo()` (`apps/api/src/memo.ts`) reaproveita leituras pesadas por alguns segundos, com chave feita só de ids já autorizados, e `forget(prefixo)` apaga quando o dado muda. Na partida, a API abre as conexões com o banco.

**Quadro no navegador:** mudanças otimistas e em fila por site (`apps/web/lib/board-store.ts` e `board-ops.ts`).
- Cada mudança é calculada sobre o estado mais recente (`boardsRef`) e aparece na hora.
- O pedido entra numa fila que envia um de cada vez, em ordem.
- A resposta do servidor corrige a posição (inclusive a renumeração da coluna).
- Uma recusa ou falha de rede volta à última versão confirmada.
- A cópia em RAM (por usuário, só o confirmado, 10 min) mostra o quadro na hora ao voltar a ele e é conferida em segundo plano. Uma atualização nunca sobrescreve mudanças a caminho nem o cartão que está sendo arrastado.
- Num carregamento completo (F5), a página do servidor busca o quadro (`lib/board-server.ts`, sem `await`) e passa a promessa ao `BoardView` dentro de `<Suspense>`; o cliente usa esse dado e não pede de novo. Com cópia em RAM, a promessa é ignorada. O cache em RAM é desligado no servidor (`typeof window`), onde seria compartilhado.

**Retenção de métricas:** a cada 5 min o worker refaz os resumos por hora das últimas 3 h (`rollupMetrics`, idempotente; ao iniciar, refaz os últimos 7 dias). A cada hora, `pruneMetrics` apaga resumos com mais de 90 dias e, sem Timescale, o bruto com mais de 7 dias (com Timescale, a política de retenção faz isso). Regras em `packages/db/src/retention.ts`.

**Visão geral:** só dados reais fora do modo demonstração. O gráfico de tráfego lê `GET /api/me/traffic` (somas de `metrics_hourly` de `cf/render/supabase/http.requests` e o pior p95 de `http.latency_ms`, em 24 h, blocos de 10 min com o pico de latência e as quedas (`http.up = 0`) lidos de `metrics`; em 7 e 30 dias, blocos de 6 h ou 1 dia no horário de Brasília). A busca usa `GET /api/me/search`, e o menu lateral, `GET /api/me/summary` (conta, contagens e última coleta). Tudo é cortado por permissão no servidor.

**Relatório do mês:** a tela `/relatorio` lê `GET /api/sites/:id/report?month=AAAA-MM`. A disponibilidade sai de `metrics_hourly` (`http.up`, média ponderada pelo número de checagens). Os incidentes vêm de `incidents`, os cartões concluídos do histórico (`card.completed`) e as horas de manutenção das janelas cortadas no mês. As contas puras ficam em `apps/api/src/report-view.ts`, com testes. O mês é contado no horário de Brasília. Cada bloco volta `null` sem a permissão correspondente (`metrics.view`, `incidents.view` ou `board.view`). Para imprimir, usa-se o `@media print` de `globals.css`.

**Google Agenda:** cada pessoa conecta a própria conta em Conta → Agenda (`/api/me/calendar`, escopo `calendar.app.created`: só o calendário "Aero" que o próprio Aero cria). O worker, a cada 2 min, compara os incidentes abertos e os prazos dos cartões que a pessoa pode ver com o que já está na agenda (`calendar_events`) e cria, atualiza ou remove. Detalhes em [notificacoes.md](notificacoes.md#google-agenda).

**Resumo por e-mail:** worker agenda `digest` diário (8h) e semanal (segunda, 8h), horário de Brasília → um e-mail por pessoa, só com os sites dela.
