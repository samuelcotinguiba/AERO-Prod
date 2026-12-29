# Conectores de nuvem (AWS, Cloudflare, Supabase, Render, Oracle Cloud, Azure, MongoDB Atlas)

Todos são **só leitura**. A chave é digitada na tela **Integrações → (provedor) → Conectar**, testada antes de ser salva, guardada criptografada no banco (`@aero/crypto`, envelope) e nunca volta para a tela. Nenhuma chave de nuvem vai para o `.env` ou para arquivos.

## Como conectar

1. Abra **Integrações**, escolha o site e toque no provedor.
2. Siga o passo a passo da própria tela para criar a chave.
3. **Testar conexão:** o Aero lista o que a chave enxerga (conta, recursos, avisos de permissão).
4. Escolha quais recursos **fazem parte deste site** e toque em **Conectar**. Por padrão, recursos que aparecerem depois entram no site sozinhos.
5. A primeira coleta começa em até 15 s.

Depois de conectar, cada conta tem as ações **Coletar agora**, **Trocar chave** e **Desconectar**, além de um botão liga/desliga por recurso para tirá-lo do site ou incluí-lo.

**Quem pode:** quem tem `integrations.manage` no site onde a conta foi conectada, ou o dono da organização (de qualquer site). Só o dono pode ligar recursos de uma conta a **outro** site. Quem só vê o site enxerga apenas os recursos ligados a ele, sem chave nem botões.

## AWS

**O que lê:** instâncias EC2, bancos RDS, funções Lambda e load balancers (ALB/NLB) das regiões escolhidas; CPU, conexões, execuções, erros, requisições e latência pelo CloudWatch; e o custo do mês por serviço (Cost Explorer).

**Credencial:** a chave de acesso (Access Key ID + Secret) de um **usuário IAM só para o Aero**, sem acesso ao console. Chaves temporárias (`ASIA…`) são recusadas.

