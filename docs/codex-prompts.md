# Prompts para continuar no Codex, em partes

Cole **um prompt por vez**. Cada um termina com checagens e um resumo; só passe para o próximo depois de testar. As regras fixas (pasta `secrets/`, CHANGELOG, comandos) estão no `AGENTS.md` da raiz, que o Codex lê sozinho.

Antes da primeira parte: Docker aberto, `npm run db:up`, `npm run db:migrate`, `npm run db:seed`.

---

## Parte 0 — Reconhecimento (sem alterar nada)

```
Leia AGENTS.md, README.md, docs/README.md, docs/arquitetura.md, docs/decisoes.md e o topo do CHANGELOG.md. Depois rode `npm run typecheck` e `npx vitest run`.
Não altere nenhum arquivo. Me devolva: (1) um resumo de como o projeto está organizado, (2) o estado dos testes e do typecheck, (3) qualquer inconsistência que encontrar entre a documentação e o código.
```

## Parte 1 — C3: comentários com @menções e histórico de atividade

```
Implemente a etapa C3 do Aero: comentários com @menções e histórico de atividade, para cartões do quadro e para incidentes.

Já existe: a tabela única `comments` (packages/db/src/schema/board.ts), `activity_log` (sharing.ts), e em @aero/board as funções `handlesFor` e `parseMentions`.

Entregue:
- API (apps/api): listar, criar, editar (só o autor) e apagar (autor ou quem gerencia o site) comentários de um cartão ou incidente. Permissões checadas no servidor: ver exige `board.view` (cartão) ou `incidents.view` (incidente); comentar exige `incidents.comment` para incidentes e `board.edit` para cartões. Menções só resolvem para pessoas com acesso ao site.
- Registrar no activity_log: cartão criado/movido/concluído/arquivado, comentário criado, incidente resolvido/reaberto.
- Web: no cartão aberto (components/board/card-sheet.tsx), uma seção "Comentários" com autocomplete de @menção e uma aba "Histórico". Comentário do Claude com o selo laranja do Claude.
- Menção gera notificação para a pessoa mencionada (use @aero/notify; push pode continuar só no log enquanto não houver VAPID).
- Modo demonstração (NEXT_PUBLIC_DEMO=1) também funcionando, em memória.
- Testes para as regras de permissão e de menção.

Siga o design system e confira em 390 px e 1280 px. Atualize CHANGELOG, docs/permissoes-e-compartilhamento.md e docs/decisoes.md. Pare e resuma ao terminar.
```

## Parte 2 — Conectores I: uptime HTTP real + coleta agendada

```
Torne real o primeiro conector do Aero: uptime HTTP, com coleta agendada pelo worker.

Já existe: packages/connectors (interface comum + conector HTTP testado), as tabelas integrations/resources/metrics (bruto 7 dias) e os resumos por hora metrics_hourly (90 dias), e a fila `collect` no apps/worker.

Entregue:
- Tela "Conectar" → "Uptime HTTP": cadastrar até N endpoints (URL, intervalo, status esperado, timeout) vinculados a um site. Configuração salva com @aero/crypto quando houver cabeçalhos/segredos.
- Worker: agendador que enfileira cada integração no intervalo dela (BullMQ job schedulers), executa o conector e grava em `metrics` (latência, status, up/down) e o estado em `resources`.
- Visão geral: para o provedor "Uptime HTTP", usar os dados reais do banco em vez do mock (os outros provedores continuam no mock por enquanto). Esfera, KPIs e gráfico de latência refletem os dados reais.
- Testes: agendamento, gravação de métricas e transição up→down.

Não use rede externa nos testes (mock do fetch). Atualize CHANGELOG, docs/arquitetura.md e docs/desenvolvimento.md. Pare e resuma.
```

## Parte 3 — Conectores I: AWS e Cloudflare (somente leitura) · feita em 27/11 (com Supabase)

```
Implemente os conectores AWS e Cloudflare do Aero, somente leitura.

- AWS: descoberta de EC2, RDS, Lambda, ALB e custo do mês (Cost Explorer), métricas do CloudWatch (CPU, latência, erros 5xx). Credenciais: access key de um usuário IAM com política só-leitura. Documente a política IAM mínima em docs/.
- Cloudflare: zonas, requisições, cache hit, erros e ameaças via GraphQL Analytics, com token de API só-leitura.
- Credenciais digitadas na tela "Conectar", criptografadas com @aero/crypto. Se algum provedor precisar de arquivo (certificado/CA), leia o CAMINHO de uma variável do .env apontando para `secrets/` — nunca abra nem leia a pasta secrets/ você mesmo.
- Worker coleta no intervalo de cada integração; erros de credencial aparecem no card do provedor com mensagem clara.
- Visão geral usa os dados reais desses dois provedores; o resto continua no mock.
- Testes com respostas de API gravadas (fixtures), sem rede.

Atualize CHANGELOG e docs. No resumo, liste exatamente quais credenciais e permissões eu preciso criar em cada provedor. Pare.
```

