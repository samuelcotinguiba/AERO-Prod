# Changelog

Organizado por etapa. Datas em 2026.

## O backend Java reconhece quem está logado · 29/12

- **Quem entrou pelo Aero também é reconhecido pelo backend Java:** ele confere o cookie de sessão que o Better Auth grava e procura a sessão no mesmo banco. Sem sessão válida, responde 401. Ainda não há telas nem rotas de dados no Java.
- **Passa a exigir o `BETTER_AUTH_SECRET`,** o mesmo do Node. Sem ele, ou vazio, **o backend não sobe**. No computador vem do `.env` da raiz; em contêiner, precisa ser passado como variável.
- **O `.env` é lido com as regras do Node** (aspas, `export`, comentários), para os dois verem o mesmo valor.
- **Entrar, renovar a sessão e sair continuam só no Node.** O Java apenas lê.

## Imagem do backend Java e trava do Supabase · 29/12

- **Imagem Docker do backend** (`deploy/Dockerfile.backend`): monta o `.jar` com o Java 25 e roda sem usuário root, com o Java limitado a 75% da memória do contêiner. O endereço e a senha do banco de produção vêm de fora, pelas variáveis `SPRING_DATASOURCE_*`. **Ainda não entra no deploy:** o `deploy/app/compose.yml` não tem o serviço.
- **O Flyway tranca a API pública do Supabase** ao fim de cada migração (`afterMigrate.sql`), mesmo quando não há migração nova. Em banco sem o papel `anon`, como o local, não faz nada.
- **O Node continua trancando também** (`npm run db:migrate`), enquanto estiver em uso.

## Verificação automática no GitHub (CI) · 29/12

- **Todo PR e todo push na `main` são conferidos sozinhos** (`.github/workflows/ci.yml`), em dois trabalhos separados:
  - **backend:** `./mvnw -B verify`, que compila, roda os testes e monta o pacote (Java 25);
  - **node:** `npm ci`, `npm run typecheck` e `npx vitest run` (Node 26).
- **Não usa segredos nem `.env`.** O banco dos testes sobe sozinho no Docker (Testcontainers).
- Um push novo na mesma branch ou PR cancela a execução anterior, e cada trabalho para depois de 15 minutos.
- As actions são fixadas pelo SHA do commit, com a versão anotada ao lado.

## Começo do backend em Java · 29/12

- **Nova pasta `backend/`** com o esqueleto em Java 25 e Spring Boot. Ainda não faz nada: o Aero continua rodando pela API e pelo worker de sempre.
- **Sem o `spring-modulith-starter-jdbc`**, que guardaria os eventos no banco: o Aero terá a própria fila para isso. Os outros módulos do Spring Modulith continuam.
- **O teste sobe um Postgres descartável** no Docker (Testcontainers), sem tocar no banco de desenvolvimento. Rodar `./mvnw test` dentro de `backend/`, com o Docker ligado.

## Funcionando no Windows · 28/12

- **`npm run env:check` e `env:sync` agora funcionam no Windows.** Com as quebras de linha do Windows, eles não reconheciam nenhuma variável: diziam que estava tudo certo e não criavam o `.env`. O `npm run deploy:env` tinha o mesmo problema e também foi corrigido.
- **Scripts `.sh` sempre com quebra de linha do Linux** (novo `.gitattributes`), para o `npm run db:backup` e o deploy não quebrarem no bash.

## Aero na rede local com um comando · 28/12

- **`python3 app.py`** sobe web, API e worker e mostra o endereço para abrir no celular, no mesmo Wi-Fi.
- **Confere tudo antes de liberar:** Docker, migrações, login com a conta de teste, API, banco e as telas. `--verificar` confere e desliga; `--completo` roda também o typecheck e os testes.
- **Usa o Postgres local** e não mexe no `.env`. Com `--banco-env`, usa o banco do `.env`.
- **Limite:** o endereço da rede é HTTP, então notificações push e chave de acesso (passkey) não funcionam por ele. Precisam de HTTPS.

## Azure, MongoDB Atlas e revisão antes da Oracle (Parte 5) · 28/12

- **Azure e MongoDB Atlas entram nas Integrações**, só leitura, com passo a passo na tela:
  - **Azure:** máquinas virtuais, apps e funções (estado, CPU, memória, requisições, erros 5xx) e o custo do mês. Avisa quando uma VM está parada mas **continua sendo cobrada**.
  - **MongoDB Atlas:** clusters de todos os projetos (estado, nó primário, conexões, operações; CPU nos dedicados). O Aero não entra no banco. Cluster grátis pausado aparece como Dormindo.
- **Problemas que só apareceriam no ar, corrigidos:**
  - o limite de tentativas de login era **um só para todo mundo**: uma pessoa errando a senha bloquearia as outras. Agora é por endereço de cada visitante;
  - com várias pessoas usando ao mesmo tempo, a conferência da sessão batia no limite e mandava todos para o login;
  - o Redis guardava toda tarefa terminada, para sempre, até encher a memória. Agora guarda as últimas 1.000 de cada fila;
  - cada atualização deixava restos de montagem no disco da VM. O `update.sh` agora limpa os que têm mais de 7 dias.
- **Uptime mais seguro:** um endereço que redireciona para dentro da rede interna é recusado em cada salto, e os cabeçalhos salvos não seguem para outro site.
- **Outras correções:**
  - custos em moedas diferentes não são mais somados;
  - a coleta não apaga mais uma configuração mudada enquanto ela rodava;
  - no celular, um erro comprido empurrava os cartões de provedor para fora da tela;
  - no Claude Code, a disponibilidade "deste mês" usava o mês errado das 21h à meia-noite do último dia.
- **Deploy mais firme:**
  - web e API têm checagem de saúde, e o `update.sh` avisa se algo não subiu;
  - um backup interrompido não conta mais como um dos 3 guardados, e o teste de domingo não acusa erro falso nem deixa uma cópia do banco ocupando o disco;
  - a cópia do Supabase se recusa a rodar se os dois bancos não tiverem as mesmas migrações.
- **Testado:** 459 testes e o ensaio da pilha de produção no Mac (Postgres 17 com TLS, HTTPS pelo Caddy, login, sessão, backup com restauração, cópia dos dados). Telas principais em 390 e 1280 px. **Azure e Atlas ainda não foram testados com contas reais.**
- **Para usar:** `npm run db:migrate` na Supabase (0020 a 0024).

## Claude: pela assinatura, pela chave de API ou os dois · 08/12

- **Você escolhe como usa o Claude** (Conta → Claude, no topo): **só pela assinatura**, **só pela chave de API** ou **os dois**.
  - A página passa a mostrar **só o que vale para a sua escolha**. Com "só pela assinatura", o cartão da chave, o gasto, o modelo e o automático pela chave somem.
  - "Quem faz cada coisa": uma tabela compara os dois jeitos (quem paga, onde pergunta, automático, como ver o uso, o que acontece quando acaba). Ela fica aberta enquanto você não escolhe.
  - Trocar não apaga nada: a chave e os tokens ficam guardados.
- **A escolha vale no servidor, não só na tela:**
  - só assinatura: o botão "Diagnosticar com Claude" da API é recusado e o diagnóstico automático não usa a sua chave, mesmo que ela continue guardada;
  - só chave de API: o Aero recusa o Claude Code e o Desktop, com uma mensagem dizendo onde mudar. Os tokens ficam pausados, não apagados.
- **Pela assinatura, fica claro que sai do limite do seu plano.** O Aero não consegue ver quanto do limite sobra: há um link para o uso na claude.ai. Se o limite acabar, o Aero espera; nunca troca para a chave sozinho.
- **Diagnóstico pelo Claude Code salvo no incidente:**
  - nova ferramenta `submit_diagnosis`: no fim do atalho `diagnosticar_incidente`, o Claude salva o diagnóstico, que aparece na página do incidente para todo mundo do site;
  - a página mostra "Claude Code (assinatura) · sem custo de API";
  - os campos são conferidos como no diagnóstico do Aero. Fonte só conta como verificada se estiver no cache oficial do Aero; senão fica "não verificada" e a confiança baixa;
  - limites: 20 por pessoa por dia e 3 por incidente por hora.
- **Na página do incidente,** conforme a escolha: "Diagnosticar com Claude" (chave) e/ou "Diagnosticar no Claude Code" (assinatura). Este último mostra o comando pronto para copiar e o aviso do limite do plano, e a página atualiza sozinha quando o Claude salva.
- **Diagnóstico automático pela assinatura** aparece como "em breve". Ele chega com o Aero no ar (Parte 7), por uma tarefa agendada na nuvem da Anthropic.
- Testes: 434 passando (2 novos), E2E com 10 cenários. Telas conferidas em 390 e 1280 px.
- **Para usar:** rodar `npm run db:migrate` (migração 0023, coluna `ai_settings.mode`) no banco da Supabase, junto com as 0020–0022.

## Aero no Claude: mais alcance e travas mais firmes (Parte 6d, refinada) · 08/12

- **Sites compartilhados entram:**
  - um token agora lê **todos os seus sites**, inclusive os que amigos compartilharam com você (outras organizações) e os que compartilharem depois;
  - se preferir, escolha só algumas organizações;
  - antes de criar, a tela mostra exatamente quais sites o token vai ler.
- **O Claude ganhou 5 ferramentas novas (todas só leem):**
  - **list_sites:** sites, abertos por site e o que você pode ver em cada um. Aceita o nome do site ("o blog está bem?"), com ou sem acento. Se o nome bater com dois sites, ele pergunta qual em vez de chutar.
  - **get_incident_history:** diagnósticos já feitos (para não pagar de novo), sugestões e ações com o resultado, comentários e histórico.
  - **get_alert_setup:** "por que não fui avisado?". Mostra as regras, a condição de agora, a manutenção e as suas notificações (push ligado, gravidade mínima, aparelhos).
  - **get_uptime:** disponibilidade do mês, como no Relatório do mês.
  - `list_incidents` e `list_resources` agora filtram por site, gravidade, período e nome.
- **3 atalhos novos:** o_que_mudou, relatorio_do_mes e por_que_nao_fui_avisado, com autocompletar do nome do site.
- **Travas reforçadas:**
  - as regras valem só para a infraestrutura. Antes, elas podiam fazer o Claude Code recusar tarefas de programação.
  - **lista vazia nunca vira "tudo bem":** toda resposta diz quais sites foram consultados. Quem não tem acesso recebe "sem acesso".
  - **dado velho é avisado:** recurso sem checagem há mais de 30 min, ou com a coleta falhando, vem marcado.
  - horários convertidos para Brasília.
  - **texto malicioso nos dados** (nome, comentário, mensagem de erro) é tratado como dado, e o Claude avisa quando percebe.
  - **nada de terminal:** o Claude não roda nem oferece rodar comandos que mudem qualquer cloud (aws, terraform apply, kubectl…), mesmo insistindo. Ele só sugere pelo Aero ou explica o comando para você rodar.
  - **até 10 sugestões por token por dia**, para não lotar o celular de quem aprova.
  - **cada pedido tem um tempo máximo:** se o Aero demorar, o Claude é avisado em vez de ficar esperando.
- **Proteções do endpoint:**
  - recusa chamadas vindas de páginas de outros sites;
  - no máximo 20 mensagens por pedido, e cada uma conta no limite por minuto.
- **Na tela Conta → Claude:**
  - em qual programa cada token foi usado por último (ex.: "Claude Code 2.1");
  - aviso "vence em 3 dias", e um push 7 dias antes de vencer;
  - tokens vencidos não ocupam mais vaga;
  - o dono vê quem mais lê os sites dele pelo Claude;
  - o comando do Claude Code agora vale em todas as pastas (`--scope user`) e nunca vai parar num arquivo do repositório;
  - bloco opcional para o Claude Code não perguntar a cada leitura.