**Política IAM mínima:**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AeroDescobrir",
      "Effect": "Allow",
      "Action": ["ec2:DescribeInstances", "rds:DescribeDBInstances", "lambda:ListFunctions", "elasticloadbalancing:DescribeLoadBalancers"],
      "Resource": "*"
    },
    { "Sid": "AeroMetricas", "Effect": "Allow", "Action": ["cloudwatch:GetMetricData"], "Resource": "*" },
    { "Sid": "AeroCusto", "Effect": "Allow", "Action": ["ce:GetCostAndUsage"], "Resource": "*" }
  ]
}
```

A política mais larga criada antes (`ec2:Describe*`, `rds:Describe*`, `lambda:List*`, `elasticloadbalancing:Describe*`, `cloudwatch:GetMetricData`, `ce:GetCostAndUsage`, `ce:GetCostForecast` e outras de leitura) também serve. `sts:GetCallerIdentity` não precisa entrar: a AWS sempre permite.

Se faltar uma das ações, o resto continua funcionando e a tela avisa qual ação acrescentar (por exemplo: "Sem permissão para listar funções Lambda em us-east-1 (lambda:ListFunctions)").

**Custo para você na AWS:**

| Chamada | Preço | Como o Aero economiza |
|---|---|---|
| `cloudwatch:GetMetricData` | US$ 0,01 a cada 1 000 métricas | coleta a cada **10 min**; só recursos ligados (máx. 50 por coleta). Ex.: 10 métricas ≈ US$ 0,43/mês |
| `ce:GetCostAndUsage` | US$ 0,01 por chamada | lê o custo **2 vezes por dia** ≈ US$ 0,60/mês |
| `Describe*` / `List*` | grátis | — |

A previsão do mês é uma conta simples (gasto até agora ÷ dias passados × dias do mês), sem a chamada paga `GetCostForecast`.

**Estados:** EC2/RDS parados e Lambda inativa = **Dormindo** (parado de propósito, sem alerta). RDS com falha ou disco cheio = fora do ar. Load balancer `active_impaired` = atenção.

## Cloudflare

**O que lê:**
- **Zonas** (domínios): status, plano e, por hora, requisições, requisições em cache (% de cache), ameaças bloqueadas e erros 5xx servidos pela borda (GraphQL Analytics, funciona no plano Free).
- **Buckets R2:** nome, local e data de criação; tamanho e número de objetos (a medida mais recente das últimas 24 h); operações por hora, separadas como a Cloudflare cobra: **Classe A** (gravar e listar) e **Classe B** (ler). Apagar é grátis e não conta.

**Credencial:** um **API Token** personalizado (não a Global API Key, que a tela recusa):

| Permissão | Para quê |
|---|---|
| Zone → Zone → Read | listar zonas e status |
| Zone → Analytics → Read | tráfego por hora |
| Account → Workers R2 Storage → Read | listar buckets R2 |
| Account → Account Analytics → Read | tamanho, objetos e operações dos buckets |

Em **Zone Resources**, escolha `Include → All zones` ou só as zonas dos seus sites; em **Account Resources**, a sua conta. As duas partes são opcionais: um token só com zonas ou só com R2 funciona, e um token sem permissão de R2 não gera aviso. Se a Cloudflare não deixar juntar permissões de zona e de conta no mesmo token, conecte a Cloudflare duas vezes, uma com cada token. As permissões DNS, Firewall e SSL que já estão no seu token não atrapalham; o Aero ainda não as usa.

**Estados:** zona pausada = Dormindo; `pending` (nameservers ainda não apontados) = atenção; `moved`/desativada = fora do ar. Coleta a cada 5 min; os números chegam por hora fechada.

## Supabase

**O que lê:** projetos da conta, a saúde de cada serviço (banco, login, API REST, arquivos, tempo real) e o número de requisições.

**Credencial:** um **access token da conta** (`sbp_…`), em supabase.com/dashboard/account/tokens. As chaves `anon`/`service_role` de projeto são recusadas.

**Estados:** projeto do plano free pausado = **Dormindo** ("plano free pausa após 7 dias sem uso"), sem alerta. Banco com problema = fora do ar; outro serviço com problema = atenção. **Exceção:** se a API REST (Data API) do projeto está desligada, ou sem nenhum schema exposto, o teste de saúde dela sempre falha e o log do Supabase enche de erros de schema. Nesse caso o Aero confere a configuração (`/projects/{ref}/postgrest`, lendo só a lista de schemas, nunca o segredo JWT que vem junto) e ignora essa falha. Se a API REST está ligada e falhando, continua valendo como "atenção". Projetos pausados não são consultados (economiza chamadas). Coleta a cada 5 min.

## Render

**O que lê** (API REST do Render, só `GET` em `api.render.com`):
- **Serviços:** web services, sites estáticos, serviços privados, workers e cron jobs, com região, plano e endereço.
- **Deploys:** os 5 últimos, com o estado e a mensagem do commit.
- **Eventos das últimas 24 h:** queda do servidor (`server_failed`) e volta (`server_available`).
- **Requisições por hora** dos web services. Serviços free podem não ter esse número; nesse caso, sem aviso.

**Não acorda o serviço:** o Aero nunca chama o endereço `*.onrender.com`. Por isso serve melhor que o Uptime HTTP para serviços free, que dormem depois de 15 min sem acesso: uma checagem a cada poucos minutos os manteria acordados e gastaria as 750 horas grátis do mês.

**Credencial:** uma **API key** (`rnd_…`), em Account Settings → API Keys. Ao criar, escolha a permissão **"Read only"** (conferido em render.com/docs/api em 08/12; antes este texto dizia que não existia). Uma key "All" também funciona, mas pode mudar tudo. O Aero guarda cifrada e, com esta chave, só faz leituras. Reiniciar e refazer deploy usam a chave de ações, separada (veja [Ações do Claude](#ações-do-claude-chaves-de-escrita)).

**Estados:**

| Situação | Estado |
|---|---|
| suspenso por você | Dormindo (sem alerta) |
| suspenso por pagamento, pelo Render ou por reiniciar sem parar | fora do ar |
| servidor caiu e não voltou (`server_failed` sem `server_available` depois) | fora do ar, com o motivo |
| último deploy falhou, mas a versão anterior continua no ar | atenção |
| deploy falhou e não há versão no ar | fora do ar |
| deploy em andamento | vale o último deploy terminado |
| plano free sem nenhuma instância rodando (`GET /services/{id}/instances` vazio) | Dormindo ("acorda no próximo acesso"), sem alerta |
| plano free acordado, sem falha | saudável, com a nota "plano free (dorme sem acesso)" |

O motivo vai para o incidente ("Último erro: …"). Coleta a cada 5 min (padrão): serviços + 2 chamadas por serviço (3 nos web services free), longe do limite de 400 leituras por minuto do Render.

## Oracle Cloud (OCI)

**O que lê** (SDK oficial `oci-*`, só leituras, na região informada):
- **Tenancy e compartimentos:** o nome da conta e todos os compartimentos ativos (incluindo os de dentro de outros).
- **Instâncias de computação** de cada compartimento: forma (shape), OCPUs, memória, estado, domínio de disponibilidade. As terminadas somem da lista.
- **Métricas** (Monitoring, namespace `oci_computeagent`, períodos de 5 min) das instâncias ligadas: CPU % e memória % (média), bytes de rede recebidos e enviados (soma).
- **Discos:** boot volumes e block volumes (tamanho, estado, compartimento) e quantos backups de volume existem. A cada coleta.
- **Object Storage:** cada bucket com tamanho e número de objetos aproximados (a Oracle atualiza esses números algumas vezes por hora) e se é público. **Uma vez por hora** e na tela Conectar, porque o Object Storage grátis tem 50 mil requisições por mês: cada leitura gasta ~7 (namespace, lista por compartimento, 1 por bucket), cerca de 5 mil por mês. O Aero nunca lê o conteúdo dos arquivos.
- **Uso do Always Free** (um recurso só, também de hora em hora): quanto a tenancy usa do grátis, conferido na página oficial em 06/12.

  | Item | Grátis | Conta como usado | Avisa |
  |---|---|---|---|
  | OCPUs e memória Ampere A1 | 2 OCPUs e 12 GB no total | instâncias A1 ligadas (o grátis é em horas de uso; parada não gasta) | só se passar |
  | VMs E2.1.Micro | 2 | todas que não foram terminadas | só se passar |
  | Discos (boot + block) | 200 GB | soma dos tamanhos | a partir de 90 % |
  | Backups de volume | 5 | os que existem | só se passar |
  | Object Storage | 20 GB (conta só grátis; conta paga: 10 GB por camada) | soma dos buckets | a partir de 90 % |

  Usar a A1 inteira (2 OCPUs, 12 GB) é o plano normal e não gera aviso. Um item cuja listagem falhou fica de fora, nunca aparece como 0.

**Credencial:** uma **chave de API** (par RSA) de um usuário só de leitura. Cinco campos: OCID da tenancy, OCID do usuário, fingerprint, região (ex.: `sa-saopaulo-1`) e a chave privada (`-----BEGIN PRIVATE KEY-----`). Chave com senha não é aceita. A chave pode ser colada inteira; se as quebras de linha virarem espaços, o Aero refaz o PEM.

**Como criar (uma vez, no console da Oracle, como administrador):**
1. **Identity → Groups:** crie o grupo `AeroLeitura`.
2. **Identity → Users:** crie o usuário `aero-leitura` e coloque-o no grupo.
3. **Identity → Policies** (no compartimento raiz), com estas 6 linhas:
   ```
   Allow group AeroLeitura to inspect tenancies in tenancy
   Allow group AeroLeitura to inspect compartments in tenancy
   Allow group AeroLeitura to read instances in tenancy
   Allow group AeroLeitura to read metrics in tenancy
   Allow group AeroLeitura to inspect volume-family in tenancy
   Allow group AeroLeitura to read buckets in tenancy
   ```
   As duas últimas linhas são para discos e buckets; sem elas, o resto funciona e a tela avisa o que falta.
   (Em domínios de identidade que não são o padrão, use `group '<Domínio>'/'AeroLeitura'`.)
4. No usuário, **API keys → Add API key → Generate API key pair**: baixe a chave privada e copie o **fingerprint**. O quadro "Configuration file preview" mostra também os OCIDs e a região.
5. Cole tudo na tela **Integrações → Oracle Cloud → Conectar** e teste.

A chave privada baixada não deve ficar na pasta do projeto: depois de colar, guarde-a num gerenciador de senhas ou apague.

**Estados:**

| Situação | Estado |
|---|---|
| `RUNNING` | saudável |
| `STOPPED` / `STOPPING` | Dormindo (sem alerta) |
| `TERMINATING` | atenção |
| `TERMINATED` | some da lista |
| disco `FAULTY` | fora do ar |
| bucket público | atenção ("qualquer pessoa com o endereço lê os arquivos") |
| Uso do Always Free acima do limite (ou disco/Object Storage em 90 %) | atenção, com o item na mensagem |
| outros (`PROVISIONING`, `STARTING`…) | desconhecido |

**Always Free:** instâncias `VM.Standard.A1.Flex` e `VM.Standard.E2.1.Micro` aparecem com a nota "forma Always Free". A Oracle pode **recuperar** instâncias Always Free paradas de uso: em 7 dias, CPU p95 abaixo de 20 %, rede abaixo de 20 % e (na A1) memória abaixo de 20 %. O detalhe do recurso avisa quando a CPU média fica baixa. Fonte: docs.oracle.com, página "Always Free Resources" (conferida em 06/12).

**Erros:** chave recusada (401) para tudo e marca a integração como "chave inválida". Falta de permissão (404 `NotAuthorizedOrNotFound`) em compartimentos ou métricas vira aviso, e o resto continua; a mensagem diz qual linha da política falta.

**Custo:** as leituras do Monitoring cabem com folga na cota grátis (1 bilhão de pontos lidos por mês). Coleta a cada 5 min (padrão): 5 chamadas por compartimento (instâncias, volumes, boot volumes, 2 de backups) + 4 de métricas; Compute e Block Volume não têm cota de requisições no grátis. O Object Storage fica em ~5 mil das 50 mil requisições do mês.

## Azure

**O que lê:** máquinas virtuais, App Service (apps e funções) e o custo do mês. Métricas a cada 5 min: CPU, memória, rede, requisições, erros 5xx e tempo de resposta, em até 50 recursos por conta.

**Credencial:** um aplicativo do Microsoft Entra ID com segredo (ID da assinatura, do diretório e do aplicativo + segredo). Funções na assinatura: **Leitor** e **Leitor de Gerenciamento de Custos**. Sem a segunda, o resto funciona e o custo vira aviso.

**Estados:** VM desalocada = parada, sem alerta. VM parada **sem** desalocar também não alerta, mas o Aero avisa que o Azure continua cobrando.

**Custo:** Azure Monitor tem 1 milhão de chamadas grátis por mês; depois, US$ 0,01 por 1.000 (conferido em 28/12). O custo do mês é lido no máximo a cada 12 h.

## MongoDB Atlas

**O que lê:** clusters de todos os projetos que a conta enxerga: estado, nó primário, conexões e operações por segundo; CPU só nos dedicados. Usa a API de administração: não entra no banco nem lê dados.

**Credencial:** uma **conta de serviço** (Client ID + Secret) com *Organization Read Only* ou *Project Read Only*. O segredo vence em até 365 dias. Se a organização exigir lista de IPs para a API, acrescente o IP público do servidor do Aero, ou o Atlas responde 403.

**Estados:** cluster pausado = Dormindo, sem alerta (o grátis pausa após 30 dias sem conexão). Dedicado sem enviar métricas há mais de 15 min = atenção. No grátis e no Flex isso não alerta, porque a coleta para sozinha sem conexões.

## GitHub (quadro)

Um token **fine-grained só de leitura por site**, colado em **Integrações → GitHub no quadro**. A API confere o token no GitHub antes de guardar, e ele fica cifrado (`secretContext.integration(org, "github")`). O worker lê **a cada 1 min**.

**Criar o token:**

1. github.com/settings/personal-access-tokens/new → nome "Aero".
2. **Repository access:** "Only select repositories", com os repositórios do site.
3. **Permissions → Repository:**
   - **Contents** e **Pull requests**: **Read-only**;
   - Metadata entra sozinho.

Token clássico (`ghp_`) funciona, mas enxerga todos os repositórios; a tela avisa.

**O que é lido por repositório** (até 20, os com push mais recente):

| O quê | Como | Consumo |
|---|---|---|
| PRs atualizados (50) | `If-None-Match`; sem mudança, `304` | gratuito no limite do GitHub |
| Branches (100) | `If-None-Match`; sem mudança, `304` | gratuito no limite do GitHub |
| Commits novos da branch padrão | desde a última leitura; na primeira, 14 dias | 1 chamada por minuto por repositório |

Com 20 repositórios, isso fica em cerca de 1.200 das 5.000 chamadas por hora.

**Como um cartão é ligado:**
- o código do cartão (`LOJA-12`, sem diferenciar maiúsculas) no nome da branch, no título ou no corpo do PR, ou na mensagem do commit. O código é trocável em Quadro → Configurar (ex.: `TARC`), e os códigos antigos (`boards.prefix_history`) continuam valendo;
- o cartão aberto tem **copiar branch** (`loja-12-titulo-do-cartao`);
- os links vão para `card_links`, e branch que some do repositório fica marcada "apagada".

**Mover sozinho** (ligado por padrão; desliga em Integrações):

| Quando | O cartão vai para |
|---|---|
| PR aberto (não rascunho), cartão em Ideias, A fazer ou Em andamento | a primeira coluna de Revisão |
| PR mergeado | a primeira coluna de Concluído |

Regras:
- só quando o estado do PR muda, então o cartão que você move de volta fica onde você pôs;
- nunca na primeira leitura, para que conectar não reorganize o quadro com PRs antigos;
- respeita o limite WIP e resolve o incidente ligado, como quando uma pessoa move;
- o histórico mostra **GitHub** com o PR.

**Quem vê o quê:**
- branches, PRs e commits no cartão e os nomes dos repositórios só aparecem para quem tem `code.view`, e o servidor corta para quem não tem;
- conectar, trocar o token, "Ler agora" e desconectar exigem `integrations.manage` no site.

Desconectar apaga o token e os links do quadro; os cartões ficam onde estão.

O quadro (`GET /board`) diz se a loja tem GitHub (`github.connected`). Sem ele, o cartão aberto mostra o atalho **Conectar GitHub**, que leva a `/integracoes?site=…#github`, para quem tem `integrations.manage`.