## Parte 4 — Alertas e Web Push · feita em 30/11

```
Implemente alertas e Web Push no Aero.

- Regras de alerta (tabela alert_rules): por recurso ou tipo de recurso, métrica, condição, duração e gravidade. Regras padrão sensatas por provedor (ex.: HTTP fora do ar 2 checagens seguidas = crítico; CPU > 85% por 10 min = atenção). Tela para ver/editar regras por site.
- Fila `evaluate-alerts` no worker: abre, atualiza e resolve incidentes sem duplicar.
- Web Push com VAPID: service worker do PWA, inscrição em Conta → Notificações, envio respeitando as preferências por site e a gravidade mínima (@aero/notify já decide quem recebe). Gere as chaves com um comando documentado e grave só no .env.
- Cartão automático do Claude no quadro quando o incidente atende a configuração do site (função shouldAutoCreateCard já existe).
- Concluir o cartão do incidente resolve o incidente (já existe); garanta que funciona com incidentes reais.
- Testes para avaliação de regras, deduplicação e fan-out de push.

Atualize CHANGELOG e docs. Pare e resuma, incluindo como testar o push no iPhone (PWA instalado).
```

### Google Agenda (✅ 30/11, veja docs/notificacoes.md)

Ideia do dono (26/11): levar para o Google Agenda, automaticamente, o que é **longo ou urgente**. Exemplos: um incidente crítico aberto vira um bloco "agora", um prazo de cartão vira um evento, uma janela de manutenção ou uma renovação de SSL/domínio vira um lembrete. Seria um canal a mais em `@aero/notify`, ao lado do push, com regra por site do que vai para a agenda. Login Google com escopo só de eventos (`calendar.events`), um calendário próprio "Aero" e o evento atualizado/removido quando o incidente fecha. Feito em 30/11 com o escopo menor `calendar.app.created` (só o calendário "Aero"), incidentes e prazos de cartões. Renovação de SSL/domínio entra quando houver o dado de validade.

## Parte 5 — Conectores II: Azure, Supabase, MongoDB Atlas, Render (✅ Render 30/11; Azure e Atlas 28/12)

```
Implemente os conectores Azure, MongoDB Atlas e Render no Aero (o Supabase já entrou na Parte 3), somente leitura, seguindo o mesmo padrão dos conectores AWS/Cloudflare.

- Render: considere o plano free que "dorme" após 15 min ocioso — estado "Dormindo" (verde apagado), sem gerar alerta, como já previsto no design.
- Atlas: métricas do cluster e alerta quando o cluster para de enviar métricas.
- Supabase (já feito): falta só conexões e tamanho do banco, se houver como ler sem a senha do banco.
- Azure: App Service, VMs e custo.
- ✅ 01/12: a Visão geral não usa mais apps/web/lib/mock.ts fora do modo demonstração (provedores, incidentes, custos, tráfego, diagnóstico).
- Testes com fixtures, sem rede.

Atualize CHANGELOG e docs; liste as credenciais mínimas de cada provedor. Pare.
```

### GitHub no quadro (✅ 01/12, token só de leitura lido a cada 1 min; GitHub App com webhook fica para a Parte 7)

### Ideia guardada (03/12): tráfego, IPs e abuso, sempre por API e sem código no site

- **Render grátis:** a API só dá o volume de requisições por status (`/v1/metrics/http-requests`), sem IPs. Com isso dá para fazer o **alerta de pico** (requisições ou 4xx/5xx muito acima do normal) sem acordar o serviço. Antes, confirmar que o Render grátis informa as séries (`npm run status -w @aero/db -- --integracoes`).
- **IPs e abuso:** os logs de requisição do Render (`/v1/logs?type=request`, com o IP no texto da linha) só existem no workspace **Pro**, com limite de 30 chamadas por minuto e 100 linhas cada.
- **Caminho recomendado:** domínio próprio com a **Cloudflare grátis** na frente do Render e leitura pela API de Analytics da Cloudflare (IPs que mais acessam, países, páginas, erros), com token "Zone Analytics: Read".
- O dono escolheu deixar para depois.

