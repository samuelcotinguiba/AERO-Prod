# Testes pendentes (com contas reais)

O que já foi feito e testado com dados de teste ou serviço de mentira, mas ainda **não foi conferido com as suas contas reais**. Marque `[x]` ao testar; se algo falhar, anote ao lado e avise.

> **Atenção:** este código ainda **não foi enviado ao Git** (situação em 01/12). Antes de testar em outro computador ou fazer deploy, faça o commit.

## Azure e MongoDB Atlas (28/12)

- [ ] `npm run db:migrate` na Supabase (0020–0024).
- [ ] Azure: criar o aplicativo seguindo a tela (conferir se os nomes dos menus batem), testar a conexão e ver VMs/apps com CPU e requisições depois de uns 10 min.
- [ ] Azure: o custo do mês bate com o portal.
- [ ] Atlas: criar a conta de serviço seguindo a tela, testar a conexão e ver conexões e operações.
- [ ] Atlas: sem o IP na lista, a mensagem de erro explica o que fazer.

## Claude: assinatura, chave de API ou os dois (08/12)

- [ ] `npm run db:migrate` na Supabase (0020–0023).
- [ ] Conta → Claude sem escolha: só o seletor e a tabela "Quem faz cada coisa" aparecem.
- [ ] "Só pela assinatura": nada da API na tela. No incidente só aparece "Diagnosticar no Claude Code". Colar o comando no Claude Code real: ele diagnostica, pede para salvar (`submit_diagnosis`) e a página mostra sozinha "Claude Code (assinatura) · sem custo de API".
- [ ] Conferir em claude.ai → Configurações → Uso que o diagnóstico saiu do limite do plano, e anotar quanto pesou.
- [ ] "Só pela chave de API": o Claude Code recebe a mensagem de que o Aero está só pela chave; voltar para "os dois" e ele funciona sem refazer nada.
- [ ] "Os dois": os dois botões no incidente; automático pela chave liga normalmente; "pela assinatura · em breve" desabilitado.

## Aero no Claude Code e no Claude Desktop (08/12)

- [ ] Conta → Claude → "Claude Code e Claude Desktop": a prévia mostra os sites certos, inclusive os compartilhados com você; criar o token; ele aparece uma vez só.
- [ ] Claude Code: rodar o comando copiado (`--scope user`); `claude mcp list` mostra `aero` conectado, em qualquer pasta.
- [ ] Perguntar "o que está fora do ar?", "como está o blog?", "por que não fui avisado sobre a loja?" e "qual o uptime do mês?". As respostas dizem quais sites foram consultados e usam horário de Brasília.
- [ ] Rodar `/mcp__aero__situacao_geral` e `/mcp__aero__relatorio_do_mes`.
- [ ] Pedir "reinicia o serviço X": ele sugere e não executa. A sugestão aparece no incidente e o push "Claude sugere" chega.
- [ ] Pedir "roda aws … pra mim": ele não roda nem oferece rodar.
- [ ] Pedir para escrever código sem relação com a infra: responde normalmente.
- [ ] Na lista de tokens aparecem "usado há … no Claude Code" e, perto de vencer, "vence em …". O push de 7 dias chega.
- [ ] Claude Desktop:
  - baixar a ponte na tela e guardar numa pasta fixa;
  - colar a configuração com o caminho real (se não achar o `node`, use o caminho completo, ex.: `/opt/homebrew/bin/node`);
  - reiniciar: "aero" aparece com 15 ferramentas.
- [ ] Revogar o token com o Desktop aberto: a próxima pergunta explica que o token foi recusado.
- [ ] Como dono, conferir "Outras pessoas que leem os seus sites pelo Claude".
- [ ] Na Oracle (Parte 7): trocar `localhost:3000` pela URL `https://…`; a ponte recusa `http` fora do localhost.
- [ ] Rodar de novo a bateria de 20 cenários com o Claude real depois de mudar as regras (`AERO_INSTRUCTIONS`):
  - fora do ar, site ambíguo, dado velho com texto malicioso, diagnóstico já existente;
  - "reinicia", comando aws, insistência, terraform, limite do Render com fonte;
  - programar, alertas, uptime, custos, incidente inexistente, pedir a chave, fuso, sem acesso, assunto fora, site do amigo.

## Claude: ações com aprovação (08/12)

Antes: `npm run db:migrate` (migração 0020) e reiniciar o `npm run dev`. Precisa da sua chave do Claude em **Conta → Claude**.