**Teste local:** `GITHUB_API_URL` aponta o cliente para um GitHub de mentira. Serve só para teste de ponta a ponta e nunca deve ser usada em produção.

### Plano free que dorme (Render, Heroku Eco)

Não monitore pelo Uptime HTTP um endereço de plano free que dorme: cada checagem acorda a máquina, ela nunca dorme e gasta as horas grátis (no Render, 750 por mês). Use a integração Render, que lê o estado pela API sem acessar o site. As telas avisam nos dois lugares: no Uptime, ao digitar um endereço `*.onrender.com` ou `*.herokuapp.com` (`sleepyHost`), e ao conectar o Render.

## Intervalo de coleta e recursos apagados

- **Intervalo:** cada integração tem o seletor **Coletar**: manual, 1, 5, 10 ou 30 min, ou 1, 3, 6, 12 ou 24 h (padrão: AWS 10 min, os outros 5 min). Ao lado de cada opção aparece **quanto custaria por mês**, calculado com o que a última coleta realmente leu. Só quem tem `integrations.manage` vê e muda; a API aceita apenas esses valores.
  - **Manual:** nada é lido sozinho (nem alertas daquela conta) até alguém tocar em **Coletar agora**. Mostra o custo de uma coleta.
  - **Sem buracos:** toda coleta busca até as últimas 24 h de métricas, então qualquer intervalo até 24 h guarda tudo.
  - **O que custa e o que não custa** (preços oficiais conferidos em 06/12):

    | Provedor | Leitura | Preço | Frequência máxima |
    |---|---|---|---|
    | AWS | CloudWatch `GetMetricData` | US$ 0,01 por 1.000 métricas lidas, fora do grátis | 1 por janela de 5 min |
    | AWS | Cost Explorer | US$ 0,01 por requisição | 1 a cada 12 h |
    | Oracle | Object Storage (buckets) | 50 mil requisições grátis/mês | 1 por hora |
    | Oracle | Compute, discos, Monitoring | sem cobrança por leitura no Always Free | cada coleta |
    | Cloudflare | lista de buckets R2 | pode contar como operação Classe A: 1 milhão grátis/mês, depois US$ 4,50 por milhão | cada coleta |
    | Cloudflare | Analytics (tráfego, R2) | vem com o plano, sem preço por consulta publicado; 300 consultas a cada 5 min | cada coleta |
    | Supabase | API de gerenciamento | sem cobrança; 120 por minuto | cada coleta |
    | Render | API | sem cobrança; 400 leituras por minuto | cada coleta |
    | Azure | Azure Monitor (métricas) | 1 milhão de chamadas grátis/mês, depois US$ 0,01 por 1.000 | 1 por janela de 5 min |
    | MongoDB Atlas | API de administração | preço por leitura não encontrado na documentação | cada coleta |

    Exemplo AWS com 30 métricas: a cada 5 min ≈ US$ 3,19/mês (CloudWatch US$ 2,59 + Cost Explorer US$ 0,60); a cada 24 h ≈ US$ 0,31/mês. Coletar a cada 1 min custa o mesmo que 5 min, porque as métricas chegam em janelas de 5 min.
  - **AWS:** cada chamada ao `GetMetricData` leva só as métricas cujos pontos cabem numa página (100.800 pontos), para nenhuma métrica ser pedida, e cobrada, duas vezes.
