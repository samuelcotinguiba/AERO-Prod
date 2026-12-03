# Registro de decisões

Formato: decisão · por quê · alternativa descartada. Datas em 2026.

## Produto

| Data | Decisão | Por quê | Descartado |
|---|---|---|---|
| 25/11 | Uso pessoal primeiro, arquitetura pronta para SaaS | lançar rápido sem refazer depois | SaaS desde o início |
| 25/11 | Notificações por **PWA + Web Push** | instala no celular sem loja de apps | app nativo; Telegram |
| 25/11 | Claude: diagnóstico + ações **só com aprovação** | segurança nas contas de cloud | só leitura; ações automáticas |
| 25/11 | Incluir **Render** e o estado **"Dormindo"** | planos free desligam por inatividade — não é queda | tratar como "fora do ar" (alarme falso) |
| 25/11 | Compartilhamento **por site** | cuidar de sites com amigos diferentes sem expor o resto | por integração; organização inteira |
| 25/11 | **Papéis prontos + ajuste fino** | simples de entender, flexível quando precisa | só papéis; permissões avulsas |
| 25/11 | Convite **só para o e-mail convidado e verificado** | link vazado ou encaminhado não serve | qualquer pessoa com o link |
| 25/11 | **Validade do convite escolhida na hora** (48 h / 7 d / 30 d) | cada convite tem um contexto | prazo fixo |
| 25/11 | Convidado vê a **mesma Visão geral filtrada**, com seletor de site | uma tela só, alterna entre sites | tela própria por site |
| 25/11 | Feedback do convidado: push, comentários, histórico e resumo por e-mail | acompanhar sem precisar abrir o painel | — |
| 25/11 | **Colaboradores** = mesmo site, novo papel **Desenvolvedor** | o site vira o projeto inteiro: construir e operar no mesmo lugar | área de projetos separada |
| 25/11 | Quadro com cartões completos, comentários e @menções, incidente → cartão, colunas personalizáveis | não precisar de Trello/Jira à parte | colunas fixas |
| 25/11 | **Claude cria cartões de incidentes sozinho** (padrão: só críticos), sem duplicar, dentro do orçamento de IA | resposta contínua a incidentes | só manual |
| 25/11 | Integrar GitHub, deploys e Claude no quadro | não sair da plataforma | só o quadro |
| 25/11 | Quadro no celular: **uma coluna por vez** com abas e deslizar, "Mover para…" no cartão | arrastar entre colunas numa tela pequena é impreciso | rolagem horizontal igual ao desktop |
| 25/11 | Quadro com **"Todos os sites"** (colunas por tipo, site no rodapé do cartão); cada site mantém o seu quadro | ver tudo o que está em andamento num lugar só, sem misturar as tarefas | um quadro único para todos |
| 25/11 | Quadro acessível pelo **menu "Quadro"** e por um atalho em cada site | um clique de qualquer lugar | só dentro do site |
| 25/11 | Seletor de site com ponto laranja/âmbar e o motivo | ver de relance qual site precisa de uma olhada | sem indicação |
| 25/11 | Permissões de dev ajustáveis: quadro, código e deploy, logs e ambiente, infra | cada colaborador com o acesso certo; deploy e nomes de env desligados por padrão | papel fixo |
| 26/11 | Uma permissão **"Comentar"** vale para incidentes e cartões (no cartão, junto com ver o quadro): o **operador comenta** | quem acompanha o site também conversa sobre as tarefas; tirar "comentar" no ajuste fino vale para os dois | só quem edita cartões comenta neles |
| 26/11 | Editar comentário: só o autor, **até 24 h** | corrigir erro sem reescrever a história da conversa | edição sem limite |
| 26/11 | Uptime: **"fora do ar" só após 2 falhas seguidas**; volta na 1ª resposta boa | um soluço da rede não pode acordar ninguém de madrugada | alertar na 1ª falha |
| 26/11 | Intervalos fixos de **30 s, 1 min e 5 min**; até 20 endereços por site | simples de escolher e barato de rodar numa instalação pessoal | intervalo livre |
| 26/11 | Endereços **internos recusados em produção** (localhost, 10.x, 192.168.x, metadados da nuvem) | o servidor não pode ser usado para sondar a própria rede | aceitar qualquer URL |
| 26/11 | Cabeçalhos do Uptime **cifrados** e nunca devolvidos à tela (só os nomes) | permite monitorar rotas com token sem expor o token | guardar em texto |
| 26/11 | Métricas brutas por **7 dias**, resumos por hora por **90 dias**; backup **sem** as brutas | cabe num banco pequeno e grátis e o backup fica com KB; nada que a tela mostra se perde | guardar tudo por 90 dias |
| 26/11 | @menção só vale para quem **lê aquela conversa** | não vazar que o cartão existe, nem notificar quem não pode abrir | mencionar qualquer membro do site |