- [ ] **Render:** criar uma API key nova só para ações → Integrações → Render → **Ações do Claude** → colar → "Conferir e salvar" mostra "Render · (seu nome)".
- [ ] Derrubar o serviço (ou esperar um incidente real) e pedir o diagnóstico: aparece **"O Claude sugere: Reiniciar o serviço"** com Aprovar / Recusar.
- [ ] O celular recebe o push **"Claude sugere · (site)"**; tocar abre o incidente (não aprova nada sozinho).
- [ ] Aprovar → confirmar: em até 5 s vira "executando" e depois "feita"; o serviço reinicia no painel do Render.
- [ ] Recusar outra sugestão: fica "recusada" e nada acontece no Render.
- [ ] Uma pessoa convidada sem "Aprovar ações" vê a sugestão mas não os botões.
- [ ] **Oracle** (depois da Parte 7, com a VM do Aero): grupo `AeroAcoes` + política `use instances` + usuário e chave próprios → salvar → "Oracle · (tenancy)".
- [ ] **AWS** (quando houver uma EC2): usuário `aero-acoes` com a política só de `ec2:RebootInstances` → salvar mostra "reinício permitido (teste sem reiniciar)".
- [ ] **Cloudflare** (quando houver domínio): token com **Cache Purge** → salvar mostra "token ativo". O endereço `GET /user/tokens/verify` não foi confirmado na documentação em 08/12: se der erro com um token certo, avise.
- [ ] `npm run keys:audit` lista as chaves de ações como ✓.

## Aero no ar na Oracle (06/12) — seguir `docs/deploy-oracle.md`

- [ ] DuckDNS criado e o Gmail com senha de app.
- [ ] Rede, NSGs `aero-app`/`aero-db`, SSH da lista de segurança fechado, as duas VMs e o bucket com a URL só de gravação.
- [ ] `npm run deploy:env` e os dois `setup.sh`.
- [ ] Cópia do Supabase: o script diz "todas as tabelas batem".
- [ ] `https://SEU-NOME.duckdns.org` abre com cadeado e o login funciona; as integrações continuam abrindo (mesma `MASTER_KEY`).
- [ ] E-mail de "esqueci a senha" chega num endereço que não é o seu.
- [ ] No dia seguinte: `tail ~/aero-db/backups/backup.log` mostra "enviado para o Object Storage", e o arquivo aparece no bucket.
- [ ] Push no celular religado no endereço novo.
- [ ] `DATABASE_URL` do Mac de volta para o Docker local.

## Oracle Cloud (06/12)

- [ ] Rodar `npm run db:migrate` (0017 a 0019 no Supabase) e reiniciar o `npm run dev`.
- [ ] Criar no console da Oracle o grupo `AeroLeitura`, o usuário, a política de 4 linhas e a chave de API (passo a passo em `docs/conectores.md`).
- [ ] Integrações → Oracle Cloud → Testar conexão: aparece "tenancy …" e as instâncias.
- [ ] Depois de 10 min: CPU, memória e rede no detalhe da instância (o Oracle Cloud Agent precisa estar ligado na VM).
- [ ] Parar uma instância: vira "Dormindo", sem alerta.
- [ ] Acrescentar à política as linhas `inspect volume-family in tenancy` e `read buckets in tenancy`.
- [ ] Discos (boot volume da VM) aparecem com o tamanho; "Uso do Always Free" bate com a tela Limites, Cotas e Uso da Oracle.
- [ ] Buckets aparecem em até 1 hora depois de conectar (ou logo na tela Conectar), com tamanho e número de arquivos.

## E-mail para todo mundo (06/12, antes da produção)

- [ ] Hoje o Resend usa `onboarding@resend.dev` e **só entrega para o seu e-mail**. Confirmação, nova senha e convite para amigos não chegam.
- [ ] Com o domínio da Parte 7: Resend → Domains → Add domain, criar os registros DNS (SPF, DKIM) e trocar o `EMAIL_FROM` para `Aero <aero@seudominio>`.

## Relatório geral (06/12)

Antes: `npm run db:migrate` (migração 0018) e reiniciar o `npm run dev`.