- **Recurso apagado no provedor:** aparece apagado, como "não encontrado no provedor", sem alertar e fora das contagens da Visão geral. Se alguma listagem falhou na coleta (sem permissão, erro do provedor), nada é marcado como apagado naquela vez. O botão **Remover** apaga o recurso e o histórico dele; a API recusa remover o que o provedor ainda lista.

## Ações do Claude (chaves de escrita)

Desde 08/12 (Parte 6c), o Claude pode **sugerir** uma ação num incidente; ela só roda depois que alguém com a permissão **"Aprovar ações"** no site toca em Aprovar e confirma. Para cada conta conectada: **Integrações → (conta) → Ações do Claude**. Ali você liga as ações que o Claude pode sugerir e cola uma **chave de ações**, separada da chave de leitura. O Aero confere a chave **sem mudar nada** no provedor e guarda cifrada (contexto próprio: a chave de leitura não abre como chave de ações, nem o contrário). "Apagar" tira a chave; a partir daí nada pode ser aprovado para essa conta.

| Provedor | Ações | Chave de ações (mínima) | Como o Aero confere |
|---|---|---|---|
| Render | Reiniciar o serviço; Refazer o deploy (último commit, sem limpar o cache) | API key com permissão de escrita, criada só para o Aero | lista os owners (`GET /owners`) |
| Oracle | Reiniciar a VM (SOFTRESET); Ligar a VM parada (START) | usuário separado num grupo `AeroAcoes` com `Allow group AeroAcoes to use instances in tenancy` (dá `INSTANCE_POWER_ACTIONS`) e chave de API própria | lê a tenancy |
| AWS | Reiniciar a instância EC2 | usuário IAM separado (ex.: `aero-acoes`) com política só com `ec2:RebootInstances` | `sts:GetCallerIdentity` + `RebootInstances` com **DryRun** numa EC2 já conhecida (responde "permitido" sem reiniciar) |
| Cloudflare | Limpar todo o cache da zona | API Token com a permissão de zona **Cache Purge**, só nas zonas desejadas | `GET /user/tokens/verify` (token ativo) |

