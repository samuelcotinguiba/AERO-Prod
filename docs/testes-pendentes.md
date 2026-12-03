# Testes pendentes (com contas reais)

O que já foi feito e testado com dados de teste ou serviço de mentira, mas ainda **não foi conferido com as suas contas reais**. Marque `[x]` ao testar; se algo falhar, anote ao lado e avise.

> **Atenção:** este código ainda **não foi enviado ao Git** (situação em 01/12). Antes de testar em outro computador ou fazer deploy, faça o commit.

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
- [ ] O diagnóstico ainda **não foi construído**: entra quando você criar a chave e pedir.

## Já validado com contas reais

- Render (serviços, apagado, intervalo de coleta), Supabase, Cloudflare R2, AWS (conecta; sem recursos achados).
- Incidentes de ponta a ponta, alertas e push, Google Agenda (conexão e prazos de cartão).