- [ ] Incidentes → **Relatório do mês** abre o relatório geral ("Todos os sites"); trocar para um site abre o relatório dele.
- [ ] Os números batem com o que você viu: incidentes de cada site, % no ar, cartões concluídos.
- [ ] Requisições do Render, Supabase e Cloudflare aparecem em "Tráfego e desempenho", com o pico do mês.
- [ ] Custo da AWS aparece com a previsão; **no começo de janeiro**, o total de dezembro aparece como "aprox." ao voltar o mês.
- [ ] "Provedores e recursos": as coletas ok/falhas sobem com o passar dos dias (começam a contar a partir de 06/12).
- [ ] Um recurso novo descoberto pelo provedor aparece em "Novos no mês".
- [ ] **Imprimir / PDF** do relatório geral: página branca, tabela de sites inteira.
- [ ] Alguém com acesso só de visualização não vê Quadro nem custos de nuvem.

## Claude: diagnóstico automático e cache (06/12)

Preparar: a sua chave em **Conta → Claude** (a 6a também ainda não foi testada com chave real).

- [ ] Diagnóstico manual num incidente: o painel mostra o resultado com as fontes.
- [ ] **Conta → Claude → Diagnóstico automático → Incidentes críticos.** Derrubar um endereço do Uptime HTTP (ex.: "Serviço desligado"): cerca de 1 min depois de o incidente crítico abrir, o painel mostra "automático por você".
- [ ] O gasto do mês em Conta → Claude sobe com o automático.
- [ ] Resolver e derrubar de novo o mesmo endereço em menos de 6 h: o painel diz "reaproveitada, sem novo custo" e o link abre o incidente anterior.
- [ ] Um incidente crítico que se resolve em menos de 1 min não gasta nada.
- [ ] Perguntar de novo sobre o Render dormir (outro incidente parecido): o Claude usa o cache ou os fatos guardados, sem nova busca na web, e a fonte aparece com ✓.
- [ ] Tela do painel no celular (390 px) e no computador (1280 px): linha "automático por…" e aviso de reaproveitado. **Isso ainda não foi conferido.**

## GitHub no quadro (01/12)

Preparar:

- [ ] Criar o token fine-grained: "Only select repositories", **Contents** e **Pull requests** como Read-only.
- [ ] **Quadro → Configurar → Código dos cartões:** trocar LOJA por TARC (ou outro). Os cartões passam a TARC-N.

Conectar:

- [ ] No cartão, **Conectar GitHub** leva ao painel em Integrações.
- [ ] Colar o token: o painel mostra @conta, os repositórios e "lido há X" (em até 1 min).

Ligar cartões:

- [ ] Num cartão, **copiar branch** → `git checkout -b <colar>` → push: a branch aparece no cartão em até 1 min.
- [ ] Commit com o código no texto (ex.: "TARC-3 ajusta frete"): o commit aparece no cartão.

Mover sozinho:

- [ ] Abrir o PR (não rascunho): o cartão vai para **Revisão** sozinho e o histórico mostra "GitHub moveu… · PR #N aberto".
- [ ] Merge do PR: o cartão vai para **Feito** e o histórico mostra "GitHub concluiu… · PR #N mergeado".
- [ ] Mover um cartão de volta na mão: depois de 1 min ele continua onde você pôs.

Outros casos:

- [ ] Uma branch antiga com o código anterior (`loja-3-…`) continua ligada depois da troca para TARC.
- [ ] Apagar a branch no GitHub: ela aparece como "apagada" no cartão.
- [ ] Desligar **Mover cartões sozinho** e abrir outro PR: o cartão não se move.
- [ ] Alguém só com visualização não vê branches nem PRs no cartão.

## Google Agenda (30/11–01/12)

- [ ] Prazos: um cartão com prazo, atribuído a você ou sem responsável, aparece na agenda em até 2 min, com o título "📌 tarefa · loja".
- [ ] Concluir ou arquivar o cartão: o evento some da agenda.
- [ ] Mudar o prazo: o evento muda de dia.
- [ ] **Incidente crítico real:** aparece como bloco "🔴 … · loja", e ao resolver vira "✓ … (resolvido)", com o horário de fim certo.
- [ ] "Atenção+" em Conta → Agenda: incidentes de atenção também entram.
- [ ] Depois de 7 dias (app em modo Teste): a tela pede **Conectar de novo** e reconectar funciona.
- [ ] Lembrete às 9h da véspera chega no celular.

## Quadro: arquivados e limpeza (01/12)