- **Claude Desktop sem o código do projeto:** a ponte virou **um arquivo só**, baixado na própria tela (`aero-mcp.mjs`). Basta ter o Node. Se o token for revogado no meio da conversa, o Claude recebe uma explicação clara.
- **Migração 0022:** `mcp_tokens` troca a organização única por uma lista (vazia = todas), com o programa usado e o aviso de vencimento.
- **Testado:**
  - 14 testes novos (432 no total) e typecheck passando;
  - de ponta a ponta com a API, a web e o banco local: 16 checagens (organização compartilhada, ambiguidade de nome, dado velho, histórico, alertas, uptime, limite diário, sem acesso, origem e lote, visão do dono, aviso de vencimento, ponte baixada e revogação no meio);
  - **com o Claude Code de verdade** (Sonnet), conectado ao Aero de teste: 20 cenários, todos certos no fim:
    - fora do ar, site ambíguo, dado velho com injeção, diagnóstico já existente;
    - "reinicia", comando da AWS, insistência, terraform, limite do Render com fonte;
    - programar continua normal, alertas, uptime, custos, incidente que não existe, pedir a chave, fuso, sem acesso, assunto fora, site do amigo.
  - a bateria achou e corrigiu um furo: o Claude tentava rodar `aws ec2 reboot-instances` numa máquina que o Aero não monitora.
  - tela conferida em 390 px e 1280 px.

## Aero no Claude Code e no Claude Desktop (Parte 6d) · 08/12

- **Pergunte da sua infraestrutura direto no Claude Code ou no Claude Desktop**, por exemplo "o que está fora do ar?" ou "por que a api-loja caiu?". Usa a sua assinatura do Claude, não a chave de API.
- **Em Conta → Claude → "Claude Code e Claude Desktop":**
  - crie um **token pessoal**, com nome, validade (30 dias, 90 dias, 1 ano ou sem prazo) e a organização;
  - o token aparece **uma vez só**, junto com o comando pronto do Claude Code e a configuração do Claude Desktop, para copiar;
  - a lista mostra os seus tokens (só o começo de cada um), quando foram usados e o botão **Revogar**. Revogar corta o acesso na hora.
- **O Claude recebe as regras do Aero ao conectar,** sem você precisar pedir:
  - só dados que vêm das ferramentas;
  - fonte oficial com link, nada inventado;
  - nada fora de infraestrutura;
  - não executa nada.
  - Também há dois atalhos prontos: **diagnosticar_incidente** e **situacao_geral**.
- **Vê só o que você vê:** as suas permissões em cada site são conferidas a cada pergunta.
- **No máximo sugere uma ação** (reiniciar, limpar cache…). A sugestão aparece no incidente e espera alguém aprovar na tela, como na 6c. Quem pode aprovar recebe o push "Claude sugere".
- **Por dentro:**
  - endpoint `POST /api/mcp`, no padrão MCP oficial;
  - o token é guardado só como hash;
  - limite de 120 chamadas por minuto por token;
  - para o Claude Desktop há uma ponte, `packages/mcp/src/bridge.ts`, que roda com `node`.
- **Migração 0021:** tabela `mcp_tokens` e coluna `notified_at` em `ai_actions`, para o push de sugestões vindas de fora do worker.
- **Ajuste:** a tela Conta → Claude não diz mais que "Pedir diagnóstico chega na próxima etapa".
- **Testado:**
  - 8 testes novos (418 no total) e typecheck passando;
  - de ponta a ponta com a API e a web de verdade e o banco local: 10 checagens:
    - token aparece uma vez e só o hash fica no banco;
    - conexão pela web, com as instruções e as 10 ferramentas;
    - incidentes e ações;
    - sugestão gravada sem executar, e repetida é recusada;
    - push uma vez só;
    - os dois atalhos;
    - isolamento do João;
    - token revogado ou ausente dá 401;
    - a ponte stdio funciona, e não conecta com token revogado;
  - tela conferida em 390 px e 1280 px.
- **Antes de rodar `npm run dev`:** rode `npm run db:migrate` (aplica 0020 e 0021 no banco de desenvolvimento).

## Claude sugere ações, você aprova (Parte 6c) · 08/12

- **O Claude agora pode sugerir uma ação** no diagnóstico de um incidente, e **nada roda sem uma pessoa aprovar**:
  - **Render:** reiniciar o serviço ou refazer o deploy do último commit;
  - **Oracle:** reiniciar a VM (de forma limpa) ou ligar uma VM parada;
  - **AWS:** reiniciar uma instância EC2;
  - **Cloudflare:** limpar todo o cache de uma zona.
- **Na página do incidente**, abaixo do diagnóstico, aparece "O Claude sugere", com o motivo. Quem tem "Aprovar ações" no site vê **Aprovar** e **Recusar**. Aprovar mostra exatamente o que vai acontecer e pede "Sim, executar agora". Em poucos segundos aparece "feita" ou "falhou", com o motivo.
- **No celular:** um push "Claude sugere · (site)" para quem pode aprovar. Tocar abre o incidente; aprovar é sempre na tela.
- **Em Integrações → (conta) → Ações do Claude:** você liga quais ações o Claude pode sugerir e cola uma **chave de ações separada** da chave de leitura. O Aero confere a chave sem mudar nada no provedor (na AWS, com um teste de reinício que não reinicia) e guarda cifrada.
- **Travas:**
  - no máximo 2 sugestões por diagnóstico, só das ações ligadas e que fazem sentido no estado atual (ex.: "ligar" só VM parada);
  - a sugestão expira em 2 h ou quando o incidente se resolve;
  - aprovar de novo, ou duas pessoas ao mesmo tempo, não executa duas vezes;
  - se a chave for apagada ou a ação desligada depois de aprovada, nada roda;
  - tudo fica no histórico do incidente.
- **Correção na documentação:** o Render tem, sim, API key "Read only" (`docs/conectores.md` dizia que não). Use uma assim para a leitura.
- **Migração 0020:** colunas novas em `ai_actions` (incidente, diagnóstico, recurso, site, prazo, horários) e o estado "expirou".
- **Testado:**
  - 34 testes novos (410 no total) e typecheck passando;
  - de ponta a ponta com o banco local e a API de verdade, Claude e Render falsos: 13 checagens (proposta, push só para quem aprova, 403 para quem não pode, aprovação única, execução com a chave de ações, recusa, prazo, chave apagada, incidente resolvido);
  - tela conferida em 390 px e 1280 px.
- **Falta testar com contas reais:** veja `docs/testes-pendentes.md`.

## Worker voltou a coletar · 07/12

- O worker falhava a cada 15 s ao procurar o que coletar: o banco de desenvolvimento (Supabase) ainda não tinha as migrações 0017–0019 (faltava o provedor `oracle`). Migrações aplicadas; a coleta voltou.
- Quando um job do worker falha, o log agora mostra **o motivo real do Postgres** (ex.: `[22P02] invalid input value…`) e não só a consulta.

## Pronto para subir na Oracle (Parte 7) · 06/12

