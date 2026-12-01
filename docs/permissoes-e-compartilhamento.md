# Permissões e compartilhamento

## Conceito

Você agrupa recursos de vários provedores num **site** (ex.: "Loja do João" = serviço no Render + banco no Supabase + zona na Cloudflare) e convida pessoas **só para aquele site**. Elas não veem mais nada.

O dono da organização tem acesso total a todos os sites dela.

## Papéis

Cada papel inclui o anterior.

| Papel | Pode |
|---|---|
| **Observador** | ver o site, métricas e incidentes; receber push e resumo; comentar; ver o histórico |
| **Operador** | + marcar incidente como visto/resolvido; pedir diagnóstico ao Claude; ver o quadro de desenvolvimento |
| **Desenvolvedor** (colaborador) | + criar, editar e mover cartões; ver repositório/PRs ligados; ver logs. *Deploy, nomes de variáveis de ambiente e administração do quadro ficam desligados por padrão* |
| **Dono** | tudo: custos, chaves de API, aprovar ações do Claude, convidar e gerenciar pessoas, editar/excluir o site |

## Ajuste fino

`permissões efetivas = papel ∪ concessões − revogações` (`packages/permissions`).

Exemplos: Observador **+ ver custos**; Operador **− comentar**; Desenvolvedor **+ disparar deploy**.

### Permissões de desenvolvimento

| Permissão | Desenvolvedor por padrão |
|---|---|
| Ver o quadro | sim (Operador também) |
| Criar e editar cartões | sim |
| Mover e concluir cartões | sim |
| Gerenciar colunas, etiquetas e automações | não |
| Ver repositório, branches e PRs ligados | sim |
| Ver logs dos serviços | sim |
| Ver **nomes** das variáveis de ambiente (valores nunca aparecem) | não |
| Disparar deploy ou rollback | não |

Regras (testadas e aplicadas também no servidor):
- ninguém concede uma permissão que não tem;
- só donos criam ou alteram outros donos;
- "editar e excluir o site" vem só com o papel Dono;
- sem "ver o site", nenhuma outra permissão vale.

## Convites

| Regra | Detalhe |
|---|---|
| Quem pode aceitar | **só o e-mail convidado**, e ele precisa estar **confirmado** |
| Validade | escolhida ao convidar: 48 h, 7 dias (padrão) ou 30 dias |
| Token | 32 bytes aleatórios; o banco guarda só o SHA-256 |
| Reenviar | gera link novo (o antigo para de funcionar) e permite escolher outra validade |
| Convidar o mesmo e-mail de novo | cancela o convite anterior pendente |
| Pré-visualização pública | mostra site, quem convidou, papel, permissões e o e-mail **mascarado** (`jo••••@gmail.com`) |

Ao aceitar (numa transação): entra na organização como membro comum, ganha o acesso ao site, recebe preferências de notificação padrão e o histórico registra.

Para quem não tem acesso, um site alheio responde **404** (não 403), para ninguém sondar quais sites existem.

## O que cada pessoa vê

A Visão geral é a mesma tela para todos, filtrada (`/api/me/access`):
- seletor de site no topo ("Todos os sites" ou um site), escondido se a pessoa só tem um;
- custo só soma sites com "ver custos" — sem nenhum, aparece "— sem acesso a custos";
- painel do Claude só com "pedir diagnóstico"; botão Aprovar só com "aprovar ações";
- "Conectar" só com "gerenciar integrações".

## Notificações

Uma pessoa recebe **push** de um incidente só se (`packages/notify`):
1. o recurso pertence a um site que ela acessa;
2. ela tem "receber notificações" nesse site;
3. na preferência daquele site o push está ligado e o incidente é ≥ a gravidade mínima escolhida.

Recurso em dois sites → um aviso só. Planos free **dormindo** nunca alertam.