## Técnica

| Data | Decisão | Por quê | Descartado |
|---|---|---|---|
| 25/11 | TypeScript ponta a ponta (Next.js + Fastify + BullMQ) | coleta de APIs é I/O; um idioma só; SDKs bons | backend em Python |
| 26/11 | Desenvolvimento no **Docker local**, dados reais no Supabase; consultas independentes sempre em paralelo | do Brasil até o Supabase em us-east-1 cada consulta leva ~220 ms; em produção o servidor fica ao lado do banco | programar direto no Supabase; mudar o Supabase para São Paulo |
| 26/11 | Sessão em **cache de 5 min** (cookie assinado do Better Auth) | com o banco longe, cada pedido gastava ~1 s só para confirmar o login | consultar o banco a cada pedido |
| 26/11 | **TLS obrigatório** fora do computador e **API REST do Supabase trancada** (RLS + sem acesso anon) | o banco fica na internet; a chave pública do projeto não pode ler nada do Aero | depender de `?sslmode` e da configuração manual do painel |
| 26/11 | **Login obrigatório por padrão** em toda tela não pública, sessão confirmada com a API, falha fechada | ninguém abre nada digitando um endereço; a API continua barrando os dados por conta própria | só checar se o cookie existe |
| 26/11 | `.env` **fechado para o Claude Code**; só o dono edita, com `env:check`/`env:sync` mostrando só nomes | as chaves reais de produção vão morar ali | o agente ler nomes e valores |
| 25/11 | PostgreSQL + **TimescaleDB** próprio | séries temporais com compressão e retenção | Supabase como banco principal |
| 26/11 | **TimescaleDB opcional**; banco real no **Supabase Free** (projeto separado) por enquanto | custo zero agora; retenção curta dispensa o Timescale. Ponto fraco aceito: se o Supabase cair, o Aero não registra a queda dele. Rever na produção (VPS) | Timescale obrigatório; VPS já |
| 25/11 | npm workspaces (não pnpm) | pnpm não estava instalado; evitar instalação global | pnpm |
| 25/11 | Better Auth (e-mail, Google, GitHub, Apple, passkey, 2FA) | self-hosted, plugins prontos, organizações | auth própria |
| 25/11 | Arrastar e soltar com **dnd-kit** (mouse, toque e teclado) | maduro e acessível | arrastar nativo do HTML (ruim no celular) |
| 25/11 | Um sistema de **comentários único** (incidentes e cartões) | menções, notificações e histórico iguais nos dois | tabelas separadas |
| 25/11 | Permissões por site em **pacote próprio** testado | Better Auth não tem escopo por site | papéis só da organização |
| 25/11 | Web faz proxy de `/api/*` para a API | cookies no mesmo domínio e callbacks OAuth corretos | CORS entre portas |
| 25/11 | Claude com **MCP próprio**, escopo de especialista, fontes oficiais obrigatórias; Opus 5.5 com esforço baixo/médio | economia de tokens e anti-alucinação (ver `claude-integration.md`) | Sonnet por padrão (decisão de custo fica com o dono) |
| 27/11 | Conectores de nuvem com **uma passada** (`sync` = descoberta + métricas) | a chave fica aberta o menor tempo possível; menos chamadas | descobrir e coletar em jobs separados |
| 27/11 | **Cursor de coleta** por integração; só períodos fechados | sem métrica repetida, sem buracos depois de o worker ficar parado | pedir "últimos N min" a cada coleta (duplica) |
| 27/11 | AWS a cada **10 min**, custo 2×/dia, previsão calculada no Aero | `GetMetricData` e Cost Explorer são pagos; o dono já tinha `GetMetricData` na política | `GetMetricStatistics` (exigiria mudar a política); 5 min (dobro do custo) |
| 27/11 | Integração guarda o **site onde foi conectada** (sem FK) | quem gerencia um site não puxa recursos de outro; só o dono cruza sites | integração só da organização (qualquer gestor veria tudo) |
| 27/11 | Supabase antecipado para a Parte 3 | a chave já existia e o padrão é o mesmo | esperar a Parte 5 |
| 27/11 | Recurso parado de propósito não "adormece" o card inteiro | uma EC2 desligada não pode esconder as que estão no ar | pior estado puro |
| 27/11 | SDK oficial da AWS, em entrada separada `@aero/connectors/cloud` | assinatura e paginação corretas; o site não carrega o SDK | assinar SigV4 à mão |
| 27/11 | Envelope cifrado **amarrado ao dono** (AAD do GCM: organização + provedor ou uso); v1 continua abrindo | quem escreve no banco não move chave entre contas | só cifrar (envelope trocável) |
| 27/11 | Rotação com `MASTER_KEY_PREVIOUS` + `npm run keys:rotate`; auditoria `keys:audit` só com ✓/✗ | trocar a chave-mestra sem perder nada; conferir sem expor | KMS agora (fica para SaaS) |
| 27/11 | Quadro **otimista com fila por site** + cópia **só em RAM** (por usuário, só o confirmado, 10 min) | resposta instantânea sem corrida; nada fica no disco do navegador | `localStorage`/IndexedDB (fica no aparelho); recarregar tudo a cada mudança (lento) |

