# Alertas e notificações push

Como o Aero decide que algo deu errado, quem fica sabendo e como ligar o push no celular.

## Ligar o push (uma vez por instalação)

1. No terminal, na raiz do projeto:
   ```bash
   npm run push:keys
   ```
   Cria as chaves VAPID e grava direto no `.env` (`VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY`), sem mostrar os valores. Se já existirem, não mexe: trocar as chaves desliga todos os aparelhos já inscritos.
2. Preencha `VAPID_SUBJECT=mailto:seu-email` no `.env` com um e-mail real. É o contato exigido pelo padrão Web Push, e o serviço da Apple (Safari e iPhone) costuma recusar contatos inválidos.
3. Reinicie o `npm run dev`. O worker passa a mostrar `[push] chaves VAPID carregadas: push real ligado`.

Sem as chaves, nada quebra: os alertas abrem incidentes normalmente e o push sai só no log do worker (`[push] (sem chaves VAPID, só no log) …`).

## Ativar num aparelho

**Conta → Notificações → Este aparelho → Ativar notificações** e aceite o pedido do navegador. Depois, **Enviar teste**.

- **Mac / PC (Chrome, Edge, Firefox, Safari):** funciona em `http://localhost:3000`, porque o localhost conta como endereço seguro.
- **Safari no Mac (macOS 13+, Safari 16+):** além de aceitar no Safari, as notificações do Safari precisam estar ligadas em Ajustes do Sistema → Notificações → Safari. No Safari comum, o macOS mostra o símbolo do **Safari** na notificação, e isso não muda pelo site. Para aparecer o **símbolo do Aero**, instale como app: no Safari, Arquivo → Adicionar ao Dock (macOS 14+), abra o Aero pelo Dock e ative as notificações lá dentro (é um aparelho à parte). O Safari pode esconder o aviso crítico depois de alguns segundos (ele não respeita "ficar na tela").
- **Android (Chrome):** precisa de HTTPS (veja abaixo).
- **iPhone / iPad (iOS 16.4+):** precisa de HTTPS **e** do Aero instalado na tela de início. Abra o endereço no Safari → Compartilhar → **Adicionar à Tela de Início** → abra pelo ícone → Conta → Notificações → Ativar. No Safari comum (sem instalar), o iOS não entrega push. A tela avisa isso.

### Testar no iPhone antes do deploy

O celular não alcança o `localhost` do Mac, e o iOS exige HTTPS. Para um teste rápido, use um túnel HTTPS temporário (ex.: `cloudflared tunnel --url http://localhost:3000`) e ajuste `BETTER_AUTH_URL` e `WEB_ORIGIN` no `.env` para o endereço do túnel enquanto testa. O endereço fica público enquanto o túnel estiver aberto: feche quando terminar. A solução definitiva é o deploy com domínio e HTTPS (Parte 7).

## Regras de alerta

Cada site tem as regras padrão (página do site → **Alertas**). Quem tem `incidents.view` vê; só quem tem `integrations.manage` muda (ligar/desligar, gravidade, limite e tempo de espera).

| Regra | Dispara quando | Gravidade padrão |
|---|---|---|
| Fora do ar | o recurso está fora do ar (no Uptime HTTP: 2 checagens seguidas falhando) | crítico |
| Lento ou com erro | o recurso fica lento ou com erro por 5 min (no Uptime HTTP, "lento" já exige 3 respostas lentas seguidas) | atenção |
| CPU alta | a CPU fica acima de 85% durante 10 min (todas as medidas da janela) | atenção |
| Erros na função | uma Lambda passa de 5 erros num intervalo de 5 min | atenção |

- Recursos que **dormem** (planos free) nunca disparam.
- Um recurso fora do ar gera **um** alerta ("Fora do ar"), não dois.
- Métricas de nuvem chegam em lotes, com atraso: a janela termina na medida mais recente, e medidas com mais de 30 min não contam.

## Como o motor funciona

A cada 30 s, o worker (`evaluate-alerts`, uma rodada por vez) cruza as regras de cada site com os recursos ligados a ele:

- **Abre** um incidente quando a condição vale pelo tempo de espera. Só existe **um incidente vivo por regra + recurso**: um índice único no banco garante isso mesmo se duas rodadas coincidirem.
- **Resolve sozinho** quando a condição passa, e manda o push "Resolvido". Esse aviso substitui o anterior no celular e chega sem som.
- **Resolvido à mão** (concluindo o cartão do incidente) não reabre enquanto o problema continuar; só abre um novo se o recurso voltar ao normal e falhar de novo.
- **Cartão automático:** se o quadro do site está com "Claude cria cartões de incidentes", o incidente vira um cartão no topo de "A fazer" (urgente se crítico). Quando o incidente se resolve sozinho, o cartão vai para "Feito". Concluir o cartão resolve o incidente.
- Tudo fica no histórico do site (`incident.opened`, `incident.resolved`, `card.created`/`card.moved` feitos pelo Aero).

As decisões são funções puras e testadas em `packages/notify/src/alerts.ts`; o worker (`apps/worker/src/alerts.ts`) só lê e grava.

## Janela de manutenção

Em **Alertas → Manutenção** você marca um período, agora ou agendado, em que o site está em manutenção:
- as regras continuam avaliando, mas **não abrem incidente** e por isso não mandam push (`sitesInMaintenance` em `@aero/notify/maintenance`, usado pelo motor em `apps/worker/src/alerts.ts`);
- quando a janela acaba, um problema que continue abre o incidente na próxima rodada (30 s);
- limites: no máximo 7 dias; um início no passado conta a partir de agora;
- permissões: ver exige `incidents.view`; criar, encerrar e cancelar exigem `incidents.manage`;
- `GET /api/me/maintenance` alimenta o aviso na Visão geral.

