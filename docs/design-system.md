# Design system — "Arctic Terminal"

Frutiger Aero refinado, escuro: vidro translúcido, bolhas iridescentes, brilho sutil e dados legíveis. Tokens em `apps/web/app/globals.css` (bloco `@theme`).

## Cores — "duas forças"

Só **três cores sinalizam** algo. Todas foram validadas contra o fundo `#121A18`, inclusive para daltonismo (script de validação da skill de visualização de dados).

| Cor | Hex | Significa | Onde aparece |
|---|---|---|---|
| **Mint** (e seu verde vivo) | `#B8F3E0` / `#38EAC1` | o sistema está vivo | série principal dos gráficos, status "Saudável", anel e líquido da esfera |
| **Ember** | `#FF784F` | precisa de você | incidentes e "Fora do ar", Aprovar do Claude, símbolo do Claude, menu ativo, notificações, foco do teclado |
| **Âmbar** | `#EEC25E` | atenção | serviço degradado, linha de SLO |

Tons de apoio — **nunca sinalizam**:

| Tom | Hex | Uso |
|---|---|---|
| Lime | `#D5E6A5` | a "luz" do mint: brilhos em gradientes, iridescência das bolhas (ΔE 7,4 do mint: indistinguível como sinal) |
| Teal | `#6E9E9A` | estrutura: ícones, dados secundários, barras, linha de latência |
| Verde apagado | `#4A7366` | "Dormindo" (planos free que desligam por inatividade) |
| Neutros | `#080B0C` `#121A18` `#26312F` `#EAF4EF` `#9AA9A4` `#6B7A76` | fundo, superfícies, bordas, texto principal/secundário/terciário |

Regras:
- **Status nunca só por cor**: sempre ícone + texto.
- **Calmo quando saudável, alto quando não**: sparklines saudáveis em teal; só problemas ganham cor.
- O botão de **adicionar** (Conectar, Novo site) é **iridescente** (`btn-iris`) — crescer o sistema é a marca, não um alerta.

## Tipografia

Geist Sans (texto e números grandes, proporcionais) + Geist Mono (rótulos `eyebrow`, horários, regiões, IDs). Números grandes **sem** `tabular-nums`; tabelas com.

## Superfícies e componentes

| Classe | O que é |
|---|---|
| `glass` | cartão de vidro: translúcido, desfoque, fio de luz no topo, raio 16 px |
| `well` | área rebaixada dentro de um cartão (campos, listas) |
| `tile` | quadradinho de ícone com brilho |
| `eyebrow` | rótulo em mono, maiúsculas |
| `btn` + `btn-ember` / `btn-iris` / `btn-ghost` | botões em pílula com brilho Aero |
| `segmented` | controle segmentado (período, validade, frequência) |

## Bolhas

Vidro com **borda iridescente** (mint → lime → ember → teal, como película de sabão) — `.bubble`. Grandes e lentas nas margens (`BackgroundBubbles`), uma grande cortada pelo card do topo (`HeroBubbles`), pequenas subindo da esfera (`OrbBubbles`).

## Esfera de saúde (líquida)

`components/health-orb.tsx`
- **Anel**: um segmento por provedor; ativo = verde vivo com brilho, dormindo = verde apagado, problema = grosso e brilhante na cor do status.
- **Líquido**: nível = proporção de provedores sem problema (cheia = saudável). Camadas: **verde no fundo, âmbar no meio, laranja/vermelho por cima** — o problema fica na superfície, que é o que ondula.
- **Animação**: o líquido sobe ao abrir (1,8 s); duas ondas deslocam **exatamente um comprimento de onda** por ciclo (40 e 50 unidades), então o laço não tem emenda; bolhinhas sobem por dentro.

## Gráficos

Sem eixo duplo (requisições e latência são dois gráficos alinhados com cursor compartilhado), linha de SLO tracejada, seletor 24h/7d/30d e visão em **tabela** (equivalente acessível).

## Transição de página — "pilha de vidro"

`.stack-enter` (no `<main>` de todas as telas do app e de login):
- os blocos entram **um após o outro** (75 ms), vindo de baixo, levemente inclinados e **desfocados como vidro embaçado**, e ficam nítidos ao assentar;
- dentro de grades (`.stack-grid`: provedores, incidentes, sites) os cards entram em cascata (55 ms);
- um **reflexo de luz** atravessa cada cartão de vidro ao chegar;
- trocar de site no seletor também reexecuta a animação (`transitionKey`);
- painéis (`role="dialog"`) ficam fora da pilha para abrir na hora.

## Quadro (kanban)

- **Coluna**: cartão de vidro; contador `2/3` quando há limite — laranja quando lota; ao tentar soltar numa coluna cheia, a borda fica laranja e aparece "cheia".
- **Cartão** (superfície `raised`): chave em mono, selo **Claude** (laranja) quando foi ele que criou, prioridade só quando foge do normal (Urgente laranja, Alta âmbar, Baixa apagada), etiquetas com ponto de cor da paleta, chip do incidente ligado (riscado quando resolvido), rodapé com checklist, prazo, PR/branch e avatares.
- **Arrastando**: o cartão levanta (sombra, leve inclinação, borda laranja); o lugar de origem fica translúcido.
- **Celular**: colunas a 86% da largura (a próxima espia na borda, convidando a deslizar), abas com contagem no topo, e "Mover para…" no cartão aberto em vez de arrastar entre colunas.
- **Todos os sites**: colunas por tipo; rodapé do cartão com as iniciais e o nome do site (separado por um fio, como etiqueta de origem). A chave (`LOJA-3`, `BLOG-5`) também identifica o site.
- **Seletor de site**: ponto laranja (crítico) ou âmbar (atenção) com o motivo; o crítico prevalece e mostra só os itens críticos. O menu desce **logo abaixo do botão** em todas as telas (opaco, `.dropdown-enter`), alinhando à direita quando o botão está perto da borda.

## Acessibilidade

- Contraste AA em todo texto sobre vidro; foco visível em Ember. Campos de texto (`.well`) mostram o foco só na própria borda laranja, sem contorno extra por fora.
- `prefers-reduced-motion`: bolhas, ondas, pilha e reflexos param; o líquido fica parado no nível certo.
- Componentes interativos com `role`/`aria-*` corretos (switches, listbox, dialog).