## Design

| Data | Decisão | Por quê | Descartado |
|---|---|---|---|
| 25/11 | Paleta escura do usuário + **Ember `#FF784F`** como assinatura | identidade quente sobre base fria | só tons frios |
| 25/11 | **Duas forças**: Mint = sistema vivo, Ember = precisa de você; âmbar = atenção | o validador mostrou mint≈lime e teal≈magenta para daltônicos | magenta para erro; lime como sinal |
| 25/11 | Laranja para incidentes, Aprovar e símbolo do Claude | tudo que pede ação da pessoa tem a mesma cor | Aprovar em mint |
| 25/11 | "Conectar/Novo site" **iridescente** | adicionar não é alerta | laranja |
| 25/11 | Verde vivo `#38EAC1` e apagado `#4A7366` (mesmo tom do mint) | ativo × dormindo legível, sem segundo verde concorrente | verde de status separado |
| 25/11 | Bolhas iridescentes mantidas (Aero refinado) | dão personalidade | remover bolhas |
| 25/11 | Esfera **líquida**: verde embaixo, âmbar no meio, vermelho em cima; laço sem emenda | feedback visual imediato; problema na superfície | problemas no fundo |
| 25/11 | Incidentes em **caixas legíveis** (o que aconteceu, onde, desde quando, próximo passo) | a lista em colunas espremia o título no celular | tabela |
| 25/11 | Transição **"pilha de vidro"** em todas as telas | movimento coerente com o vidro | sem transição |
| 30/11 | Regras de alerta **por site**, criadas sozinhas com padrões sensatos; só dá para editar as padrão (sem regra personalizada ainda) | cada site tem suas pessoas e sua tolerância; padrões cobrem 90% sem configurar | regras por organização; editor livre de regras |
| 30/11 | Mudar regras exige `integrations.manage`; ver exige `incidents.view` | regra ruim silencia alertas de todos: é configuração, não operação | `incidents.manage` (operador) |
| 30/11 | Push só para as pessoas do **site cuja regra abriu** o incidente | um recurso em dois sites não avisa duas vezes nem quem não pediu | todos os sites que têm o recurso |
| 30/11 | "Lento" e "Fora do ar" são condições separadas | um recurso fora do ar avisava duas vezes | "lento" incluir "fora do ar" |
| 30/11 | Resolvido à mão não reabre enquanto o problema continua (memória em `alert_state`) | evita incidente reabrindo a cada 30 s depois de alguém concluir o cartão | reabrir sempre |
| 30/11 | Push só para endereços dos serviços oficiais (Google, Apple, Mozilla, Microsoft) | o servidor faz POST no endereço da inscrição: sem lista, vira SSRF | aceitar qualquer https |
| 30/11 | Chaves VAPID geradas por `npm run push:keys` direto no `.env`, sem imprimir | a chave privada nunca aparece no terminal nem passa pelo agente | colar a saída do `web-push generate-vapid-keys` |
| 30/11 | Service worker sem cache offline | o Aero mostra dados ao vivo; nada privado fica no aparelho | cache offline das telas |
| 30/11 | Cartão automático marcado como do Claude e criado já agora (sem IA) | o quadro já tinha a opção "Claude cria cartões"; o diagnóstico entra na Parte 6 | esperar a Parte 6 |
| 30/11 | Cópia do acesso de cada pessoa na memória da API (30 s), apagada em toda mudança de acesso | cada chamada custava 2 consultas a ~200 ms; o servidor continua checando tudo, só que contra a cópia | sem cópia; cópia no navegador |
| 30/11 | Leituras pesadas (uptime 15 s, métricas de nuvem 1 min) reaproveitadas por chave de ids já autorizados | os dados só mudam a cada coleta; a chave impede servir dados a quem não pode vê-los | cache por usuário; sem cache |
| 30/11 | Uptime: "lento" só após 3 respostas lentas seguidas; volta após 2 rápidas | um site no Render respondendo perto de 1,5 s alternava lento ↔ normal a cada poucos minutos | subir o limite padrão; média móvel |
| 30/11 | Supabase: falha da API REST ignorada só quando a Data API está desligada no projeto | quem usa o Postgres direto (como o Aero) desliga a Data API; isso não é queda | ignorar sempre a API REST; filtro manual |
| 30/11 | R2 dentro do conector da Cloudflare (mesmo token), opcional | quem usa só R2 ou só domínios não precisa de dois cadastros; sem permissão de R2 não é erro | conector separado para R2 |
| 30/11 | Bucket R2 sempre "saudável"; tamanho guardado no recurso | bucket não cai sozinho (a saúde do R2 é da Cloudflare); o tamanho vem de uma medida que não sai toda hora | status pelo uso; tamanho só nas métricas |
| 30/11 | Render monitorado pela API (deploys, eventos de queda, suspensão), sem chamar o serviço | o Uptime HTTP mantinha o serviço free acordado e gastava as 750 h grátis | Uptime HTTP com intervalo longo; "deixar dormir" no uptime |
| 30/11 | Render free sem falha = saudável com nota, não "Dormindo" | a API não informa se a instância está dormindo; dormir não é queda | marcar todo free como Dormindo |
| 30/11 | Deploy que falhou com versão anterior no ar = atenção; sem versão no ar = fora do ar | o Render mantém a versão anterior quando um deploy falha | todo deploy falho = fora do ar |
| 30/11 | Intervalo de coleta por integração: 1, 5, 10 ou 30 min | cada provedor tem um ritmo; mais rápido só antecipa o estado, as métricas seguem o período do provedor | intervalo fixo por provedor |
| 30/11 | Recurso apagado no provedor: removido só pelo botão, não sozinho | apagar histórico é decisão da pessoa; sumir por engano numa falha do provedor não pode apagar dados | apagar automático depois de X dias |
| 30/11 | Render free sem instância rodando = Dormindo | é o único sinal da API de que o serviço dormiu, e consultar não o acorda | Uptime HTTP (acorda o serviço) |
| 30/11 | Incidentes detalhados antes do Claude | a página de incidente é onde o diagnóstico aparece, e o mesmo resumo é o contexto que o Claude lê | integrar o Claude primeiro |
| 30/11 | Claude com a **chave de API de cada conta** (cadastrada na tela, cifrada como as chaves de nuvem), não uma chave nossa no `.env` | cada pessoa paga o próprio uso, e o Aero não vira custo nem alvo; a assinatura Claude Pro/Max não serve, precisa de chave do console.anthropic.com | `ANTHROPIC_API_KEY` única no `.env` |
| 30/11 | Num site compartilhado, **cada diagnóstico usa a chave de quem pede**; o automático é opcional por pessoa (desligado por padrão), com estimativa de custo e teto mensal | cada pessoa controla e prevê o próprio gasto; ninguém gasta a chave do outro | chave do dono do site; automático sempre ligado |
| 30/11 | Chave do Claude conferida só pelo formato ao salvar; a prova real é a primeira chamada | testar exigiria uma chamada à API a cada troca; a chave já é cifrada e presa ao usuário | chamar `models.list` ao salvar |
| 30/11 | Gasto do mês somado de `ai_usage` (custo calculado do uso que a API devolve) | número exato por chamada, sem depender do painel da Anthropic | estimar pelo número de diagnósticos |
| 30/11 | Google Agenda com o escopo `calendar.app.created` (calendário próprio "Aero") | o Aero não precisa ler a agenda da pessoa; menor permissão possível | `calendar.events` (todos os calendários) |
| 30/11 | Agenda conectada por pessoa, separada do "Entrar com Google" | dá para usar com login por e-mail e com outra conta Google; a permissão de agenda só é pedida a quem quer | pedir o escopo no login |
| 30/11 | Só entra na agenda o incidente ainda aberto na sincronização; resolvido fica como histórico e não é mais mexido | blips de 1 minuto não poluem a agenda; o histórico não some | criar todos, inclusive os já resolvidos |
| 30/11 | Sincronizar por comparação (o que deveria estar × o que pusemos), a cada 2 min, com ids de evento fixos | se o worker cair no meio, a próxima rodada corrige sem duplicar | enviar um evento a cada mudança (fila) |
| 01/12 | Manutenção não desliga a observação: só impede de abrir incidente; se ainda estiver quebrado no fim, abre na hora | não perder um problema real que sobrou da manutenção | desligar as regras no período |
| 01/12 | Limites de requisição em memória, sem pacote novo (Better Auth para login, limitador próprio para a API) | um processo só, sem depender de internet para instalar; troca por Redis no deploy se houver mais de uma instância | @fastify/rate-limit |
| 01/12 | Pool de 5 conexões por processo no pooler de sessão do Supabase, com ociosas fechadas em 20 s | o pooler aceita 15 clientes; com 10 + 10 faltava conexão em momentos de carga | pooler de transação (porta 6543) |
| 01/12 | Código dos cartões editável por quadro, único na conta, com os antigos guardados | "LOJA" era igual para toda loja; trocar não pode desligar branches antigas | prefixo fixo |
| 01/12 | GitHub por token fine-grained só de leitura, lido a cada 1 min (não GitHub App com webhook, por enquanto) | o Aero roda em localhost e o GitHub não alcança webhook; ETag deixa a leitura quase de graça | GitHub App + webhook (volta na Parte 7, com endereço público) |
| 01/12 | PR aberto → Revisão, mergeado → Feito, só na mudança de estado e nunca na primeira leitura | o quadro anda sozinho sem brigar com quem move à mão, e conectar não reorganiza nada | só mostrar o PR |
| 01/12 | Links de código no cartão só com `code.view` | a permissão existia, mas o quadro mandava os links para qualquer pessoa que o via | deixar visível para todos |
| 01/12 | Cartão arquivado é apagado de vez 30 dias depois (com comentários); a agenda segue os mesmos 30 dias para histórico e prazos vencidos | o pedido do dono: não acumular o que já foi resolvido | guardar arquivados para sempre |
| 01/12 | "Os meus" na Agenda inclui cartões sem responsável | num quadro pessoal ninguém se atribui, e o prazo sumia da agenda | só atribuídos a mim |
| 30/11 | Banco e servidor na mesma região (sugestão: São Paulo, sa-east-1) | a distância até o banco dominava o tempo das telas | manter us-west-2 |
| 03/12 | Relatório do mês vira PDF pela impressão do navegador (`@media print`), sem gerar PDF no servidor | sem dependência pesada (Chromium/PDF) na API; o navegador já salva como PDF no celular e no computador | gerar PDF no servidor |
| 03/12 | Disponibilidade do relatório pelo agregado por hora (`metrics_hourly`), ponderada pelas checagens | o agregado fica 90 dias, e o bruto só 7; o tempo fora do ar é uma estimativa na resolução das checagens | ler o bruto (só 7 dias) |
| 03/12 | Mês do relatório contado no horário de Brasília (UTC−3) | o dono e os sites estão no Brasil; um incidente às 22 h do dia 31 pertence ao mês certo | mês em UTC |