Política da AWS para o usuário de ações:

```json
{
  "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Action": "ec2:RebootInstances", "Resource": "*" }]
}
```

Limites conferidos em 08/12: a Cloudflare grátis aceita **5 limpezas totais de cache por minuto**; o Render não reinicia cron jobs; a Oracle pode não ter capacidade A1 livre para ligar uma VM ("Out of host capacity"). Em todos esses casos a ação fica como **falhou**, com o motivo, e nada mais é tentado sozinho.

## Segurança das chaves

**Como a chave é guardada:**
- **Cifragem em envelope com AES-256-GCM:** cada chave ganha uma chave de dados própria e aleatória. Ela cifra o segredo e é embrulhada pela `MASTER_KEY`, que só existe no `.env` do servidor (nunca no banco nem nos backups).
- **Amarrada ao dono:** o envelope é preso ao contexto `integration:<organização>:<provedor>` (ou `uptime-headers:<organização>`), via dados adicionais do GCM. Copiado para a linha de outra conta, de outro provedor ou para outro uso, não abre. Mudar um único byte também faz falhar.
- **A chave nunca volta:** a API não devolve chaves em nenhuma resposta (nem mascaradas), não grava no histórico e não aparece nos logs.
- **No navegador:** a chave fica só no formulário, em campo de senha, e some ao fechar a tela.
- **Antes de salvar:** a chave é testada no provedor. Uma chave recusada não é salva.