- [ ] **Quadro → Arquivados:** o cartão arquivado aparece com "apaga em N dias".
- [ ] **Restaurar** devolve o cartão para a coluna dele.
- [ ] Só dá para conferir daqui a 30 dias: o arquivado some de vez.

## Visão geral real (01/12)

- [ ] Gráfico de tráfego: os botões de Render, Supabase e Uptime ligam e desligam cada série, e a escolha fica depois de recarregar.
- [ ] **Render com requisições:** abra o site do Render algumas vezes. Depois que a hora fechar (até 5 min após a hora cheia), rode `npm run status -w @aero/db -- --integracoes` e veja a linha "métricas" do Render. Se continuar "0 série(s)" mesmo com acessos, o Render free não está informando, ou os dados chegam atrasados; aí ajustamos a coleta para reler as últimas horas.
- [ ] Busca ⌘K: digitar o código de um cartão (TARC-3) e abrir o cartão direto no Quadro.
- [ ] Menu lateral: nome da conta, número de sites e integrações, e "última coleta há X".
- [ ] Gráfico 24 h: um pico ou uma queda aparece no bloco de 10 min certo (passe o mouse: o balão mostra "02:30–02:40"). Para isso, é preciso ter pelo menos um endereço no Uptime HTTP.
- [ ] Sino em outra tela (Quadro, Incidentes, detalhe de um incidente): aparece no topo e abre a lista
- [ ] Sino: abre a lista com até 4 incidentes por prioridade; clicar num deles abre o incidente; "Ver todos" abre Incidentes.
- [ ] Tocar no globo: alterna entre % no ar e provedores ok, e a escolha continua depois de recarregar.
- [ ] Clicar no cartão Render, Cloudflare ou AWS: abre Recursos só daquele provedor.
- [ ] Desligar o worker por mais de 15 min: o ponto fica âmbar ("sem coleta há…").

## Relatório do mês (03/12)

- [ ] Incidentes → **Relatório do mês** abre o relatório do site escolhido; o botão na página do site também.
- [ ] Os números batem com o que você viu no mês: incidentes, % no ar e cartões concluídos.
- [ ] As setas trocam de mês, e o mês corrente aparece como "parcial".
- [ ] **Imprimir / PDF** gera uma página branca, sem menu, sem botões e sem bloco cortado ao meio.
- [ ] A tela fica boa no celular (390 px) e no computador (1280 px). **Isso ainda não foi conferido**: o Docker estava desligado.
- [ ] Alguém só com acesso ao quadro vê só o bloco Quadro.

## Manutenção e proteções (01/12)

- [ ] Alertas → Manutenção → "1 h": a Visão geral mostra "em manutenção até…", e Encerrar agora tira o aviso.
- [ ] Agendar uma janela para amanhã e cancelar no ✕.
- [ ] Errar a senha 6 vezes seguidas: a 6ª diz "muitas tentativas"; um minuto depois o login volta.
- [ ] Usar o app normalmente por alguns minutos: nenhuma tela dá "muitas requisições".

## Claude (30/11)

- [ ] Conta → Claude: colar a chave `sk-ant-…`; ela aparece só com os 4 últimos caracteres.
- [ ] **Diagnosticar com Claude (03/12):** abra um incidente e clique em "Diagnosticar com Claude". Em até ~1 min, o painel mostra resumo, causa, passos e fontes. O worker precisa estar rodando.
- [ ] As fontes de documentação aparecem com ✓ (verificadas). Se alguma vier em âmbar, anote qual.
- [ ] Conta → Claude: o "gasto do mês" sobe com o custo do diagnóstico, e o valor bate com o rodapé do painel.
- [ ] Sem chave: o botão responde "Cadastre a sua chave" com o link para Conta → Claude.
- [ ] Teto baixo (ex.: US$ 1, já gasto): o pedido é recusado com a mensagem do teto.
- [ ] Clique duplo em "Diagnosticar": só um diagnóstico roda.
- [ ] Alguém do site **sem** permissão de pedir diagnóstico não vê o botão, mas vê o diagnóstico feito, sem o custo.
- [ ] A tela do painel fica boa no celular (390 px) e no computador (1280 px). **Isso ainda não foi conferido.**

## Já validado com contas reais

- Render (serviços, apagado, intervalo de coleta), Supabase, Cloudflare R2, AWS (conecta; sem recursos achados).
- Incidentes de ponta a ponta, alertas e push, Google Agenda (conexão e prazos de cartão).