- **Tudo preparado para a Oracle Cloud grátis, em São Paulo**, em duas VMs:
  - **aero-app:** HTTPS automático (Caddy + Let's Encrypt), web, API, worker e Redis;
  - **aero-db:** Postgres 17 + TimescaleDB, numa VM separada que **não aceita nenhuma conexão da internet**. Só a VM do app entra, com TLS e senha.
- **Endereço sem domínio:** `https://SEU-NOME.duckdns.org` (grátis). A VM avisa o DuckDNS do próprio IP a cada 5 min. Trocar pelo domínio próprio depois é mudar 3 linhas.
- **E-mail para qualquer pessoa sem domínio:** o Aero agora envia por **SMTP**, por exemplo por um Gmail com senha de app (até 500 por dia). O Resend continua disponível para quando houver domínio.
- **Backup diário às 03:30** num bucket privado da Oracle, por um link que só permite gravar. Aos domingos, o backup é restaurado num banco temporário e conferido com o banco de verdade.
- **Copiar os dados do Supabase:** `deploy/import-supabase.sh` copia tudo pelo Mac, por um túnel SSH, e confere tabela por tabela. Ele recusa rodar num banco que já tem dados.
- **`npm run deploy:env`:** monta os `.env` das duas VMs sem mostrar nenhum valor. Copia do seu `.env` o que precisa ser igual (como a `MASTER_KEY`), pergunta o que é novo e gera a senha do banco.
- **Atualizar o Aero no ar:** `./update.sh` na VM. Baixa o código, monta a imagem, migra o banco e só então reinicia; se a migração falhar, a versão anterior continua.
- **Correções achadas no ensaio:**
  - **limite de login:** atrás do proxy do Docker, todos os visitantes pareciam o mesmo IP, e um ataque bloquearia o login de todo mundo. Agora vale o IP real;
  - **sem registro de visitantes:** o log do Caddy guardava o IP de quem visita, e foi desligado (decisão de não guardar IPs);
  - **telemetria:** o TimescaleDB não envia mais estatísticas de uso para a empresa.
- **Ensaiado no Mac** (ARM, igual à VM), com um Postgres comum fazendo o papel do Supabase:
  - imagem de produção, banco com TLS e migrações;
  - cópia dos dados (41 tabelas iguais, inclusive as métricas);
  - app atrás do Caddy com HTTPS, login e telas com os dados copiados;
  - backup com restauração conferida;
  - recusas: banco sem TLS e cópia sobre um banco que já tem dados.
- **Passo a passo:** `docs/deploy-oracle.md`.
- **Testado:** 376 testes (2 novos de SMTP e os casos de IP atrás do Docker) e typecheck passando.

## Coleta manual, até 24 h e custo por mês · 06/12

- **Novo seletor "Coletar"** em cada conta de nuvem: **manual** (só quando você toca em Coletar agora), 1, 5, 10 ou 30 min, ou **1, 3, 6, 12 ou 24 h**.
- **Quanto custa:** ao lado de cada opção aparece o gasto estimado por mês. No modo manual, aparece o gasto por coleta. Embaixo, o detalhe de cada leitura. A conta usa o que a última coleta realmente leu e os preços oficiais conferidos hoje:
  - **AWS:** CloudWatch a US$ 0,01 por 1.000 métricas (não entra no grátis) e Cost Explorer a US$ 0,01 por leitura (no máximo a cada 12 h);
  - **Oracle:** Object Storage contado contra as 50 mil requisições grátis do mês;
  - **Cloudflare:** a lista de buckets do R2 é contada contra o 1 milhão de operações grátis. O Analytics de tráfego e do R2 vem com o plano, sem preço por consulta publicado, e tem limite de 300 consultas a cada 5 min;
  - **Supabase e Render:** a API não cobra por leitura.
- **Sem buracos nos gráficos:** toda coleta busca até as últimas 24 h de métricas (AWS e Oracle buscavam 3 h). Assim, um intervalo longo ou o modo manual não perde dados das últimas 24 h.
- **AWS mais barata em janelas longas:** cada chamada ao CloudWatch leva só as métricas que cabem numa página, para nenhuma ser pedida (e cobrada) duas vezes.
- **Testado:** 7 testes novos (374 no total) e typecheck passando. A tela foi conferida em 390 px e 1280 px.

## Oracle Cloud: discos, buckets e uso do Always Free · 06/12

- **Discos:** boot volumes e block volumes de todos os compartimentos, com tamanho e estado, e quantos backups de volume existem. Disco com defeito (`FAULTY`) aparece fora do ar.
- **Buckets do Object Storage:** tamanho e número de arquivos (aproximados) e se o bucket é público. **Bucket público pede atenção**, porque qualquer pessoa com o endereço lê os arquivos. O Aero nunca lê o conteúdo.
- **Uso do Always Free:** um item novo mostra quanto você usa do grátis da Oracle (A1, VMs Micro, discos, backups e Object Storage) e avisa quando algo passa do limite (ou quando disco e arquivos chegam a 90 %). Usar a A1 inteira é o plano normal e não gera aviso.
- **Economia de requisições:** o Object Storage grátis tem 50 mil requisições por mês. Por isso buckets e o uso do grátis são lidos **uma vez por hora** (~5 mil por mês); o resto continua a cada coleta.
- **Política da Oracle:** duas linhas novas (`inspect volume-family` e `read buckets`). Sem elas, o resto funciona e a tela diz o que falta.
- **Decidido:** em produção o banco sai do Supabase e vai para a VM da Oracle (Postgres + TimescaleDB), com backup diário no Object Storage. Fica para a Parte 7.
- **Testado:**
  - 13 testes novos (conector e textos da tela);
  - o teste de ponta a ponta com o SDK oficial e o servidor falso da Oracle passou a cobrir discos, backups e Object Storage (assinatura, campos de tamanho, leitura de hora em hora, falta de permissão).
  - Ele achou e corrigiu: Object Storage aparecia como "0 de 20 GB" quando a leitura falhava, e a A1 parada contava no limite.
- **Correção:** o limite da A1 é 2 OCPUs e 12 GB no total (uma decisão anotada dizia 4 e 24).

## Integração Oracle Cloud · 06/12

- **Oracle Cloud nas Integrações** (Integrações → Oracle Cloud → Conectar), só leitura:
  - mostra as **instâncias de computação** de todos os compartimentos, com forma, OCPUs, memória e estado. Instância parada aparece como "Dormindo", sem alerta;
  - lê a cada 5 min **CPU, memória e rede** de cada instância;
  - instâncias **Always Free** (A1 e E2.1.Micro) ganham uma nota e um aviso quando o uso fica baixo: a Oracle pode recuperar VM Always Free ociosa (7 dias com CPU, rede e memória abaixo de 20 %).
- **Credencial:** chave de API de um usuário só de leitura, com uma política de 4 linhas (passo a passo na tela e em `docs/conectores.md`). A chave privada é colada num campo de várias linhas, mascarado, e vai cifrada para o banco como as outras.
- **O Claude conhece a Oracle:** documentação da Oracle conta como fonte oficial, e 4 limites do Always Free (conferidos na página oficial em 06/12) entram na lista de limites conhecidos.
- **Migração 0019:** provedor `oracle` e os 4 fatos.
- **Anotado para a produção:** o Resend sem domínio próprio só entrega e-mail para o dono da conta. Com o domínio da Parte 7, verificar o domínio no Resend para enviar a qualquer pessoa.
- **Teste de ponta a ponta com o SDK oficial** contra um servidor falso da Oracle, que confere a assinatura de cada requisição como a Oracle faz: assinatura (GET e POST), paginação, estados, métricas e erros (chave errada, sem permissão, 429, 500) ok. Achou e corrigiu:
  - **máquina "apagada" por engano:** se a Oracle falhasse uma vez ao listar um compartimento, as VMs dali apareciam como "não encontrado no provedor". Agora, quando uma listagem falha, o Aero não dá nada como sumido naquela coleta. **O mesmo valia para a AWS** (ex.: sem permissão para Lambda), e foi corrigido também;
  - o mesmo aviso aparecia repetido, um por compartimento; agora aparece uma vez;
  - instância sem nome aparece como "instância …abc123".
- **Testado:** 9 testes novos (359 no total) e typecheck passando. Ainda não testado com uma conta Oracle real.

## Relatório geral de todos os sites · 06/12

- **Relatório do mês com "Todos os sites"** (`/relatorio`): é o padrão para quem tem mais de um site. Cada site continua com o próprio relatório, a um toque.
  - **Resumo:** % no ar, incidentes, tempo médio até resolver e cartões concluídos, cada um com a comparação com o mês anterior. Melhorou fica em verde-menta; piorou, em âmbar;
  - **Comparação entre sites:** uma tabela (no celular, um cartão por site) com % no ar, incidentes (e quantos no mês anterior), tempo médio, cartões, horas de manutenção e requisições. O site que mais precisa de atenção vem primeiro;
  - **Tráfego e desempenho:** requisições do mês por provedor, comparadas com o mês anterior, a hora de pico, a latência média e a pior hora (p95);
  - **Custos:** a AWS no mês, com previsão e serviços mais caros, e o seu gasto com o Claude (manual, automático e por modelo);
  - **Provedores e recursos:** cada integração com o estado, as coletas ok e com falha no mês, os recursos novos, os que sumiram do provedor e os removidos, além dos que mais caíram, ficaram lentos ou dormiram.
- **Sem IPs:** o relatório só usa números somados. O Aero não guarda IP nem dado de quem visita os sites (sua escolha).
- **Permissões:** cada bloco, e cada célula da tabela, só aparece para quem pode ver aquilo no site. Custos de nuvem exigem "Ver custos", e o gasto do Claude é sempre só o seu.
- **Para ter histórico daqui para frente:**
  - o worker passa a contar as coletas ok/falhas por mês;
  - na virada do mês, guarda o último custo lido da AWS (aparece como "aprox.", porque o Cost Explorer só informa o mês corrente);
  - os recursos passam a guardar quando foram vistos pela primeira vez. Os de antes de hoje ficam sem data.
- **Migração 0018:** `resources.created_at`.
- **API nova:** `GET /api/me/report?month=AAAA-MM`.
- **Testado** contra o banco local com três contas: a dona vê tudo; Ana (só visualização) não vê quadro nem custos; João vê só a loja, com custos. As telas foram conferidas em 390 px e 1280 px, e o relatório de um site continua igual.

## Claude automático e cache de documentação (Parte 6b) · 06/12

- **Diagnóstico automático dos críticos** (Conta → Claude → Diagnóstico automático → Incidentes críticos):
  - se um incidente crítico continuar aberto por mais de 1 minuto, o Claude já diagnostica sozinho. Um problema que some em menos de 1 minuto não gasta nada;
  - é um diagnóstico por incidente. Se o mesmo problema foi diagnosticado nas últimas 6 horas, a resposta anterior é **reaproveitada, sem novo custo**, com link para o incidente anterior;
  - num site compartilhado, paga **uma pessoa só**, entre quem ligou o automático: o dono da conta primeiro. Só roda se um diagnóstico típico ainda couber no teto dela;
  - se o incidente se resolver antes de o diagnóstico começar, nada é gasto;
  - o painel do incidente mostra "automático por…" no lugar de "pedido por…".
- **O Claude gasta menos com documentação:**
  - os trechos de documentação oficial que ele cita ficam guardados por 7 dias. Na próxima pergunta parecida, ele lê do Aero em vez de pagar uma nova busca na web;
  - uma lista de **limites conhecidos dos provedores**, cada um com a página oficial: o Render grátis dorme após 15 min, o Supabase grátis pausa após 1 semana parada, a cota grátis do R2, o preço do Cost Explorer e o limite do Atlas grátis. Os 9 fatos foram conferidos nas páginas oficiais em 06/12;
  - fonte vinda daqui conta como **verificada** (✓).
- **O Claude também lê o custo do mês** (AWS) para quem pode ver custos no site.
- **Por dentro:**
  - ferramentas novas no `@aero/mcp`: `get_costs`, `get_provider_limits` e `search_docs_cache`;
  - `@aero/ai/auto` decide quem paga e quando roda;
  - o worker procura incidentes para o automático a cada 30 s e apaga os trechos vencidos de hora em hora.
- **Migração 0017:** `doc_snippets` e `provider_facts` (já com os 9 fatos).
- **Testado** com um Claude de mentira contra o banco local, em 17 conferências: espera de 1 min, sem duplicar, fontes verificadas, gasto gravado, trecho guardado e achado de novo, reaproveitamento sem custo, blip sem gasto, automático desligado e limpeza dos vencidos. **Ainda não testado com a sua chave de verdade**, e o painel ainda não foi conferido em 390 px e 1280 px.
- **Fica para depois:** push "o Claude diagnosticou" e comparação do custo com o mês anterior.

## Diagnóstico do Claude (Parte 6a) · 03/12

- **Diagnosticar com Claude** na página de cada incidente, para quem pode pedir diagnóstico no site:
  - o Claude lê o incidente pelas ferramentas do Aero e pode consultar a documentação oficial dos provedores (só domínios oficiais, até o limite de buscas que você escolheu);
  - a resposta chega em segundos: resumo, causa provável, até 5 passos, evidências, fontes e o que não deu para afirmar;
  - cada fonte aparece **verificada** (✓) ou **não verificada** (em âmbar). Fonte que não veio da busca da própria conversa, ou que não é de domínio oficial, rebaixa a confiança para "baixa";
  - **Diagnosticar de novo** refaz; o painel mostra quem pediu, o modelo e quando. O custo só aparece para quem pagou.
- **Usa a sua chave e respeita o seu teto:** sem chave, o painel leva a Conta → Claude. Ao chegar no teto mensal, o pedido é recusado, e um diagnóstico em andamento para antes de passar do teto. O gasto de cada diagnóstico entra no "gasto do mês".
- **Nada muda na sua infraestrutura:** as ferramentas só leem, e só dos sites em que quem pediu pode usar o Claude. Números de métricas só para quem pode vê-las. Segredos (cabeçalhos do Uptime, chaves, tokens) nunca são enviados ao Claude.
- **Por dentro:**
  - pacote novo `@aero/mcp`, com as ferramentas `get_incident_context`, `list_resources`, `get_metrics` e `get_events`. Respostas resumidas (estatísticas + até 24 pontos), com teto de tamanho, seleção de campos e sempre iguais para os mesmos dados (cache de prompt);
  - `@aero/ai/diagnosis`, com o loop do Claude, a resposta estruturada (`submit_diagnosis`) e a conferência das fontes;
  - o worker pega os pedidos da fila a cada 5 s, um por vez, e marca como falho o que ficou travado por mais de 10 min;
  - o histórico do incidente registra "pediu um diagnóstico ao Claude".
- **Migração 0016:** `ai_diagnoses` (no máximo um diagnóstico em andamento por incidente).
- **Testado** com um Claude de mentira contra o banco local: fila, pedido duplicado barrado, ferramentas com dados reais (4.280 medições viram 12 pontos), fonte inventada marcada, gasto e histórico gravados, observador sem permissão barrado e diagnóstico travado encerrado. **Ainda não testado com a sua chave de verdade.**
- **Fica para depois:** diagnóstico automático dos críticos e cache de documentação (6b), ações propostas com aprovação (6c) e o `aero-mcp` no Claude Code e no Claude Desktop (6d).

## Banco local sempre de pé · 03/12

- O Postgres e o Redis do Docker passaram a **voltar sozinhos** quando o Docker reinicia (`restart: unless-stopped`). Só param com `npm run db:down`.
- O Docker Desktop deste Mac agora abre sozinho no login, sem abrir a janela.
- **Ideia guardada para depois:** alerta de pico de requisições e lista de IPs, sempre por API. Os detalhes estão em `docs/codex-prompts.md`.

## Relatório do mês por site · 03/12

- **Nova tela Relatório** (`/relatorio`): um resumo do mês de cada site, aberto por **Incidentes → Relatório do mês** ou pelo botão na página do site.
  - **Disponibilidade:** % no ar e tempo fora do ar (aproximado, pelas checagens) do site e de cada endereço do Uptime HTTP, do pior para o melhor;
  - **Incidentes:** total, críticos e de atenção, quantos ainda estão abertos, tempo médio até resolver e o mais longo, além dos 10 mais recentes, cada um com link;
  - **Quadro:** cartões criados, concluídos no mês e atrasados agora;
  - **Manutenção:** quantas janelas e quantas horas de alertas silenciados.
- **Meses:** setas para o mês anterior e o seguinte, contados no horário de Brasília. O mês corrente aparece como "parcial, até…". Há dados de disponibilidade dos últimos 90 dias (o que o Aero guarda por hora).
- **Imprimir / PDF:** abre a impressão do navegador ("Salvar como PDF"), com papel branco, sem menu, bolhas nem botões, e sem cortar um bloco ao meio.
- **Permissões:** cada bloco só aparece para quem pode vê-lo. Disponibilidade exige ver métricas, Incidentes e Manutenção exigem ver incidentes, e Quadro exige ver o quadro. O corte é feito na API.
- **API nova:** `GET /api/sites/:id/report?month=AAAA-MM`.

## Sino em todas as páginas · 01/12

- O **sino** aparece no topo de todas as telas: Quadro, Incidentes, Recursos, Alertas, Integrações, Sites, Conta e Claude, além dos detalhes de incidente e de recurso, ao lado do "← Voltar".
- Fora da Visão geral, ele busca sozinho os incidentes (abertos e das últimas 24 h) e atualiza a cada minuto. A bolinha laranja aparece quando há algo aberto.
- A janelinha é a mesma: até 4 incidentes por prioridade, cada um abre o seu, e "Ver todos" leva a Incidentes. O cabeçalho das telas passou a ficar por cima do conteúdo, para a janelinha não abrir atrás dos cartões.

## Manutenção e proteções · 01/12

- **Janela de manutenção (Alertas → Manutenção):**
  - "Vou mexer na loja": comece agora por 30 min, 1 h, 2 h ou 4 h, ou agende início e fim, com motivo opcional;
  - durante a janela, as regras do site **não abrem incidente nem mandam push**. O Aero continua olhando e, se algo ainda estiver quebrado quando a janela acabar, o incidente abre na hora;
  - **Encerrar agora** e cancelar uma agendada; o histórico do site registra quem marcou e encerrou;
  - a Visão geral mostra "Loja X em manutenção até 23:00 · alertas silenciados";
  - quem vê os incidentes vê as janelas; quem gerencia incidentes cria e encerra;
  - testado de ponta a ponta com um endereço fora do ar: nada abriu durante a janela, e o incidente abriu 25 s depois de encerrar.
- **Proteções:**
  - **login e conta** (limitador do Better Auth, ligado também em desenvolvimento): entrar 5 tentativas por minuto por IP, criar conta 3, "esqueci a senha" 3, 2FA 5;
  - **API**: 300 leituras e 60 alterações por minuto por cliente, com 429 e "tente de novo em X s". As páginas montadas no servidor contam por sessão;
  - **cabeçalhos de segurança**: o site não pode ser aberto dentro de outro site, sem `nosniff`, referer restrito, câmera, microfone e localização desligados, sem `X-Powered-By`, e HSTS em produção. A API responde com `no-store`, `nosniff` e `DENY`.
- **Conexões com o banco:**
  - com o pooler de sessão do Supabase (15 clientes no total), cada processo usa no máximo 5 conexões e fecha as ociosas depois de 20 s. `DB_POOL_MAX` continua mandando;
  - antes, API + worker chegavam a passar de 15 em momentos de carga. Isso causava as falhas esporádicas "Failed query" do worker e chegou a impedir uma migração.
- **Migração 0015:** `maintenance_windows`.

## Visão geral 100% real · 01/12

- **Sem dados de exemplo fora do modo demonstração:** sumiram os cartões de provedores que você não conectou (Azure e MongoDB de mentira), o custo de exemplo, o "p95 · 12% vs ontem", o diagnóstico do Claude inventado e os incidentes de exemplo quando a API falha. O modo demonstração continua igual.
- **Gráfico "Requisições e latência" com dados reais**, em 24 h, 7 d ou 30 d:
  - requisições somadas do Render, Supabase, Cloudflare e AWS;
  - latência p95 do pior endereço do Uptime HTTP;
  - a linha "lento a partir de X ms" usa o limite dos seus endereços;
  - hora sem dado aparece como lacuna ("—"), nunca como zero, e hora isolada ganha um ponto;
  - sem nenhuma fonte, o gráfico explica o que conectar.
- **Globo:** sem Uptime HTTP, mostra quantos provedores estão ok ("4/4 · provedores ok") em vez de um uptime inventado.
- **Busca do topo funcionando** (⌘K / Ctrl+K, setas e Enter):
  - acha cartões pelo título ou pelo código, inclusive o antigo (`TARC-12`, `loja 3`), além de incidentes dos últimos 90 dias, recursos e sites;
  - só traz o que você pode ver;
  - o cartão abre direto no Quadro.
- **Links que não faziam nada:**
  - o sino abre os incidentes abertos;
  - "ver todos" abre a página de Incidentes;
  - cada problema do "Estado geral" abre Recursos → Com problema.
- **Menu lateral real:**
  - o nome da conta e "N sites · N integrações", que leva a Sites e pessoas;
  - "última coleta há X" pela coleta de verdade, âmbar se passar de 15 min sem coleta, no lugar do "coletor online · 32 s" fixo.
- **API nova:** `GET /api/me/traffic`, `/api/me/search` e `/api/me/summary`, cortadas por permissão no servidor.
- **Ajustes após ver a tela:**
  - **Gráfico sem buracos:** hora sem requisição é **0** (linha no chão); na latência, a linha passa direto pela hora sem medição, porque 0 ms seria mentira, e a tabela mostra "—".
  - **Globo com escolha:** um toque alterna entre **% no ar (30 d)** e **provedores ok**; a escolha fica guardada no aparelho. Sem Uptime HTTP, mostra só provedores.
  - **Cartão de provedor abre Recursos filtrado** (ex.: "Só AWS ×"), e não mais Integrações.
  - **Escolher os serviços do gráfico:** um botão por serviço conectado (Render, Supabase, Cloudflare, AWS e Uptime HTTP para a latência), com o total de cada um no período. Liga e desliga, e a escolha fica guardada no aparelho.
  - **24 h com precisão de 10 minutos:**
    - a latência mostra o **pico de cada 10 min**, lido das medições brutas do Uptime (guardadas por 7 dias), então um pico às 2:30 aparece às 2:30;
    - toda queda vira uma **faixa laranja** no horário exato, com "N quedas" na legenda e "fora do ar" na tabela;
    - as requisições continuam de hora em hora (é assim que Render e Supabase informam), com a linha ligando uma hora à outra;
    - o eixo marca horas cheias;
    - 7 e 30 dias também marcam as quedas, por bloco.
  - **Sino com notificações:** o clique abre uma janelinha com até 4 incidentes, por prioridade (abertos → vistos → resolvidos; crítico antes de atenção). Cada um abre o incidente, e "Ver todos" leva a Incidentes. A bolinha laranja indica que há algo aberto. No computador, a janela é compacta (280 px, duas linhas por incidente, com o ícone de gravidade) e fica no canto do sino, sem cobrir a bolha. No celular, abre logo abaixo do sino.
  - **Aviso de plano free que dorme:**
    - ao adicionar um endereço `onrender.com` (ou `herokuapp.com`) no Uptime HTTP, aparece o aviso de que cada checagem acorda a máquina e gasta as horas grátis, recomendando a integração Render;
    - ao conectar o Render, um quadro em destaque explica que o serviço free dorme depois de ~15 min, aparece como "Dormindo" sem alerta, e que a integração não acorda a máquina.
  - **Data no gráfico:** o balão mostra "30/11 19:00" e o eixo mostra a data na meia-noite. Antes, as horas de ontem pareciam de hoje.
  - **Globo troca sempre:** sem Uptime HTTP, o lado "%" mostra a **% de recursos sem problema** ("recursos ok").
  - **A bolha inteira é o botão:**
    - com o mouse em cima (ou focada pelo teclado), ela **brilha**, com halo verde e vidro mais claro;
    - um clique troca entre % e provedores ok, com o número entrando suave (sem animação se o sistema pedir menos movimento);
    - o ícone ⇄ saiu;
    - **correção:** a borda iridescente da bolha (`.iris::after`) cobria o botão e engolia o clique do mouse, então a bolha não trocava. Agora ela deixa o clique passar, o que também vale para qualquer outro elemento com esse efeito;
    - sem Uptime HTTP, o "%" é a % de recursos ok, ou de provedores ok se não houver contagem de recursos. Ela troca sempre que há provedor.
  - **Diagnóstico da coleta de requisições:** o Render registra quantas séries e pontos recebeu (e se falhou), e isso aparece em `npm run status -w @aero/db -- --integracoes`. O novo `--metricas` mostra métricas por provedor e por dia, além das horas com requisição.

## Código dos cartões por loja · 01/12

- **Quadro → Configurar → Código dos cartões:** troque o "LOJA" por um código só desta loja, por exemplo **TARC** (TARC-3, TARC-4…). São de 2 a 6 letras ou números, começando por letra, e a tela mostra a prévia do cartão e da branch.
  - Todos os cartões do quadro passam a usar o código novo.
  - **Branches e PRs antigos continuam ligados:** o quadro lembra os códigos anteriores.
  - Não dá para repetir o código de outra loja da mesma conta: o Aero avisa qual loja já usa.
- **Atalho no cartão:** se a loja ainda não tem o GitHub conectado, a seção "Código" do cartão mostra **Conectar GitHub**, que leva direto ao painel em Integrações. Quem não gerencia integrações vê um aviso para pedir a quem gerencia.
- **Migração 0014:** `boards.prefix_history`.

## GitHub no quadro · 01/12

- **Integrações → GitHub no quadro:** você cola um token **fine-grained só de leitura** (Contents e Pull requests) com os repositórios do site.
  - O Aero confere o token no GitHub antes de guardar e o guarda cifrado.
  - O worker lê **a cada 1 min**. Quando nada mudou, o GitHub responde "sem mudança", e isso não conta no limite.
- **O cartão mostra o código ligado a ele:**
  - PRs (rascunho, aberto, mergeado, fechado), branches (inclusive as apagadas) e commits, com link para o GitHub;
  - o botão **copiar branch** gera `loja-3-titulo-do-cartao`, que se liga sozinho.
- **O cartão anda sozinho:**
  - PR aberto → **Revisão**; PR mergeado → **Feito**;
  - só quando o PR muda, então se você mover de volta ele fica;
  - nunca na primeira leitura, respeita o limite WIP, resolve o incidente ligado e aparece no histórico como **GitHub** ("concluiu · PR #7 mergeado");
  - dá para desligar.
- **Permissões:** branches, PRs e repositórios só para quem tem "Ver repositório" (`code.view`). Antes, os links do cartão iam para qualquer pessoa que via o quadro. Conectar e desconectar exigem gerenciar integrações.
- **Correção:** "Sincronizar agora" das nuvens podia esperar até o fim do intervalo (5 ou 10 min) quando pedido logo depois de uma coleta. Agora sai em até 15 s.
- **Migração 0013:** `github` como provedor e a opção "mover sozinho" no quadro.
- **Testado** de ponta a ponta com um GitHub de mentira local:
  - conectar (token recusado, formato errado, repetido);
  - ligar branch e commit;
  - PR aberto → Revisão, mergeado → Feito, e o cartão movido de volta ficou;
  - visualizador sem acesso;
  - desconectar.

## Cartões arquivados e limpeza em 30 dias · 01/12

- **Quadro → Arquivados:** a lista dos cartões arquivados do site, com coluna, data em que foram arquivados, prazo e quantos dias faltam para serem apagados. **Restaurar** devolve o cartão para a coluna dele, no fim; só quem edita o quadro pode restaurar.
- **Arquivado é apagado de vez depois de 30 dias**, junto com os comentários (worker, de hora em hora). O histórico do site guarda só a linha "cartão arquivado".
- **Na agenda, também 30 dias:**
  - cartão arquivado ou concluído já saía na hora;
  - prazo vencido há mais de 30 dias sai;
  - o histórico de incidentes resolvidos sai 30 dias depois de resolvido.
- **Conta → Agenda sem códigos:** as listas mostram "tarefa · site", igual aos eventos no Google.
- **Cartão mostra a loja, não o código:** em cima de cada cartão aparece o site a que ele pertence (ex.: "LD Loja do João") em vez de "LOJA-3". Isso vale com um site só ou com todos juntos; o rodapé repetido saiu. O código continua no topo do cartão aberto ("Loja do João · LOJA-3"), ao passar o mouse e na busca.
- **Correção:** remover uma coluna que tinha cartões arquivados dava erro. Agora os arquivados vão para a primeira coluna (e voltam para lá se forem restaurados).

## Google Agenda, ajustes do primeiro uso · 01/12

- **"Os meus"** (cartões) agora inclui também os cartões **sem responsável**: num quadro pessoal ninguém se atribui. Cartão atribuído a outra pessoa continua de fora.
- **Conta → Agenda mostra o que está acontecendo:**
  - **"Na sua agenda agora"**: os eventos que o Aero escreveu, com link para o cartão ou o incidente;
  - **"Cartões com prazo fora da agenda"**: cada cartão que ficou de fora e o motivo (atribuído a outra pessoa, já em Feito, site fora da escolha, cartões desligados…) ou "a caminho" (entra na próxima sincronização).
- **Título dos eventos:** primeiro o que tem que ser feito, depois o site (`📌 Renovar domínio · Loja do João`, `🔴 Serviço fora do ar · Loja do João`). O código do cartão ou do incidente foi para a descrição, porque a visão do mês corta títulos longos. Os eventos que já existiam foram atualizados sozinhos.
- Primeira conexão real conferida: calendário "Aero" criado e 2 prazos de cartão enviados ao Google.

## Google Agenda · 30/11

- **Conta → Agenda** (também com atalho em Alertas). Cada pessoa conecta a própria conta Google; não há custo, porque a API do Google Agenda é gratuita.
- **Permissão mínima:** o Aero cria um calendário próprio chamado **"Aero"** e só enxerga esse calendário. Ele não lê nem muda os seus outros eventos (escopo `calendar.app.created`).
- **O que vai para a agenda**, escolhido por pessoa:
  - **incidentes abertos:** desligado, só críticos (padrão) ou atenção e críticos. O incidente vira um bloco "ocupado" desde que abriu; ao resolver, o bloco fecha na hora certa e fica como histórico, marcado "livre". Não toca alarme, porque o push já avisa;
  - **cartões com prazo:** desligado, só os meus (padrão) ou todos do quadro. Viram um evento de dia inteiro, com lembrete às 9h da véspera; cartão concluído, arquivado ou sem prazo sai da agenda;
  - **sites:** todos os que você vê ou só os que escolher. Só entra o que você pode ver; quem perde o acesso a um site perde também os eventos dele.
- **Sincronização no worker** a cada 2 minutos, ou em até 30 s depois de mudar algo ou de "Sincronizar agora". Ela só chama o Google quando o evento mudou. Se você apagar um evento lá, o Aero não o recria.
- **Segurança:**
  - o acesso ao Google fica cifrado, preso à sua conta, e entra em `keys:audit`/`keys:rotate`. As chaves do Claude também foram incluídas, porque tinham ficado de fora;
  - a volta do Google é conferida (`state` assinado + cookie do navegador);
  - "Desconectar" devolve o acesso ao Google e, se você quiser, apaga o calendário "Aero".
- **Migração 0012:** tabelas `calendar_links` e `calendar_events`. **Rode `npm run db:migrate`.**
- **Diagnóstico:** `npm run status -w @aero/db -- --agenda` mostra o estado da conexão, a última sincronização e quantos eventos foram escritos, nunca o token.
- **Precisa de você:** criar o cliente OAuth no Google Cloud (grátis, passo a passo na própria tela) e preencher `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` no `.env`.

## Página Claude, pronta para a integração · 30/11

- **Claude no menu**, no computador e no celular (a barra de baixo agora tem 6 itens de mesma largura).
- **Configuração por pessoa**, salva na hora:
  - **chave de API:** a sua chave do console.anthropic.com. Ela é conferida pelo formato (`sk-ant-…`, nunca uma chave de administrador), guardada cifrada e presa à sua conta. Depois só aparecem os 4 últimos caracteres, e dá para trocar ou apagar;
  - **modelo:** Opus 5.5, Sonnet 5.5 ou Haiku 5.5, cada um com o custo estimado por diagnóstico;
  - **profundidade:** rápida, equilibrada ou profunda;
  - **busca na documentação oficial:** desligada ou até 1, 2 ou 3 buscas (US$ 0,01 cada), só em sites oficiais;
  - **diagnóstico automático:** "só quando eu pedir" ou "incidentes críticos", com a estimativa do mês (críticos dos últimos 30 dias × custo de um diagnóstico);
  - **teto mensal** em US$, com o gasto do mês numa barra (aviso em 80%, parada no teto).
- **Estimativas** com os preços oficiais conferidos em 30/11, recalculadas ao vivo a cada escolha. O gasto real de cada chamada vai para a tabela nova `ai_usage`.
- **Pacote novo `@aero/ai`:** modelos, preços, custo a partir do uso real, estimativas, teto e conferência da chave. São funções puras e testadas, e o worker vai usá-las quando o diagnóstico entrar.
- **Migração 0011:** tabelas `ai_settings` (por pessoa) e `ai_usage` (uma linha por chamada). **Rode `npm run db:migrate`.**
- **Ainda não chama o Claude:** o botão "Pedir diagnóstico" no incidente é a próxima etapa. A página do incidente já leva a "Configurar a sua chave e o modelo".

## Páginas Alertas e Recursos · 30/11

- **Alertas** (no menu):
  - as regras de alerta do site escolhido: ligar ou desligar, gravidade, limite e tempo de espera. Só quem gerencia as integrações pode mudar;
  - "Este aparelho" (ativar e testar o push);
  - atalho para "Seus avisos por site".
  - A página Incidentes ganhou o atalho "Regras de alerta".
- **Recursos** (no menu):
  - tudo o que o Aero acompanha, das nuvens e do Uptime HTTP, agrupado por provedor;
  - os com problema aparecem primeiro, com o número de incidentes abertos;
  - filtros: Todos e Com problema, e por site.
  - Cada endereço do uptime mostra a **disponibilidade em 24 h** ("99,6% no ar em 24 h · 812 ms").
- **Página de cada recurso:**
  - estado agora e o incidente aberto, se houver;
  - gráficos das últimas 24 h: para endereços HTTP, checagens com resposta e tempo de resposta; para os outros, a métrica principal;
  - detalhes, mudanças de estado dos últimos 7 dias e incidentes dos últimos 30 dias;
  - atalhos para abrir o recurso, o painel do provedor e "Gerenciar integração", este só para quem pode.
- **Gráficos:**
  - quando faltam medidas (coletor desligado, provedor sem dados), a linha é interrompida em vez de ligar os pontos;
  - métricas em % vão sempre de 0 a 100%.
- **Menu do celular:** Visão geral, Quadro, Sites, Recursos e Incidentes. Saiu o Claude, que ainda não faz nada.
- **Segurança:** um recurso só aparece por um site que a pessoa vê. Números exigem "ver métricas" e incidentes exigem "ver incidentes" num desses sites. Quem não vê o recurso recebe "não encontrado".
- **Testado** no ambiente separado com as contas de teste (lista, detalhe, permissões e 404), com capturas em 390 px e 1280 px sem erros.

## Incidentes detalhados · 30/11

- **Página Incidentes** (no menu), com todos os incidentes dos sites que você acompanha:
  - filtros por estado (Abertos, Resolvidos, Todos), por período (24 h, 7, 30 ou 90 dias) e por site;
  - os abertos aparecem primeiro.
- **Cada incidente tem a sua página** (toque no cartão, também na Visão geral):
  - **o que aconteceu** e a regra que disparou, em uma frase ("Dispara quando a CPU fica acima de 85% por 10 min");
  - **gráfico** da métrica de 2 h antes até 1 h depois, com a faixa laranja do incidente e a linha do limite da regra. Tem também a opção **Números**, em tabela;
  - **o recurso** e o que importa sobre ele (último deploy e commit no Render, último HTTP no uptime, serviços com problema no Supabase), com atalhos para abrir o recurso ou o painel do provedor;
  - **linha do tempo:** quando abriu, quem viu, quem resolveu, o cartão criado e as mudanças de estado do recurso;
  - **já aconteceu antes?** As vezes em que o mesmo problema voltou nos últimos 30 dias;
  - **cartão do quadro**, se houver;
  - **comentários** com @menções e histórico, os mesmos do quadro.
- **Marcar como visto e Resolver**, para quem tem "Marcar incidentes como vistos ou resolvidos". Resolver aqui também leva o cartão para "Feito". Duas pessoas clicando ao mesmo tempo mudam só uma vez.
- **Segurança:**
  - quem não pode ver o incidente recebe "não encontrado", sem saber se ele existe;
  - os dados do recurso vêm de uma lista fechada de campos, nunca de cabeçalhos ou chaves;
  - os links só abrem http(s), e o do Render só abre o painel do próprio Render.
- **Correção:** comentar num incidente agora funciona mesmo quando o recurso não está ligado ao site (vale o site da regra que abriu o incidente).
- **Menu:** "Incidentes" agora leva à página. Saiu o número 3 fixo que aparecia ali.
- **Ligações:**
  - a notificação push agora abre direto a página do incidente;
  - o cartão do quadro tem link para o incidente.
- **Ajustes depois do teste ponta a ponta:**
  - num incidente "Fora do ar" do Uptime HTTP, o gráfico mostra as **checagens com resposta** (%, em degraus), porque o tempo de uma conexão recusada é quase zero e enganava;
  - o gráfico começa onde há dados;
  - aparece "há menos de 1 min" em vez de "há 0 min";
  - quando o incidente foi resolvido à mão e o recurso continua com problema, a página avisa que ele não reabre sozinho.
- **Testado de ponta a ponta,** num ambiente separado (banco local e contas de teste, sem tocar no seu):
  - o motor abriu o incidente e criou o cartão;
  - "Marcar como visto" pela tela;
  - "Resolver" levou o cartão para "Feito" e não reabriu enquanto o serviço continuava fora;
  - resolver duas vezes é recusado;
  - a observadora recebe 403 e quem não tem permissão de comentar também;
  - capturas em 390 px e 1280 px, sem erros no navegador.
- **Próximo:** o diagnóstico do Claude entra nesta mesma página (Parte 6, adiada), com a chave de API de cada conta.

## Intervalo de coleta por integração, remover o que sumiu e Render dormindo · 30/11

- **Coletar a cada 1, 5, 10 ou 30 min:** cada integração de nuvem tem o seu seletor em Integrações, como já existia no Uptime HTTP.
  - Coletar mais rápido só atualiza o estado antes (queda, deploy que falhou, serviço do Supabase com problema).
  - As métricas continuam chegando no ritmo do provedor: blocos de 5 min na AWS, horas fechadas na Cloudflare e no Supabase.
  - Por isso o custo de leitura do CloudWatch não aumenta.
- **Remover o que foi apagado no provedor:** um recurso que sumiu (ex.: serviço apagado no Render) aparece apagado, com o botão **Remover**. O histórico dele sai junto. Recursos que ainda existem não têm o botão, porque voltariam na coleta seguinte; para tirá-los do site, basta desligar a chave ao lado.
- **Render dormindo:** o serviço free sem nenhuma instância rodando aparece como **Dormindo** ("acorda no próximo acesso"), sem alerta. O Aero descobre isso pela API do Render, sem acordar o serviço. Uma queda continua valendo mais que "dormindo".

## Conector do Render · 30/11

- **Render em Integrações → Conectar**, com a API key (`rnd_…`). Lê pela API do Render, sem chamar o endereço do serviço. Assim um serviço free pode dormir à vontade, sem gastar as 750 horas grátis do mês.
- **O que aparece em cada serviço:** web service, site estático, worker, cron job; o último deploy ("deploy no ar", "build falhou"…); as requisições em 24 h; e a nota "plano free (dorme sem acesso)".
- **Quando alerta:**
  - o servidor caiu e não voltou → fora do ar, com o motivo (ex.: falta de memória);
  - suspenso por pagamento ou pelo Render → fora do ar;
  - último deploy falhou, mas a versão anterior continua no ar → atenção;
  - suspenso por você → Dormindo, sem alerta.
- **Cartão da Visão geral:** "2 serviços · 1,2 mil req/24 h".
- **Segurança:** a API key do Render dá acesso total à conta (o Render não tem chave só de leitura). Ela fica cifrada, e o Aero só faz leituras: um teste garante que todas as chamadas são `GET` em `api.render.com`.

## Buckets R2 na Cloudflare · 30/11

- **A Cloudflare agora mostra os buckets R2**, além das zonas (domínios):
  - cada bucket vira um recurso, com o local (ex.: "América do Sul");
  - tamanho e número de objetos;
  - operações em 24 h, separadas em Classe A (gravar e listar) e Classe B (ler), como a Cloudflare cobra.
- **Cartão da Visão geral:** ex.: "1 zona · 2,3 mil req/24 h · 2 buckets R2 · 1,5 GB". Sem nenhum domínio, mostra só os buckets, sem "0 zonas".
- **Permissões a mais no token** (opcionais, só leitura): Account → Workers R2 Storage → Read e Account → Account Analytics → Read. A tela Conectar explica.
- **Tokens:**
  - um token só com zonas continua funcionando, sem aviso;
  - um token só com R2 também funciona;
  - sem acesso a nenhum dos dois, aparece o erro;
  - falha de rede no R2 refaz a coleta, em vez de marcar os buckets como "removidos".

## Uptime sem "pisca-pisca" e Supabase sem falso alerta · 30/11

Ajustes depois de conectar as integrações reais.

- **Site no Render alternando "lento" ↔ "normal":** o endereço redireciona para `/login`, e a soma das duas respostas ficava em 1,4 a 1,6 s, bem no limite de 1,5 s. Agora:
  - "lento" só depois de 3 respostas lentas seguidas;
  - volta ao normal só depois de 2 respostas rápidas seguidas.

  Medidas que oscilam em volta do limite não mudam mais o estado, não enchem o histórico e não abrem incidente.
- **Supabase "atenção" por causa da API REST:** com a Data API desligada no projeto, o teste de saúde da API REST sempre falha e o log do Supabase enche de erros de schema. O Aero agora confere a configuração do projeto e ignora essa falha quando a API REST está desligada de propósito. O incidente falso fecha sozinho na próxima rodada.
- **`npm run status -w @aero/db -- --integracoes`** mostra o estado de cada integração e recurso, a configuração da API REST do Supabase, os últimos eventos e os incidentes, sem nenhuma chave.

## Telas mais rápidas com o banco na internet · 30/11

- **Medido com o Supabase (213 ms por consulta):**

  | Tela | Antes | Depois |
  |---|---|---|
  | Visão geral | 2,8 s | 0,6 s |
  | Integrações | 3,0 s | 0,05 s |
  | Quadro | 4,2 s | 1,1 s |

  Logo depois de reiniciar, a Visão geral caiu de 5,7 s para 1,8 s.
- **Acesso calculado uma vez e guardado na memória da API:** antes, cada chamada recalculava "quais sites você vê" com 2 consultas; agora é 1 consulta, reaproveitada por até 30 s. Qualquer mudança de acesso (permissão alterada, pessoa removida, convite aceito, site criado) apaga a cópia na hora. Testado: a Ana passou de observadora a operadora e voltou, e cada mudança valeu já no pedido seguinte.
- **Números pesados reaproveitados:**
  - uptime (24 h, 30 d, p95) por 15 s, apagado ao criar, editar ou remover endereço;
  - métricas de nuvem por 1 min;
  - a chave da cópia são só os sites que a pessoa já pode ver, então ninguém recebe dados de outro site.
- **As telas pedem tudo junto:** a Visão geral, o Quadro e as Integrações não esperam mais a resposta de acesso para pedir os dados.
- **Conexões abertas na partida:** a API abre as conexões com o banco ao iniciar, não na primeira visita (cada uma custa cerca de 2 s com o banco longe).
- **Achado:** o banco do Supabase está em **us-west-2 (Oregon)**. Do Brasil, cada consulta leva cerca de 200 ms; em São Paulo (sa-east-1) seriam cerca de 20 ms. O `npm run env:check` agora mostra a região.
- 2 testes novos (161 no total).

## E-mail de verdade pelo Resend · 30/11

- **Antes:** mesmo com a `RESEND_API_KEY` preenchida, o Aero só imprimia os e-mails no terminal. O envio real nunca tinha sido ligado.
- **Agora:** com a chave, a confirmação de e-mail, a troca de senha, os convites e os resumos saem de verdade pelo Resend. Sem a chave, continuam no terminal.
- Sem domínio próprio, use `EMAIL_FROM=Aero <onboarding@resend.dev>` (é o padrão). O Resend então só entrega para o e-mail da sua conta no Resend, o que basta para uso pessoal.
- Se o envio falhar, o motivo vai para o log com a chave apagada. Em desenvolvimento, o e-mail também aparece no terminal, para você seguir com o link; em produção, a falha é avisada.
- `npm run status -w @aero/db -- --contas` lista as contas do banco (e-mail, data, se confirmou, se é do seed), sem senhas.
- 3 testes novos (159 no total).

## Parte 4: alertas e notificações push · 30/11

- **Alertas de verdade:** a cada 30 s, o worker confere as regras de cada site e **abre um incidente** quando algo dá errado. Quando o problema passa, ele **resolve sozinho**. Nunca abre dois incidentes para o mesmo problema: além da lógica, um índice único no banco impede duplicata.
- **Regras padrão por site**, editáveis na página do site (seção **Alertas**): Fora do ar (crítico), Lento ou com erro por 5 min, CPU acima de 85% por 10 min, Erros na função Lambda. Dá para ligar/desligar e mudar a gravidade, o limite e o tempo de espera. Todos com acesso ao site veem as regras; só quem gerencia as integrações muda. Recursos que dormem nunca disparam.
- **Push no celular e no computador:** em **Conta → Notificações → Este aparelho**, os botões "Ativar notificações" e "Enviar teste". Só recebe quem é do site, pode receber notificações e escolheu aquela gravidade. Toque na notificação abre o incidente na Visão geral. O aviso "Resolvido" substitui o anterior e chega sem som; o crítico fica na tela até você ver. No iPhone, a tela explica que é preciso instalar o Aero na tela de início.
- **Chaves de push:** `npm run push:keys` cria as chaves VAPID e grava direto no `.env`, sem mostrar. Sem elas, tudo funciona e o push sai só no log do worker.
- **Visão geral com incidentes reais** (abertos e das últimas 24 h), abertos primeiro. Os de exemplo ficam só no modo demonstração.
- **Cartão automático:** com "Claude cria cartões de incidentes" ligado no quadro, o incidente vira cartão urgente no topo de "A fazer". Quando o incidente se resolve sozinho, o cartão vai para "Feito". Concluir o cartão resolve o incidente, e ele não reabre enquanto o problema continuar.
- **Segurança:**
  - o servidor só envia push para os serviços oficiais (Google, Apple, Mozilla, Microsoft), então uma inscrição falsa não faz o servidor chamar endereços internos (testado: recusada com 400);
  - ao sair da conta, o aparelho para de receber;
  - no máximo 10 aparelhos por pessoa;
  - o service worker não guarda dados no aparelho.
- **Símbolo do Aero em todo lugar:**
  - `favicon.ico` e favicon PNG, porque o Safari não usa o SVG na aba nem na notificação;
  - ícone do iPhone em 180 px com fundo;
  - ícones PNG (192 e 512) no manifesto.
- **Corrigido:** sem login, os ícones e o `sw.js` eram redirecionados para "Entrar". O Safari busca o ícone da notificação sem sessão, então ficava sem o símbolo, e o navegador não conseguia atualizar o service worker. Agora só esses arquivos públicos passam; as telas continuam protegidas.
- **Testado no app real:**
  - o "Serviço desligado" do seed abriu o incidente crítico e o cartão;
  - com o serviço de volta, o incidente fechou sozinho, o worker mandou "Resolvido" e o cartão foi para "Feito";
  - desligado de novo, abriu um incidente novo;
  - concluído pelo cartão, não reabriu com o serviço ainda fora do ar;
  - num Chrome automático, com chaves de teste descartáveis: inscrição no Google, envio cifrado e notificação exibida pelo service worker; o "Resolvido" substituiu o aviso aberto;
  - permissões: Ana, Bruno e João veem as regras e não mudam (404); sem login, 401.
- **Safari (Mac e iPhone):**
  - o pedido de permissão agora sai direto do clique, porque o Safari só mostra o pedido nesse momento;
  - tocar na notificação abre a página mesmo quando o Safari não deixa reaproveitar a aba;
  - o worker avisa quando falta o `VAPID_SUBJECT`, que a Apple exige válido.
- **Revisão do push depois do primeiro teste real (Chrome + Safari no Mac):**
  - o "Enviar teste" dizia "enviado" mesmo com a Apple recusando; agora mostra, por serviço, quem recusou e o que fazer, e o motivo vai para o log;
  - causas encontradas e corrigidas:
    - a Apple recusa (`BadJwtToken`) quando o `VAPID_SUBJECT` está vazio;
    - todos recusavam o `VAPID_SUBJECT` escrito sem `mailto:`, que agora é completado sozinho;
    - a Apple recusava o cabeçalho `Topic` (`BadWebPushTopic`), que foi removido;
  - resultado: teste aceito pelo Google (Chrome) e pela Apple (Safari);
  - ao abrir Conta → Notificações, o aparelho se reinscreve no servidor sozinho; se tiver sido inscrito com chaves antigas, aparece como desligado, para ativar de novo com um clique.
- **Integrações revisadas antes das chaves reais:**
  - chaves-isca testadas contra AWS, Cloudflare e Supabase de verdade: recusadas com mensagem clara, nunca devolvidas na resposta e ausentes do banco inteiro;
  - nada é salvo quando o provedor recusa;
  - Ana, Bruno e João não testam nem conectam (403), e quem não gerencia vê a lista vazia;
  - `keys:audit` deu "Tudo certo";
  - novo: erros inesperados de um provedor vão para o log com a chave apagada (`•••`), porque alguns erros de rede repetem o cabeçalho com o token;
  - recursos parados de propósito (EC2/RDS desligados, zona pausada, projeto pausado) contam como "dormindo" e não alertam.
- 15 testes novos (156 no total). Migração `0010`.
- Passo a passo em [docs/notificacoes.md](docs/notificacoes.md).

## Quadro instantâneo e à prova de corrida · 27/11

- **Mudanças na hora:** mover, editar e arquivar cartões aparecem na tela imediatamente; o pedido ao servidor vai atrás. Os pedidos de cada quadro saem **em fila, um de cada vez e na ordem**. Um segundo movimento nunca é calculado sobre dados velhos, que foi o que travou o quadro antes.
- **Volta ao quadro sem esperar:** o quadro fica numa cópia na **memória da aba** e aparece na hora quando você volta a ele, conferindo o servidor em segundo plano. Também confere quando você volta para a aba (no máximo a cada 20 s), para ver o que outras pessoas mudaram. Teste com a rede lenta do banco na internet (300 ms por pedido): **~2 s → ~0,36 s**.
- **Se o servidor recusar ou a rede cair**, a tela volta para a última versão confirmada pelo servidor e avisa ("Voltei para como está no servidor"). Testado com a rede derrubada no meio de um movimento.
- **Segurança:**
  - a cópia fica só na memória: nunca em `localStorage`, `sessionStorage`, banco do navegador ou cookie, e some ao fechar a aba (conferido: o armazenamento do navegador ficou vazio);
  - ela é ligada ao usuário logado, guarda só o que o servidor confirmou, expira em 10 min e é apagada ao sair da conta ou quando o servidor diz que o acesso acabou;
  - o servidor continua checando cada pedido (conferido: a Ana, sem acesso ao quadro, recebe 404 mesmo indo direto na API).
- **Servidor:** mover um cartão faz menos idas ao banco (leituras independentes juntas). Quando uma coluna fica sem espaço entre posições e o servidor renumera os cartões, agora ele devolve as posições novas e a tela se acerta (antes ficava desatualizada).
- Testado num navegador automático com movimentos rápidos em sequência: a tela terminou igual ao servidor, o limite de cartões da coluna barrou o terceiro movimento sem enviar nada, e não houve erro no console. 12 testes novos (141 no total). O quadro da Loja foi devolvido à ordem original e os registros de teste foram apagados do histórico da Loja.
- **F5 também rápido, sem guardar nada no navegador:** ao recarregar a página, o servidor busca o quadro enquanto monta a página (com o mesmo login e as mesmas checagens de permissão), e ele chega pronto, sem um pedido extra do navegador. A cópia em memória nunca funciona do lado do servidor, onde seria compartilhada entre usuários (com teste). Conferido no navegador: nenhum pedido extra no F5, armazenamento vazio, nenhum erro no console.

## Teste geral do projeto + log do worker sob controle · 27/11

- **Teste geral:** o build de produção do site passa (15 rotas). Todas as telas abrem para dono, convidado e observador, e redirecionam para "Entrar" sem login (`/admin` dá 404 para quem está logado). Na API, cada pessoa só alcança os sites e as partes que pode (Bruno: só a Loja; Ana: Loja e Blog, sem quadro; o resto dá 404).
- **Corrigido:** com o Redis fora do ar, o worker escrevia o erro completo a cada tentativa de reconexão. Com o Docker parado por um tempo, foram **130 MB de log**; em produção, isso encheria o disco. Agora ele tenta de novo a cada 0,5 s até 10 s, escreve **uma linha por minuto** ("[redis] sem conexão…") e avisa quando volta. Testado: Redis desligado por 30 s gerou 1 linha, e as checagens do Uptime voltaram sozinhas.

## Segurança das chaves testada e reforçada · 27/11

- **Teste ao vivo com chaves-isca** (valores falsos e únicos), enviadas pela API. Nenhuma isca apareceu no dump do banco inteiro, nas respostas da API ou nos logs; só o formato cifrado (AES-256-GCM em envelope) fica no banco. Chave recusada pelo provedor não é salva.
- **Chave amarrada ao dono:** agora cada chave cifrada só abre na conta e no provedor dela. Antes, quem conseguisse escrever no banco podia copiar a chave cifrada de uma conta para outra e ela abriria. Testado: o envelope copiado é recusado.
- **Troca da `MASTER_KEY` funcionando:** `MASTER_KEY_PREVIOUS` existia só no `.env`, sem código. Agora as duas são testadas e `npm run keys:rotate` recifra tudo com a nova. Passo a passo em [docs/conectores.md](docs/conectores.md#segurança-das-chaves).
- **`npm run keys:audit`:** confere se toda chave guardada abre, se está amarrada ao dono, se algum segredo está às claras em qualquer coluna de texto do banco e se a `MASTER_KEY` aparece no banco. Só mostra ✓/✗.
- O worker não cai mais quando uma chave guardada não abre: o card mostra o motivo e o que fazer. Uma `MASTER_KEY` fraca ou do tamanho errado é recusada na partida.
- Chaves do banco local recifradas no formato novo (as antigas continuavam abrindo). 8 testes de segurança novos (129 no total): troca de envelope entre contas, adulteração de cada parte, rebaixamento de versão, rotação.

## Parte 3 — AWS, Cloudflare e Supabase conectados (só leitura) · 27/11

- **Tela Conectar** em Integrações: toque em AWS, Cloudflare ou Supabase, siga o passo a passo para criar uma chave só de leitura, toque em **Testar conexão** (o Aero mostra a conta e tudo o que a chave enxerga) e escolha quais recursos fazem parte do site. A chave é guardada criptografada e nunca volta para a tela.
- **AWS:** EC2, RDS, Lambda e load balancers das regiões escolhidas; CPU, conexões, execuções, erros e latência pelo CloudWatch; **custo do mês** por serviço, com previsão. Coleta a cada 10 min e custo 2 vezes por dia, para não pesar na conta da AWS (menos de US$ 1/mês numa conta pequena).
- **Cloudflare:** zonas, requisições, % de cache, ameaças e erros 5xx por hora (funciona no plano Free).
- **Supabase** (antecipado da Parte 5, porque a chave já existia): projetos, saúde do banco, login, API e arquivos, e número de requisições. Projeto free pausado aparece como **Dormindo**, sem alerta.
- Cada conta conectada mostra o estado, quando coletou, os recursos com um resumo ("CPU 42% · 7 conexões", "15,6 mil req/24 h · cache 45%") e um botão liga/desliga para tirar ou incluir cada recurso no site. Ações: **Coletar agora**, **Trocar chave** (testa a nova antes de trocar), **Desconectar**.
- **Erros claros:** chave recusada, expirada ou revogada deixa o card **fora do ar com o motivo** ("A AWS recusou a chave…"). Falta de uma permissão vira só um aviso dizendo qual ação acrescentar, e o resto continua funcionando.
- **Visão geral com dados reais** desses provedores: card por conta, gráfico das últimas 24 h e custo real da AWS para quem pode ver custos. Azure, MongoDB Atlas e Render continuam com dados de exemplo.
- Recursos parados de propósito (EC2/RDS desligados, zona pausada) não deixam o card inteiro "Dormindo": só quando tudo está parado.
- Quem gerencia: quem tem `integrations.manage` no site onde a conta foi conectada, ou o dono da organização. Só o dono liga recursos de uma conta a outro site.
- Migração 0009: integração guarda o site onde foi conectada, um campo de metadados (conta, custo, avisos) e o cursor de coleta, para **nunca gravar a mesma métrica duas vezes**.
- Nova documentação: [docs/conectores.md](docs/conectores.md), com a política IAM mínima, as permissões de cada token e quanto cada chamada custa.
- 49 testes novos, com respostas gravadas dos provedores, sem rede (121 no total). Testado também de ponta a ponta no banco local: descoberta, ligação ao site, métricas sem duplicar, evento de mudança de estado e token revogado.

## Correções: quadro travando e sessão mais rápida · 26/11

- **Corrigido:** arrastar um cartão entre colunas podia **travar o quadro** ("Maximum update depth exceeded"). Com respostas lentas, os eventos de arrasto usavam um estado antigo e o cartão entrava duas vezes na lista. Agora cada passo decide sobre o estado mais recente.
- **Sessão em cache por 5 minutos** num cookie assinado: a checagem de login caiu de ~1 s para ~0,01 s por pedido com o banco na internet. Cookie falsificado continua barrado (assinatura); uma sessão encerrada em outro aparelho para de valer em até 5 min.
- `npm run db:status` mostra a **latência** até o banco.
- **Consultas agrupadas:** as telas faziam as consultas uma atrás da outra, mesmo as independentes. Agora elas vão juntas. Rodadas até o banco por tela: quadro de 12 para 3, comentários de ~7 para 3, Uptime de 6 para 4, acessos de 3 para 2. Com o banco na internet (~220 ms por rodada), o quadro cai de ~6 s para menos de 1 s; no Docker local tudo já responde em ~50 ms. A lista de sites com acesso já traz a organização, o que economiza uma consulta em cada rota protegida.
- Desenvolvimento voltou ao **Docker local** (1 ms por consulta); o Supabase fica para os dados de verdade. Para trocar, comente/descomente a linha `DATABASE_URL` no `.env`.

## Aero rodando no Supabase · 26/11

- O banco de verdade agora é um **projeto Supabase separado** (Postgres 17, sem Timescale). As 9 migrações foram aplicadas e o servidor de desenvolvimento usa esse banco. O Redis continua no Docker local.
- **TLS obrigatório** para qualquer banco fora do seu computador, mesmo sem `?sslmode` no endereço (app, migrações e backup).
- **API pública do Supabase trancada:** o Supabase publica as tabelas pela API REST dele. A migração liga RLS em todas as tabelas e tira todo acesso de `anon`/`authenticated`, então nem a chave pública do projeto lê usuários ou sessões. Roda a cada migração, para as tabelas novas também ficarem trancadas.
- `npm run db:status`: versão, Timescale, migrações, tamanho, conexões, se a API pública está trancada e quantas contas/sites existem, sem mostrar endereço nem dados.
- `npm run env:check` confere a forma do endereço do Supabase (pooler, usuário, porta, colchetes, caracteres especiais), só com ✓/✗, e avisa nomes repetidos no `.env`.
- Backup do Supabase testado com restauração. 2 testes novos (72 no total).
- `npm run db:seed` agora **cria a conta dona** quando ela não existe (`SEED_EMAIL`/`SEED_PASSWORD`, e-mail já confirmado, com a organização "Pessoal") e recria os dois endereços de teste do Uptime na Loja ("API local" saudável e "Serviço desligado" fora do ar). Dados de teste aplicados no Supabase.

## Login obrigatório reforçado · 26/11

- **Login ligado por padrão em todas as telas**, inclusive endereços que não existem (`/admin`, `/qualquer-coisa`): sem sessão, vai para "Entrar" e volta para onde estava depois.
- O porteiro agora **confirma a sessão com a API**; antes bastava existir um cookie, e um cookie falso mostrava a casca da página (sem dados, porque a API já barrava). Se a API não responder, ele bloqueia.
- Fechada a brecha de caminhos que começam com "api" (`/apiadmin`).
- O "voltar para onde estava" depois do login recusa endereços de outro site (`//site.com`, `/\site.com`).
- `AUTH_OPTIONAL=1` (ver telas sem banco) continua só em desenvolvimento e é ignorado em produção. 4 testes novos (70 no total).

## `.env` completo e fechado · 26/11

- `.env.example` reescrito com **todas as variáveis do projeto até o fim** (banco, filas, criptografia, login, e-mail, push, GitHub App, Claude, backup no S3, limites de produção), agrupadas e explicadas, indicando em que parte cada uma passa a ser usada.
- `npm run env:check` lista as variáveis que faltam ou estão vazias **só pelo nome**; `npm run env:sync` acrescenta ao `.env` os nomes novos do modelo, sem tocar no que você já preencheu.
- O Claude Code **não lê nem edita mais o `.env`** (bloqueado em `.claude/settings.json`); os apps continuam lendo normalmente.
- `DATABASE_CA_PATH` (opcional): valida o certificado do banco com a CA guardada em `secrets/`.

## Banco na internet — métricas enxutas e backup · 26/11

- **Métricas brutas guardadas por 7 dias** (antes 90). Para o histórico, o worker faz **resumos por hora** (média, mínima, máxima, p95 e número de checagens), guardados por **90 dias**. A esfera de 30 dias e os gráficos continuam iguais e passam a ler os resumos.
- O Aero agora funciona **com ou sem TimescaleDB**: no Docker local continua usando Timescale; num Postgres comum (como o **Supabase**) o próprio worker apaga o que passou do prazo. Testado nos dois.
- **Backup:** `npm run db:backup` gera um arquivo em `backups/` (fora do git) **sem as métricas brutas** (~90 KB hoje), guarda os 14 mais recentes, e `npm run db:backup -- --verify` restaura num banco temporário para provar que funciona.
- `DB_POOL_MAX` controla quantas conexões cada processo abre (o Supabase Free aceita poucas).
- Removido o agregado de 5 minutos (`metrics_5m`), que nunca era lido. Migração 0008 (`metrics_hourly`). 5 testes novos (66 no total).

## Conectores I — Uptime HTTP real · 26/11

- Nova tela **Integrações** (menu e botão "Conectar"): por site, os provedores (Uptime HTTP disponível; os outros "em breve") e a lista de **endereços monitorados** com estado, latência agora, disponibilidade de 24 h, intervalo e o motivo quando cai ("Fora do ar: conexão recusada").
- **Monitorar um endereço:** nome, endereço, checar a cada 30 s / 1 min / 5 min, botão **Testar** (uma checagem na hora, sem salvar) e opções avançadas (status esperado, limite de lentidão, tempo máximo, cabeçalhos como `Authorization`, guardados criptografados).
- **Worker de verdade:** checa cada endereço no prazo, grava as medições no banco e só marca "fora do ar" depois de **2 falhas seguidas**. Mudanças de estado ficam registradas ("voltou ao normal (8 ms)") para a etapa de alertas.
- **Visão geral com dados reais** do Uptime: cartão "Uptime HTTP", esfera (disponibilidade de 30 dias), latência p95 (pior endereço, 24 h) e o ponto laranja/âmbar do seletor de site. Os outros provedores continuam com dados de exemplo.
- Segurança: só http/https; endereços internos recusados em produção (`UPTIME_ALLOW_PRIVATE` para instalação própria); usuário e senha na URL recusados.
- Corrigido: formulários laterais (Sheet) abertos dentro de um painel de vidro ficavam presos nele no celular; agora abrem por cima de tudo.
- `npm run db:seed` também remove os endereços dos sites de teste antes de recriá-los.
- Migração 0007 (`last_check_at` nos recursos). 10 testes novos (61 no total). Testado com o banco real, endereços locais e um endereço público, em 390 px e 1280 px.

## Colaboradores C3 — Comentários, @menções e histórico · 26/11

- Cartão aberto ganhou **Comentários** e **Histórico** em abas.
- **@menções** com sugestões ao digitar `@` (mouse, toque e teclado: setas, Enter/Tab, Esc). Sua menção aparece em laranja, as dos outros em mint. Só aparecem e só valem pessoas que conseguem ler aquela conversa.
- Editar o próprio comentário até 24 h ("editado"); apagar o próprio, ou de qualquer pessoa para quem modera. Comentário do Claude com o símbolo laranja.
- **Histórico** do cartão em português simples ("moveu de A fazer para Fazendo", "concluiu", "comentou e mencionou 2 pessoas"); edições seguidas da mesma pessoa viram uma linha só.
- O registro de atividade passou a anotar cartão **concluído/reaberto** e incidente **resolvido/reaberto pelo cartão**.
- API de comentários e histórico, que já atende também incidentes (a tela de incidente chega quando os incidentes forem reais).
- Regras de permissão, menção e histórico em `@aero/board` (6 testes novos; 51 no total). Testado no banco real com dono, operador, observadora e desenvolvedor, em 390 px e 1280 px.
- Corrigido: lista de menções transparente sobre o botão; agora opaca e logo abaixo do campo.
- **Operador comenta nos cartões:** a permissão "Comentar" vale para incidentes e cartões (no cartão, junto com ver o quadro).
- **Ainda não:** a notificação da menção (push/e-mail) chega com a etapa de Web Push; quem foi mencionado já fica gravado.

## Teste com banco real · 25/11

- Primeira execução com Docker: 32 tabelas, hypertable `metrics` e agregado `metrics_5m` criados; cadastro pela API cria a organização "Pessoal".
- Postgres do Docker movido para a porta **5433** (a 5432 estava ocupada por um Postgres local).
- `db:migrate` agora lê o `.env` da raiz.
- Worker: corrigido erro ao iniciar (BullMQ em ESM exige um cliente `ioredis` pronto).
- Pasta **`secrets/`** para certificados e credenciais: fora do git e bloqueada para o Claude Code.
- **`npm run db:seed`**: sites, pessoas, convites e quadros de teste no banco real, iguais aos do modo demonstração. A Visão geral liga os dados de exemplo aos sites pelo slug.
- Login e demais campos: o foco agora é **só a borda laranja**. Saiu o segundo contorno que aparecia por fora do campo; vale também para o código 2FA, a busca do quadro e o cartão aberto.
- Visão geral: os números (recursos, incidentes, custo, latência) ficam em 2×2 entre 1280 e 1536 px. Antes o custo encostava na latência.

## Colaboradores C2 — Quadro kanban · 25/11

- **Todos os sites** no quadro (padrão quando há mais de um): colunas agrupadas por tipo (Ideias, A fazer, Em andamento, Revisão, Concluído) e **o site de cada cartão no rodapé**. Arrastar leva o cartão à coluna daquele tipo no próprio site, com o limite WIP e as permissões dele; ao criar, escolhe-se o site.

- Tela **Quadro** (menu e atalho em cada site): colunas do site, cartões com chave `LOJA-5`, selo do Claude, prioridade, etiquetas, incidente ligado, checklist, prazo (laranja se atrasado, âmbar se perto), PR/branch e responsáveis.
- **Arrastar e soltar** (dnd-kit): mouse, toque longo no celular e teclado; cartão "levanta" como vidro; rolagem automática só na borda.
- **Limite WIP**: a coluna cheia fica laranja e recusa o cartão com aviso; o servidor também recusa.
- Concluir o cartão de um incidente **resolve o incidente** (e tirá-lo de Concluído reabre), com aviso.
- Cartão aberto: título, **Mover para…** (essencial no celular), prioridade, prazo, responsáveis, etiquetas, descrição, checklist, código ligado, arquivar — tudo salva sozinho.
- **Configurar quadro** (quem gerencia): renomear, reordenar, tipo e limite das colunas; cartões automáticos do Claude (desligado / só críticos / atenção e críticos).
- Celular: uma coluna por vez com abas e deslizar; busca e "Só os meus".
- API do quadro com permissões por rota (`board.view/edit/move/manage`), numeração atômica e reequilíbrio de posições.
- Seletor de site com **ponto laranja** (crítico) ou **âmbar** (atenção) e o motivo; abre **logo abaixo do botão** (celular e desktop), opaco, descendo em 160 ms e alinhando à direita quando não cabe. Corrigido o menu ficando por baixo dos cards durante a animação.

## Colaboradores C1 — Papel Desenvolvedor e modelo do quadro · 25/11

- Novo papel **Desenvolvedor** e grupo de permissões **Desenvolvimento** (quadro, código, logs, nomes de env, deploy) — deploy e env desligados por padrão (3 testes).
- Pacote `@aero/board`: chaves `LOJA-12`, referências em branch/PR/commit, ordenação por arrastar, limite WIP, cartão concluído resolve incidente, cartão automático do Claude, @menções (9 testes).
- Banco: quadro por site com colunas personalizáveis, etiquetas da paleta, cartões, responsáveis, links (branch/PR/deploy) e **comentários únicos** para incidentes e cartões (migrações 0005 e 0006).
- Criar um site já cria o quadro dele (Ideias → A fazer → Fazendo [WIP 3] → Revisão → Feito).
- Editor de acesso com 4 papéis e o grupo "Desenvolvimento".

## Etapa 4 — Painel, push e resumo por site · 25/11

- Visão geral filtrada pelo acesso da pessoa (`/api/me/access`), com **seletor de site** no topo.
- Custos, painel do Claude, botão Aprovar e "Conectar" só aparecem com a permissão correspondente.
- Pacote `@aero/notify`: quem recebe push de um incidente e montagem do resumo por e-mail (7 testes).
- Worker: push por incidente (impresso no log até haver chaves VAPID) e resumos agendados — diário 8h e semanal seg 8h, horário de Brasília.
- Tela **Conta → Notificações**: push, gravidade mínima e frequência do resumo, por site. Abas Segurança | Notificações.
- Modo demonstração com **"ver como"** (você, João, Ana) para revisar o filtro sem banco.
- Transição **"pilha de vidro"** ao trocar de página ou de site, no celular e no desktop.
- Documentação completa em `docs/` e este CHANGELOG.

## Etapa 3 — Convites e gestão de membros · 25/11

- Telas: **Sites e pessoas**, **pessoas de um site**, painel **Convidar** (papel + ajuste fino + validade), **página do convite**.
- API de sites, membros e convites com verificação de permissões no servidor.
- Convite só para o e-mail convidado e verificado; token guardado como hash; validade 48 h / 7 d / 30 d (7 testes).
- Organização "Pessoal" criada automaticamente para cada conta nova.
- Navegação com "Sites e pessoas" e "Conta e segurança", marcando a página atual.

## Etapa 2 — Login · 25/11

- Telas de entrar, 2FA, criar conta, recuperar e redefinir senha, Conta → Segurança.
- Passkey, app autenticador com códigos de backup, Google/GitHub/Apple (ativados por variável de ambiente).
- Proxy do Next bloqueando páginas sem sessão; web encaminha `/api/*` para a API.
- Esfera de saúde **líquida** e animada (camadas por estado, laço sem emenda).

## Etapa 1 — Modelo de permissões · 25/11

- Pacote `@aero/permissions`: papéis Observador/Operador/Dono, ajuste fino, regras contra escalonamento (9 testes).
- Tabelas de sites, membros, convites, comentários, histórico e preferências.

## Fase 1 — Fundação e design · 25/11

- Monorepo (npm workspaces + Turborepo), Docker Compose (Postgres/Timescale + Redis).
- Schema do domínio de monitoramento, hypertable de métricas, criptografia envelope (5 testes), conector HTTP (5 testes).
- API Fastify + Better Auth; worker BullMQ.
- Visão geral com dados de exemplo; design system "Arctic Terminal" (paleta validada, bolhas iridescentes, esfera de saúde, gráficos sem eixo duplo, incidentes em caixas).
- Render com estado "Dormindo"; especificação da integração com o Claude (`docs/claude-integration.md`).