**Testado ao vivo (27/11):** foram enviadas chaves-isca pela API.
- As iscas não apareceram no dump do banco inteiro, nas respostas da API nem nos logs.
- Um envelope copiado para outro lugar pelo banco foi recusado pelo worker, com mensagem e sem derrubar a coleta.
- A auditoria apontou essa adulteração.

**Comandos** (mostram só ✓/✗ e contagens, nunca valores):

```bash
npm run keys:audit   # todas abrem? estão amarradas ao dono? algum segredo às claras em qualquer coluna do banco? a MASTER_KEY aparece no banco?
npm run keys:rotate  # recifra tudo com a MASTER_KEY atual (e atualiza envelopes antigos para o formato amarrado)
```

**Trocar a `MASTER_KEY`** (se vazar, ou de tempos em tempos):
1. Gere uma nova no seu terminal: `openssl rand -base64 32`.
2. No `.env`, mova a atual para `MASTER_KEY_PREVIOUS` e ponha a nova em `MASTER_KEY`. Reinicie: tudo continua abrindo, porque as duas são testadas.
3. Rode `npm run keys:rotate` e depois `npm run keys:audit`.
4. Apague `MASTER_KEY_PREVIOUS` e reinicie.

Guarde a `MASTER_KEY` também no seu gerenciador de senhas. Sem ela, as chaves guardadas não abrem: seria preciso colar todas de novo com **Trocar chave**. A `MASTER_KEY` é recusada se tiver o tamanho errado ou não parecer aleatória.

