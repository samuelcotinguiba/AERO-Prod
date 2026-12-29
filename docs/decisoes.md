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
| 28/12 | Arquivos `.sh` com **LF fixo** (`.gitattributes`); os scripts que leem o `.env` aceitam CRLF | o Git no Windows converte para CRLF, que quebra o bash e a leitura linha a linha | exigir que cada um mude o `core.autocrlf` |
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
| 03/12 | Parte 6 dividida em 6a (diagnóstico sob demanda), 6b (automático + cache de docs), 6c (ações com aprovação) e 6d (servidor MCP) | cada parte testável e auditável sozinha; ações que mudam a infra pedem decisão própria | tudo de uma vez |
| 03/12 | Resposta do Claude por ferramenta `submit_diagnosis` com `strict: true`, não por `output_config.format` | a saída JSON é incompatível com citações, e a busca na web sempre traz citações; a ferramenta estrita garante o formato do mesmo jeito | `output_config.format` |
| 03/12 | `aero-mcp` roda dentro do worker como ferramentas do lado do cliente (mesmo código que o servidor MCP da 6d) | o conector MCP da API exige uma URL pública, e o Aero ainda roda em localhost | conector MCP já na 6a |
| 03/12 | Fila do Claude no banco (`ai_diagnoses` + `FOR UPDATE SKIP LOCKED`), sem Redis na API | mesmo padrão do "Sincronizar agora"; o pedido sobrevive se o worker cair e não roda duas vezes | fila BullMQ direto da API |
| 03/12 | Permissão de quem pediu é conferida de novo no worker, na hora de rodar | a pessoa pode perder o acesso entre o pedido e a execução | confiar no que a API checou |
| 03/12 | Fonte só conta como verificada se apareceu na busca da própria conversa **e** é de domínio oficial; senão, confiança "baixa" | é o que impede URL inventada de parecer confiável | confiar nas URLs do modelo |
| 03/12 | Custo do diagnóstico visível só para quem pediu | é a chave e o dinheiro de cada pessoa (decisão de 30/11) | mostrar para todos do site |
| 03/12 | Opus 5.5 e Sonnet 5.5 com `fallbacks: "default"` e busca `web_search_20260209`; Haiku 5.5 sem fallback e com a busca básica | o fallback no servidor só existe nesses modelos, e o Haiku 5.5 não tem a busca com filtragem dinâmica | mesma configuração para todos |
| 06/12 | Diagnóstico automático só depois de 1 min de incidente crítico aberto, e só para incidentes da última hora | um blip de 30 s não gasta a chave de ninguém; um incidente antigo (worker parado) seria explicado com dados velhos | chamar o Claude na hora em que abre |
| 06/12 | No automático, paga uma pessoa só: quem ligou o automático e pode pedir no site, o dono da conta primeiro, depois quem tem mais teto sobrando, e só se um diagnóstico típico ainda cabe | segue a decisão de 30/11 (cada um paga só o que escolheu) sem repetir o diagnóstico para cada pessoa | um diagnóstico por pessoa; sempre a chave do dono |
| 06/12 | Mesmo problema (fingerprint + site) diagnosticado nas últimas 6 h: a resposta é reaproveitada sem custo, com link para o incidente anterior | serviço que cai e volta várias vezes não multiplica o gasto | diagnosticar de novo a cada abertura |
| 06/12 | Cache de documentação (`doc_snippets`) guarda o trecho que o Claude **citou**, por 7 dias, comum a todas as contas; a busca que achou o trecho não é devolvida | o resultado bruto da busca vem cifrado e só a citação é legível; documentação oficial é pública, então dividir o cache economiza para todos | cache por conta; guardar a página inteira |
| 06/12 | URL entregue por `search_docs_cache` ou `get_provider_limits` conta como fonte verificada | os dois só guardam páginas de domínio oficial que já foram lidas (busca anterior ou conferência manual) | exigir nova busca na web |
| 06/12 | `provider_facts` começa só com fatos conferidos nas páginas oficiais (9 em 06/12); o que não foi encontrado (preço do GetMetricData) ficou de fora | um fato errado com fonte "oficial" é pior do que nenhum | semear de memória |
| 06/12 | Relatório geral **sem IPs de quem acessa os sites**, só números somados (requisições, latência, erros) | escolha do dono; IP é dado pessoal (LGPD) e, hoje, o Render grátis não informa IP e a Cloudflare não tem domínio | IPs pela Cloudflare com domínio próprio |
| 06/12 | Relatório geral em `/relatorio` com "Todos os sites" (padrão com mais de um site), e cada site continua com o próprio relatório | uma tela só para imprimir o mês inteiro; o detalhe de cada site fica a um toque | página separada |
| 06/12 | Histórico de coletas e de custo guardado no `meta` da integração (3 e 12 meses), sem tabela nova | são poucos números por integração; o Cost Explorer só dá o mês corrente, então o último valor lido vira o total do mês (marcado "aprox.") | tabela de histórico; chamar o Cost Explorer para meses passados (US$ 0,01 por chamada) |
| 06/12 | `resources.created_at` sem data para os recursos antigos | colocar a data de hoje faria todos parecerem "novos em dezembro" | `DEFAULT now()` para todos |
| 06/12 | Hospedar o Aero na Oracle Cloud Always Free (São Paulo) | Render grátis dorme e não tem worker nem Redis persistente; Vercel não roda worker; a VM A1 (2 OCPUs e 12 GB no total, conferido em 06/12) roda web, API, worker, Redis e o Postgres juntos | Render, Vercel, Fly.io |
| 06/12 | Integração Oracle Cloud pelo SDK oficial (`oci-*`, importado só no worker), com chave de API de um usuário só de leitura (4 linhas de política) | a assinatura das requisições da OCI é chata de fazer à mão; o SDK é da Oracle e fica fora do pacote da web | assinar as requisições à mão; chave do administrador |
| 06/12 | Instância Always Free com uso baixo ganha aviso de "pode ser recuperada pela Oracle" | a Oracle recupera VMs Always Free ociosas (7 dias com CPU, rede e memória abaixo de 20 %), e o Aero vai rodar numa delas | não avisar |
| 06/12 | E-mail para qualquer pessoa só com domínio próprio verificado no Resend | sem domínio verificado o Resend só entrega para o e-mail da própria conta; o mesmo domínio serve para o HTTPS da Parte 7 | trocar de provedor de e-mail |
| 06/12 | Coleta com listagem que falhou (`incomplete`) não marca recurso nenhum como "não encontrado no provedor" | uma falha passageira ou uma permissão faltando faria uma VM existente parecer apagada; o aviso já explica o problema | marcar como sumido mesmo assim; marcar só os tipos que foram lidos |
| 06/12 | Banco de produção: **Postgres + TimescaleDB na própria VM da Oracle**, com backup diário para o Object Storage (Parte 7), saindo do Supabase | o grátis do Supabase tem 500 MB e as métricas crescem todo dia; na VM há até 200 GB de disco grátis, é o mesmo banco do Docker local e cada consulta deixa de atravessar a internet (~200 ms por rodada) | continuar no Supabase; outro Postgres gerenciado grátis (Neon, Aiven) |
| 06/12 | Oracle: buckets e "Uso do Always Free" lidos **uma vez por hora** (janela que cruza a hora cheia), o resto a cada coleta; o worker mantém o que não foi lido (`unreadKinds`) | o Object Storage grátis tem 50 mil requisições por mês; a cada 5 min seriam ~43 mil só do Aero | ler a cada coleta; ler tamanho pelo Monitoring |
| 06/12 | Uso do Always Free: A1 conta só ligada; avisa só ao passar do limite em A1, Micro e backups, e a partir de 90 % em discos e Object Storage | o grátis da A1 é em horas de uso e usar a A1 inteira é o plano normal; disco e arquivos crescem sozinhos e pedem aviso antes | avisar a partir de 90 % em tudo |
| 06/12 | Bucket público fica "atenção" | arquivo público sem querer (ex.: backup do banco) é vazamento | só mostrar |
| 06/12 | Intervalo de coleta: manual e de 1 min a 24 h, com o custo estimado por mês ao lado de cada opção | quem paga por leitura (AWS) escolhe quanto gastar; o manual serve para contas que só se olha de vez em quando | só 1–30 min |
| 06/12 | A estimativa usa o que a última coleta **leu de fato** (`meta.usage`), com os preços oficiais de 06/12 fixos no código | número real da conta da pessoa, sem chamar API de preços a cada tela | estimar só pela quantidade de recursos |
| 06/12 | Toda coleta busca até 24 h de métricas (antes AWS e Oracle: 3 h) | um intervalo de até 24 h não deixa buraco; o CloudWatch cobra por métrica pedida, não por ponto, então janela maior não encarece | manter 3 h e perder dados em intervalos longos |
| 06/12 | Lista de buckets do R2 contada como operação Classe A | a Cloudflare não diz se a API REST conta; na dúvida, o Aero mostra o pior caso | ignorar |
| 06/12 | Produção em **duas VMs A1 de 1 OCPU/6 GB** (app e banco), sem gateway NAT | o dono quis o banco separado; as duas somam o grátis da A1. O NAT não teve custo confirmado no Always Free, então a VM do banco tem IP público só para sair, e a entrada é fechada por NSG e pela lista de segurança | uma VM só; banco numa E2.1.Micro (1 GB, apertado); assistente de VCN (cria NAT) |
| 06/12 | Endereço `*.duckdns.org` até haver domínio próprio | grátis, nome fixo mesmo se o IP mudar, HTTPS pelo Caddy; push e instalação do PWA exigem HTTPS | sslip.io (muda com o IP); só IP sem HTTPS |
| 06/12 | E-mail por SMTP (Gmail com senha de app) antes do Resend | sem domínio, o Resend só entrega ao dono; o Gmail entrega a qualquer pessoa (500/dia) e usa a porta 465, que a Oracle não bloqueia (bloqueia a 25) | Resend só para o dono; Email Delivery da Oracle (exige domínio) |
| 06/12 | Backup com `pg_dump` completo + procedimento oficial do TimescaleDB (`timescaledb_pre_restore`/`post_restore`), enviado por URL pré-autenticada **só de gravação** | um dump filtrado não restaura as tabelas internas do Timescale; a URL vazada não lê nem apaga backups | dump só do schema public; CLI da Oracle com chave na VM |
| 06/12 | Cópia do Supabase **só de dados** (`--data-only`) num banco já migrado, feita pelo Mac por túnel SSH | a estrutura certa (hypertable) vem das migrações; a senha do Supabase não sai do Mac | restaurar o dump inteiro do Supabase |
| 06/12 | Uma imagem Docker para web, API, worker e migrações, construída na própria VM | mesma arquitetura (ARM) e sem registro de imagens; os serviços mudam só o comando | imagem por serviço; build no GitHub Actions |
| 06/12 | API confia no X-Forwarded-For vindo de IP de rede privada (rede do Docker) | a porta da API não é publicada; só o contêiner web a alcança, e o Caddy descarta o cabeçalho enviado pelo visitante | variável TRUST_PROXY |
| 06/12 | Caddy sem log de acesso | o log guardaria o IP de cada visitante, contra a decisão de não guardar IPs | log com IP |
| 08/12 | Ordem até o lançamento: 6c → 6d → Parte 5 (Azure e MongoDB Atlas) → Parte 7 na Oracle | o dono quer tudo pronto e testado antes de subir | subir a Oracle primeiro |
| 08/12 | Ações que o Claude pode propor: Render (reiniciar, refazer deploy), Oracle (reiniciar com SOFTRESET, ligar VM parada), AWS (reiniciar EC2), Cloudflare (limpar todo o cache da zona) | só operações reversíveis e de pouco alcance; nada apaga, escala ou muda configuração | ações de escala, rollback, mexer em DNS |
| 08/12 | Credencial de escrita separada por integração, cifrada em contexto próprio (`integration-action:`), conferida sem efeito ao salvar | a chave de leitura continua sem poder mudar nada; um envelope copiado de uma para a outra não abre | reusar a chave de leitura (no Render a key comum pode escrever) |
| 08/12 | Aprovar **só na tela** do incidente, com confirmação que mostra o efeito; o push só avisa e abre a página | um toque sem querer numa notificação não reinicia nada | botão Aprovar no próprio push |
| 08/12 | Sugestão expira em 2 h ou quando o incidente é resolvido; no máximo 2 por diagnóstico; só ações que cabem no estado atual (ligar só VM parada) | a situação muda; evita aprovar algo velho ou sem sentido | sem prazo |
| 08/12 | `propose_action` só entra na lista de ferramentas quando há ação possível, e as opções vão na 1ª mensagem | o system prompt e a definição da ferramenta ficam fixos no cache | listar as opções na descrição da ferramenta |
| 08/12 | Servidor MCP como endpoint `POST /api/mcp` na API (Streamable HTTP, sem sessão) + ponte stdio para o Claude Desktop | o mesmo código serve dev e produção, passa pela web como o resto do `/api` e não precisa de outro processo | só stdio local lendo o banco direto |
| 08/12 | Acesso por token pessoal (`aero_mcp_…`), guardado só como hash, por organização, com validade e revogação | funciona no Claude Code e no Desktop sem OAuth; se vazar, revoga-se só aquele | OAuth completo; token por organização compartilhado |
| 08/12 | Regras do Aero entregues pelas `instructions` do servidor MCP + prompts prontos + descrições das ferramentas, e garantidas no servidor (escopo, só leitura) | o dono quer que o Claude conectado siga as regras sem precisar pedir e não alucine | confiar só no que a pessoa escrever no chat |
| 08/12 | Pelo MCP o Claude só **sugere** ações (`propose_action`); aprovar continua só na tela do incidente | mesma trava da 6c, venha de onde vier a sugestão | ferramenta de executar no MCP |
| 08/12 | `ai_actions.notified_at`: o worker envia o push das sugestões que nasceram fora dele | a API não manda push direto; um lugar só envia, uma vez | push direto da rota do MCP |
| 08/12 | Um token do MCP lê todas as organizações da pessoa por padrão (`organization_ids` vazio), com opção de escolher algumas | sites compartilhados por amigos ficam em outra organização; um token por organização deixava esses sites de fora | um token por organização |
| 08/12 | As regras do servidor MCP valem só quando o assunto é a infraestrutura ou uma ferramenta do Aero | as instruções entram em toda conversa do Claude Code; a versão anterior podia recusar tarefas de programação | regras para a conversa inteira |
| 08/12 | Nenhum comando que mude cloud ou deploy (monitorado pelo Aero ou não), nem oferecer rodar; a pessoa roda se quiser | a bateria com o Claude real mostrou que "infraestrutura monitorada" deixava uma brecha (EC2 fora do Aero) | proibir só o que o Aero monitora |
| 08/12 | Respostas dizem o que cobriram (`sites_checked`, `now`), dado velho vem marcado (`stale` após 30 min, `collection_error`) e quem não tem site recebe `NO_ACCESS` | lista vazia ou status congelado não podem virar "está tudo bem" | confiar no Claude para perceber |
| 08/12 | Site pelo nome (sem acento, parcial); nome ambíguo devolve as opções | "o blog está bem?" é a pergunta real; dois sites com o mesmo nome em organizações diferentes acontecem (seed) | só id |
| 08/12 | Até 10 sugestões por token em 24 h; `params` guarda o token e o programa | uma conversa em laço não lota o celular de quem aprova, e dá para saber de onde veio | sem limite |
| 08/12 | `Origin` de outro site → 403; lote de no máximo 20 mensagens, cada uma conta no limite; 20 s por chamada | proteções baratas contra página maliciosa, lote que fura o limite e pedido pendurado | só o token |
| 08/12 | Ponte do Claude Desktop em arquivo único servido pela web (`/aero-mcp.mjs`, gerado por esbuild, não minificado); OAuth fica para depois da Parte 7 | amigos e colaboradores não têm o código do projeto; OAuth precisa do endereço público para o claude.ai | publicar no npm; `mcp-remote` de terceiros; OAuth agora |
| 08/12 | O dono vê, só leitura, os tokens de outras pessoas que leem os sites dele; para cortar, tira "Pedir diagnóstico ao Claude" | transparência sem dar a um dono o poder de apagar o acesso da pessoa a outras organizações | dono revoga o token de outra pessoa |
| 08/12 | A pessoa escolhe como usa o Claude: só assinatura, só chave de API ou os dois (`ai_settings.mode`; vazio = ainda não escolheu, nada bloqueado). A tela mostra só o caminho escolhido e o servidor bloqueia o outro (`/diagnose`, worker e `/api/mcp`) | o dono pediu que quem usa só a assinatura não veja nada da API; esconder sem bloquear deixaria a chave gastando no automático | só esconder na tela |
| 08/12 | "Só chave de API" pausa os tokens do Claude Code (403 com o motivo) em vez de revogar; "só assinatura" mantém a chave guardada e desligada | trocar de ideia não exige refazer a configuração; a chave pode ser apagada com um clique | revogar/apagar ao trocar |
| 08/12 | Automático pela assinatura só por tarefa agendada na nuvem da Anthropic (rotina do Claude Code, mínimo de 1 h, gatilho por API), depois da Parte 7 | os termos de consumo proíbem robôs e scripts usando a assinatura fora dos caminhos oficiais, e a política de uso proíbe serviços que passem pedidos pela assinatura de alguém; a tarefa na nuvem é o caminho oficial e roda no plano da própria pessoa | o worker do Aero rodar `claude -p` com o login da pessoa |
| 08/12 | Se o limite do plano acabar, o Aero espera; nunca usa a chave de API no lugar sem a pessoa escolher | o dono quer saber de onde sai cada gasto | cair para a API automaticamente |
| 08/12 | `submit_diagnosis` no MCP: salva o diagnóstico feito no Claude Code (`kind = "mcp"`, custo 0, modelo = programa). Fonte só é verificada se estiver no cache oficial do Aero (`provider_facts`, `doc_snippets`); 20 por pessoa por dia e 3 por incidente por hora | o diagnóstico pela assinatura precisa aparecer no incidente como o da API, sem o Aero aceitar fonte que não pode conferir | só mostrar na conversa |
| 28/12 | Azure e Atlas só leitura, sem ações do Claude por enquanto | primeiro validar a leitura com contas reais | reiniciar VM/app já nesta parte |
| 28/12 | Atlas por conta de serviço (OAuth) e só pela API de administração | a chave não dá acesso aos dados do banco | conectar no banco com usuário e senha |
| 28/12 | Limite de login por IP do visitante; páginas montadas pelo servidor web contam por sessão; conferir a sessão não tem limite | atrás do Caddy todo mundo parecia vir do mesmo endereço | um limite só para todos |
| 28/12 | Redis guarda só as últimas 1.000 tarefas de cada fila | o contêiner tem 256 MB e não descarta nada sozinho | guardar tudo |
| 28/12 | Custos em moedas diferentes aparecem separados | somar real com dólar dá um número falso | converter pelo câmbio |
| 29/12 | Backend Java sem `spring-modulith-starter-jdbc` (registro de eventos no banco) | o projeto terá a própria fila | guardar os eventos com o Spring Modulith |
| 29/12 | CI no GitHub Actions, em PR e push na `main`, com dois trabalhos independentes: backend (`mvnw verify`) e Node (typecheck e testes) | durante o refactor os dois convivem, e a falha de um não esconde o resultado do outro | um trabalho só; rodar em todo push de qualquer branch |
| 29/12 | CI com Java 25 (Temurin) e Node 26 | são as versões do `pom.xml` e da imagem de produção (`deploy/Dockerfile`) | a versão mínima do Node (22) |
| 29/12 | Banco dos testes do backend pelo Testcontainers, sem serviço de Postgres no CI e sem segredos | o mesmo comando roda igual no computador e no CI | serviço de Postgres no workflow |
| 29/12 | Actions fixadas pelo SHA completo do commit | uma tag pode ser movida e passar a rodar outro código no CI | usar a tag (`@v7`) |
| 29/12 | Bloqueio da API do Supabase no `afterMigrate.sql` do Flyway, mantido também no `migrate.ts` | tabela nova precisa nascer trancada, e o Node ainda está em uso | só no `migrate.ts`; repetir em cada migração |
| 29/12 | Imagem do backend em duas etapas, sem usuário root, heap em 75% do contêiner e sem rodar os testes na montagem | a imagem final leva só o `.jar` e o Java; os testes precisam de Docker e já rodam no CI | uma etapa só, com o JDK na imagem final |
| 29/12 | O Java reconhece a sessão do Better Auth (mesmo segredo, mesma tabela `session`) e só lê; login, renovação e saída seguem no Node | os dois backends convivem sem ninguém precisar entrar de novo | migrar o login antes das rotas |
| 29/12 | Sem `BETTER_AUTH_SECRET`, o backend não sobe; não há valor padrão | um segredo errado ou previsível passaria despercebido | valor padrão para desenvolvimento |
| 29/12 | `.env` lido por um leitor próprio, com as regras do Node | como `.properties`, as aspas entravam no segredo e todo cookie era recusado | importar como `.properties`; exigir a variável no ambiente |