## Parte 6 — Claude: MCP próprio e ações com aprovação (tela e configurações ✅ 30/11; 6a ✅ 03/12; 6b ✅ 06/12; 6c ✅ 08/12; 6d ✅ 08/12)

Dividida em quatro (decisão de 03/12):
- **6a ✅ 03/12:** diagnóstico sob demanda na página do incidente: `@aero/mcp` dentro do worker, `submit_diagnosis`, fontes verificadas, teto e gasto.
- **6b ✅ 06/12:** diagnóstico automático dos críticos (1 min de espera, reaproveita o mesmo problema em 6 h, paga o dono primeiro), `doc_snippets` + `search_docs_cache`, `provider_facts` (9 fatos conferidos) + `get_provider_limits`, `get_costs`. Fica para depois: push "Claude diagnosticou" e comparação de custo com o mês anterior.
- **6c ✅ 08/12:** `propose_action` → `ai_actions` → aprovação na tela (o push "Claude sugere" abre a página) → execução com credencial de escrita separada. Ações escolhidas pelo dono: Render (reiniciar, refazer deploy), Oracle (reiniciar, ligar VM), AWS (reiniciar EC2), Cloudflare (limpar cache). Detalhes em `docs/claude-integration.md` §6.
- **6d ✅ 08/12:** `aero-mcp` como servidor MCP em `POST /api/mcp` (HTTP, token pessoal) + ponte stdio para o Claude Desktop; instruções do Aero entregues na conexão; `list_incidents`, `list_actions` e `propose_action` (só sugere). Refinada no mesmo dia: todas as organizações por token, `list_sites`, `get_incident_history`, `get_alert_setup`, `get_uptime`, travas testadas com o Claude real (20 cenários), ponte em arquivo único. Com a URL pública da Parte 7: OAuth para o claude.ai e o celular, e o worker pode usar o conector MCP da API. Detalhes em `docs/claude-integration.md` §1.

```
Implemente a fase 5 do Aero conforme docs/claude-integration.md (leia o documento inteiro antes).

- packages/mcp (`aero-mcp`) com as ferramentas descritas, tetos de tokens, seleção de campos, respostas determinísticas e isolamento por organização.
- Diagnóstico de incidente no worker usando a API do Claude com o MCP, com fontes oficiais obrigatórias e saída estruturada.
- `propose_action` só cria registro em ai_actions; execução apenas após aprovação humana na UI ou no push, com credenciais de escrita separadas.
- Orçamento de IA por organização e registro de uso.
- Testes do MCP (contratos, tetos, isolamento) e do fluxo proposta → aprovação → execução.

A chave da API é de cada conta (decisão de 30/11): a pessoa cadastra a própria chave do console.anthropic.com numa tela da conta, cifrada com @aero/crypto como as chaves de nuvem, testada antes de salvar e nunca devolvida. Sem chave, o Claude fica desligado para aquela conta. Num site compartilhado, cada diagnóstico usa a chave de quem pede. O diagnóstico automático é opcional por pessoa (desligado por padrão), mostra uma estimativa de custo por mês antes de ligar e tem teto mensal em dólares. Atualize CHANGELOG e docs. Pare e resuma.
```

## Parte 7 — Lançamento pessoal (preparada ✅ 06/12; subir seguindo `docs/deploy-oracle.md`)

```
(01/12 já feito: limites de requisição no login e na API, cabeçalhos de segurança, pool do Supabase.) Prepare o Aero para uso pessoal em produção: deploy (proponha opções com custo), HTTPS, backups do Postgres com teste de restauração, rotação de MASTER_KEY, cabeçalhos de segurança, rate limit na API e no login, logs e monitoramento do próprio Aero.
Comece me apresentando um plano com as opções de hospedagem e custos; não execute nada externo antes da minha aprovação.
```

Decidido em 06/12: **Oracle Cloud Always Free em São Paulo** (VM A1, 2 OCPUs e 12 GB) com Docker Compose (web, API, worker, Redis, **Postgres + TimescaleDB**) + Caddy para HTTPS. O banco **sai do Supabase** para a VM: migrar os dados, backup diário com `pg_dump` para um bucket privado do Object Storage (até 5 GB para caber nos 20 GB grátis), teste de restauração. A integração Oracle já existe para monitorar a própria VM. Falta: **domínio próprio** (para o HTTPS e para o **Resend enviar e-mail a qualquer pessoa**: hoje, sem domínio verificado, só chega no e-mail do dono).