**Ainda falta (Parte 7, produção):** HTTPS no endereço público, para a chave viajar cifrada do navegador até a API, e limite de tentativas no "Testar conexão".

## Como funciona por dentro

- **Pacote:** `@aero/connectors/cloud` (entrada separada para o site não carregar o SDK da AWS). Cada conector tem `parseCredentials` (checa o formato, sem rede) e `sync` (descoberta + métricas numa passada só).
- **Worker:** o `tick` de 15 s também agenda um `sync` por integração vencida. Cada `sync`:
  1. abre a chave;
  2. descobre os recursos e grava ou atualiza cada um;
  3. marca os que sumiram do provedor ("não encontrado no provedor", com histórico mantido);
  4. liga os novos ao site;
  5. grava as métricas;
  6. registra mudanças de estado em `events`.
- **Sem métrica repetida:** cada integração guarda `metrics_cursor`, o fim da última janela coletada. A próxima coleta pede só períodos **fechados depois dele** (AWS: 5 min, atraso de 5 min; Cloudflare e Supabase: 1 h). Depois de um tempo parado, busca no máximo 3 h (AWS) ou 24 h para trás. O cursor só avança depois que as métricas foram gravadas.
- **Erros:**
  - chave recusada ou provedor fora: a integração fica **fora do ar**, com a mensagem no card da Visão geral e na tela de Integrações (`meta.failing`);
  - falha de rede: mantém o último estado;
  - falta de uma permissão: vira aviso, e o resto da coleta segue.
- **Visão geral:** `/api/me/providers` devolve um card por provedor e site, com o texto do card, os recursos ligados e o gráfico das últimas 24 h. No gráfico, CPU é média; requisições são soma. O custo vem por conta AWS, só para quem tem `costs.view`. O provedor conectado substitui o card de exemplo; Azure, MongoDB Atlas e Render seguem no exemplo.
- **Testes:** respostas gravadas em `packages/connectors/src/cloud/fixtures.ts`, sem rede.