**Resumo por e-mail:** diário (8h) ou semanal (segunda, 8h), horário de Brasília, por site. Um e-mail por pessoa com só os sites dela; custos só para quem pode vê-los.

Padrão para quem nunca mexeu: push ligado, a partir de "atenção", resumo semanal.

## Comentários e @menções

Um sistema só para cartões e incidentes (tabela `comments`). Regras em `@aero/board`, testadas, e checadas na API:

| | Cartão | Incidente |
|---|---|---|
| Ler a conversa | ver o quadro | ver incidentes |
| Comentar | ver o quadro + comentar | comentar |
| Apagar comentário de outra pessoa | gerenciar o quadro | marcar incidentes |

- **Editar:** só quem escreveu, até 24 h depois, e enquanto ainda puder comentar ali. Comentários do Claude não são editáveis; quem modera pode apagá-los.
- **@menções:** `@primeironome` ou `@parte-do-e-mail`, sem acento. A lista de sugestões e as menções salvas só incluem quem **consegue ler aquela conversa**. Mencionar quem não tem acesso não notifica ninguém, e o autor nunca é notificado por se mencionar.
- **Entrega das menções:** quem foi mencionado fica gravado no comentário. O push e o e-mail chegam com a etapa de Web Push.
- Na tela, a sua menção aparece em laranja (precisa de você) e as dos outros em mint.

## Histórico de atividade

`activity_log` só acrescenta. Registra: site criado, convite enviado/reenviado/cancelado, entrada no site, acesso alterado, pessoa removida ou saiu; cartão criado, editado, movido, **concluído**, **reaberto** e arquivado; comentário criado e apagado; incidente **resolvido** ou **reaberto** pelo cartão.

O cartão aberto tem a aba **Histórico** (quem tem "ver histórico de atividade"). Edições seguidas da mesma pessoa em até 10 min viram uma linha só ("editou prazo e título").

## API

| Rota | Permissão |
|---|---|
| `GET /api/sites` | sites visíveis |
| `POST /api/sites` | dono de organização |
| `GET /api/sites/:id/members` | ver o site (convites só com "convidar") |
| `POST /api/sites/:id/invitations` | convidar |
| `POST …/invitations/:id/resend` · `DELETE …/invitations/:id` | convidar |
| `PATCH /api/sites/:id/members/:id` | convidar (+ regras de dono) |
| `DELETE /api/sites/:id/members/:id` | convidar, ou a própria pessoa saindo |
| `GET /api/invitations/:token` | público |
| `POST /api/invitations/:token/accept` | logado, e-mail convidado e verificado |
| `GET /api/sites/:id/board` | ver o quadro |
| `POST /api/sites/:id/board/cards` · `PATCH …/cards/:id` · `POST …/cards/:id/archive` | criar e editar cartões |
| `POST …/cards/:id/move` | mover e concluir cartões (respeita limite WIP; resolve/reabre incidente) |
| `PUT /api/sites/:id/board/settings` · `POST …/board/labels` | gerenciar o quadro |
| `GET /api/sites/:id/comments?targetType&targetId` | ler a conversa (cartão: ver o quadro; incidente: ver incidentes) |
| `POST /api/sites/:id/comments` | comentar naquele tipo de conversa |
| `PATCH /api/sites/:id/comments/:id` | só o autor, até 24 h |
| `DELETE /api/sites/:id/comments/:id` | o autor, ou quem modera aquele tipo |
| `GET /api/sites/:id/activity?targetType&targetId` | ver histórico de atividade (+ ver aquela conversa) |
| `GET /api/sites/:id/uptime` | ver o site (números só com "ver métricas") |
| `POST /api/sites/:id/uptime` · `PATCH …/uptime/:id` · `DELETE …/uptime/:id` · `POST …/uptime/test` | gerenciar integrações |
| `GET /api/me/uptime` | logado; só sites com "ver métricas" |
| `GET /api/me/access` | logado |
| `GET/PUT /api/me/notifications` | receber notificações no site |