## Quem recebe

Só as pessoas **do site cuja regra abriu o incidente**, com `notifications.receive` nesse site, com push ligado para ele e com gravidade mínima atendida (Conta → Notificações). As regras estão em `@aero/notify` (`pushRecipients`).

## Segurança

- A chave privada VAPID fica só no `.env`; a pública é entregue ao navegador (é pública por definição).
- O conteúdo do push é cifrado de ponta a ponta até o navegador (RFC 8291). O serviço do Google, da Apple ou da Mozilla só transporta.
- O servidor só envia para endereços dos serviços de push reais (Google, Mozilla, Apple e Microsoft, por https). Assim ninguém faz o servidor chamar um endereço interno cadastrando uma "inscrição" falsa (SSRF).
- Ao **sair da conta**, o aparelho cancela a inscrição: a próxima pessoa no mesmo navegador não recebe seus alertas. No mesmo navegador, a inscrição fica sempre com quem entrou por último.
- Até 10 aparelhos por pessoa (os mais antigos saem). Inscrições que o navegador descartou (404/410) são apagadas no envio.
- Ao tocar na notificação, o app só abre caminhos do próprio Aero. O service worker não guarda nada em cache: os dados nunca ficam no aparelho.
- O botão de teste aceita um envio a cada 10 s por pessoa.

## Google Agenda

Canal opcional, por pessoa, em **Conta → Agenda**. É grátis: a API do Google Agenda não cobra.

**Configurar (uma vez, dono do servidor):**

1. console.cloud.google.com → criar projeto → **Biblioteca**: ativar a **Google Calendar API**.
2. **Google Auth Platform**: tipo Externo; em Acesso a dados, adicionar o escopo `…/auth/calendar.app.created`; em Público, colocar o próprio e-mail como usuário de teste.
3. **Clientes → Criar cliente → Aplicativo da Web**, com estas URIs de redirecionamento:
   - `http://localhost:3000/api/calendar/google/callback`;
   - `http://localhost:3000/api/auth/callback/google` (liga também o "Entrar com Google").

   Em produção, use as mesmas URIs com o domínio.
4. Preencher `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` no `.env` e reiniciar.

**Prazo da permissão:** em modo "Teste", o Google vence a permissão a cada 7 dias, e a tela pede "Conectar de novo". Para não vencer, publique o app. Sem a verificação do Google, aparece o aviso "app não verificado" ao conectar, mas funciona até 100 pessoas.

**Como funciona:**

- **Permissão:** o escopo é `calendar.app.created`. O Aero cria o calendário "Aero" e só vê e muda esse calendário; também pede `openid email`, apenas para mostrar qual conta foi usada.
- **Onde fica o acesso:** o token de renovação fica em `calendar_links`, cifrado com `secretContext.calendar(userId)`. Os eventos que o Aero criou ficam em `calendar_events`, com o hash do último envio.
- **Quando sincroniza:** o worker (`apps/worker/src/calendar.ts`) olha a cada 30 s quem está há 2 min sem sincronizar, ou quem mudou algo (`lastSyncAt` nulo). Em cada rodada, compara o que deveria estar na agenda com o que já foi posto lá, e faz no máximo 40 chamadas ao Google.
- **Incidentes:**
  - só entra o incidente ainda aberto na hora da sincronização, conforme a gravidade escolhida;
  - o bloco vai de quando abriu até a próxima meia hora, e é estendido a cada 30 min;
  - ao resolver, o bloco fecha no horário da resolução, fica "livre" e vira histórico (`final`), que não é mais mexido; 30 dias depois (`HISTORY_DAYS`) ele sai da agenda.
- **Cartões:**
  - vira evento o cartão com prazo, fora da coluna "Feito" e não arquivado, nos sites escolhidos; em "Os meus", entram os atribuídos a você e os sem responsável, e em "Todos", todos;
  - a tela mostra o que já está na agenda e, para cada cartão com prazo que ficou de fora, o motivo (`cardLeftOut`, a mesma regra do worker);
  - o evento é de dia inteiro, no fuso de Brasília, com lembrete às 9h da véspera;
  - saiu da regra, o evento é removido.
- **Ids fixos:** cada evento tem um id derivado da origem. Por isso, criar de novo dá conflito e vira atualização, nunca duplicata.
- **Quando o Google recusa:**

  | O que aconteceu | O que o Aero faz |
  |---|---|
  | `invalid_grant` | estado "Precisa conectar de novo" |
  | o calendário "Aero" foi apagado no Google | estado "Sincronização parada", com o botão "Criar de novo" |
  | a pessoa apagou um evento à mão | respeita e não recria |

- **Desconectar:** devolve o acesso ao Google (revoke) e, se a pessoa marcar, apaga o calendário "Aero".
- **Permissões:** os sites e as permissões são relidos a cada rodada (`incidents.view`, `board.view`). Quem perde o acesso perde também os eventos daquele site.

**Diagnóstico:** `npm run status -w @aero/db -- --agenda` (estado, última sincronização, eventos escritos; nunca o token).

## "Claude sugere" (08/12, Parte 6c)

Quando um diagnóstico do Claude propõe uma ação (ex.: reiniciar o serviço no Render), vai **um push por incidente** para quem tem **"Aprovar ações"** e **"Receber notificações"** naquele site, com o push ligado. A severidade mínima escolhida não filtra esse aviso, porque é uma pergunta para você. Tocar abre o incidente; **aprovar é sempre na tela**, com confirmação.

