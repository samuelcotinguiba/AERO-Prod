# Integração com o Claude — especificação (Fase 5)

> **Situação em 08/12:** a **6a (diagnóstico sob demanda)**, a **6b (automático + cache de documentação)** e a **6c (ações com aprovação, seção 6)** estão prontas. Diferenças em relação a esta especificação:
> - as ferramentas rodam dentro do worker (sem conector MCP, porque não há URL pública);
> - a resposta vem pela ferramenta `submit_diagnosis` (estrita), e não por `output_config.format` (incompatível com citações);
> - só a busca na web está ligada; o fetch, não;
> - `doc_snippets` guarda o trecho que o Claude **citou** (`cited_text`, até ~150 caracteres), porque o conteúdo bruto da busca vem cifrado;
> - o cache de documentação é **comum a todas as contas** (é documentação pública); a pergunta que achou cada trecho serve só para comparar e nunca é devolvida;
> - `get_costs` tem só o mês corrente (Cost Explorer da AWS), ainda sem comparação com o mês anterior;
> - `provider_facts` começa com 9 fatos conferidos nas páginas oficiais em 06/12 (Render, Supabase, Cloudflare R2, AWS Cost Explorer, MongoDB Atlas);
> - `propose_action` (6c) só é oferecida quando o site tem alguma ação disponível; a lista vai na 1ª mensagem, para o prefixo do cache não mudar;
> - a aprovação acontece **só na tela** do incidente; o push "Claude sugere" abre a página (aprovar direto do push seria fácil demais de tocar sem querer).
>
> O código está em `packages/mcp`, `packages/ai/src/diagnosis.ts`, `packages/ai/src/auto.ts`, `apps/worker/src/ai.ts`, e as ações em `packages/connectors/src/actions`, `apps/worker/src/actions.ts` e `apps/api/src/routes/actions.ts`.

Três requisitos guiam tudo:

1. **Não gastar tokens à toa.** Todo acesso aos dados passa por um MCP próprio que já entrega tudo resumido.
2. **Especialista em cloud, e só isso.** Escopo fechado e saída estruturada.
3. **Não alucinar.** Fatos sobre provedores precisam vir de fonte oficial consultada, com URL.

---

## 1. MCP próprio: `aero-mcp` (`packages/mcp`)

O Claude **nunca** recebe métricas cruas, logs inteiros ou JSON de API de provedor. Ele conversa com um servidor MCP nosso, que agrega os dados no banco antes de responder.

### Ferramentas (todas read-only, exceto `propose_action`)

| Ferramenta | Retorna | Teto de resposta |
|---|---|---|
| `get_incident_context(incident_id)` | Resumo pronto do incidente: regra, recurso, linha do tempo, métricas agregadas antes/durante, mudanças recentes | ~1,5k tokens |
| `list_resources(provider?, status?, kind?)` | Lista compacta (id, nome, tipo, status), paginada | 50 itens/página |
| `get_metrics(resource_id, metric, range)` | Estatísticas de `metrics_hourly` (min/avg/p95/max + até 24 pontos), nunca a série crua | ~600 tokens |
| `get_events(resource_id?, since)` | Mudanças de config e estado (CloudTrail, Activity Log…), só os resumos | 20 eventos |
| `get_costs(provider?, period)` | Custo agregado por serviço e variação | ~400 tokens |
| `get_provider_limits(provider, plan)` | Limites e comportamentos conhecidos, como o plano free do Render dormir após 15 min. Vem da tabela `provider_facts`, já com a fonte | ~300 tokens |
| `search_docs_cache(query, provider)` | Trechos de documentação oficial já buscados antes (cache, TTL de 7 dias) | 3 trechos |
| `propose_action(action_id, params, rationale)` | **Não executa nada.** Cria um registro em `ai_actions` com status `proposed`, que precisa da aprovação humana na UI ou no push | — |

**Regras do servidor:**
- **Teto de tokens por resposta.** Se passar, a ferramenta trunca e devolve `truncated: true` + cursor.
- **Seleção de campos.** Cada ferramenta aceita `fields` para o Claude pedir só o que precisa.
- **Respostas determinísticas.** Chaves ordenadas e sem timestamps de geração, para não invalidar o cache de prompt.
- **Isolamento.** O servidor valida a organização em todas as chamadas (multi-tenant). Credenciais das clouds nunca passam pelo MCP.

### Como o Claude chega ao MCP

- **Na plataforma (worker):** Messages API com o **conector MCP** (`mcp_servers` + `tools: [{type: "mcp_toolset"}]`, beta `mcp-client-2025-11-20`). As duas metades são obrigatórias. O `aero-mcp` precisa de uma URL acessível pela API e de um token por organização.
- **No seu dia a dia:** o mesmo `aero-mcp` pode ser plugado no Claude Code ou no Claude Desktop, para você perguntar da sua infra direto do terminal.
- **Em dev local**, sem URL pública: as mesmas funções expostas como ferramentas client-side no loop do worker, com o mesmo código e a mesma validação.

---

## 2. Especialista em cloud (escopo fechado)

- **System prompt congelado** (rascunho abaixo), sempre idêntico, para ser cacheado.
- **Fora do escopo** (qualquer coisa que não seja infra, cloud, banco, rede, deploy ou custo): recusa em uma linha, sem chamar ferramentas. Custo perto de zero.
- **Saída estruturada** (`output_config.format`, JSON Schema). A UI renderiza o resultado, sem o Claude escrever prosa longa:

```jsonc
{
  "summary": "string (≤ 3 frases)",
  "probable_cause": "string",
  "confidence": "low | medium | high",
  "evidence": [{ "kind": "metric|event|doc", "ref": "id ou URL", "note": "string" }],
  "steps": ["string"],                // ≤ 5
  "sources": ["https://..."],         // obrigatórias quando há fato de provedor
  "proposed_action": { "action_id": "...", "params": {}, "risk": "low|medium|high" } | null,
  "unknowns": ["string"]              // o que não dá para afirmar sem mais dados
}
```

### Rascunho do system prompt

> Você é um especialista sênior em SRE e cloud (AWS, Azure, Cloudflare, Supabase, MongoDB Atlas, Render) dentro da plataforma Aero.
> Responda apenas sobre infraestrutura, bancos de dados, rede, deploy, observabilidade e custo de cloud. Para qualquer outro assunto, responda em uma frase que está fora do seu escopo.
> Dados da infraestrutura do usuário vêm exclusivamente das ferramentas `aero-mcp`. Não presuma valores que você não consultou.
> Qualquer afirmação sobre comportamento, limite, preço ou incidente de um provedor precisa vir de documentação oficial ou status page consultada nesta conversa, ou de `search_docs_cache`, e ter a URL em `sources`. Se não encontrar fonte, diga que não confirmou e liste em `unknowns`.
> Consulte `search_docs_cache` antes de pesquisar na web. Use a busca na web só quando o cache não responder.
> Você nunca executa mudanças. Para sugerir uma, use `propose_action`. Uma pessoa aprova.
> Seja breve: no máximo 3 frases de resumo e 5 passos.

---

## 3. Anti-alucinação: fonte obrigatória

- **Ferramentas de servidor:** `web_search_20260209` e `web_fetch_20260209`, que fazem filtragem dinâmica e por isso **não** devem vir acompanhadas de `code_execution` declarado separadamente.
- **Domínios permitidos** (`allowed_domains`, só fontes oficiais):
  `docs.aws.amazon.com`, `aws.amazon.com`, `health.aws.amazon.com`, `learn.microsoft.com`, `azure.status.microsoft`, `developers.cloudflare.com`, `www.cloudflarestatus.com`, `supabase.com`, `status.supabase.com`, `www.mongodb.com`, `status.mongodb.com`, `render.com`, `status.render.com`.
- **`max_uses: 3`** por diagnóstico, para limitar o custo.
- **Verificação no nosso backend:** toda URL em `sources` precisa ter aparecido nos resultados de busca ou fetch da própria resposta, ou no cache. Se não apareceu, o item é marcado "não verificado" na UI e a confiança cai para `low`.
- **Cache de documentação:** os resultados de busca são salvos na tabela `doc_snippets` (provedor, URL, trecho, data, TTL de 7 dias) e servidos por `search_docs_cache`. Pergunta repetida não gera nova busca.
- **Erros de busca não lançam exceção:** chegam como bloco de resultado com `error_code`. O worker trata e segue sem fonte, marcando em `unknowns`.

---

## 4. Economia de tokens (em ordem de impacto)

1. **Dados pré-agregados pelo MCP**, nunca crus. É o maior ganho.
2. **Cache de prompt:**
   - na ordem `tools` → `system` → contexto do incidente, com o breakpoint depois do system congelado;
   - instruções no meio da conversa como mensagens `system` anexadas, sem editar o system do topo;
   - acompanhar `usage.cache_read_input_tokens`.
3. **Cache de documentação** (`doc_snippets`) antes da busca na web.
4. **Diagnóstico automático só para incidentes `critical`** que continuam abertos depois de 1 min (um blip não gasta nada). Um por incidente; se o mesmo fingerprint no mesmo site teve diagnóstico nas últimas 6 h, a resposta é reaproveitada sem custo. Paga uma pessoa só: o dono da conta primeiro, e só se o diagnóstico típico ainda cabe no teto dela.
5. **Esforço por rota** (`output_config.effort`):
   - `low` para o chat de perguntas rápidas;
   - `medium` para diagnóstico de incidente;
   - subir só se uma medição mostrar ganho.
6. **Tetos de gasto:**
   - `max_tokens` por resposta;
   - `task_budget` nos loops com ferramentas (beta `task-budgets-2026-03-13`);
   - limite mensal de tokens por organização, contado em `ai_sessions`, com o painel avisando a 80%.
7. **Recusa curta** fora do escopo, sem ferramentas.

## 5. Modelo

- **Padrão: `claude-opus-5-5`** ($4 / $20 por milhão de tokens) com esforço baixo ou médio. Com o esforço ajustado, o modelo mais capaz costuma sair mais barato por tarefa resolvida do que um modelo menor que precisa de mais rodadas.
  - O pensamento não pode ser desligado neste modelo. O controle de custo é o `effort`, cujo padrão é `medium`.
- **`fallbacks: "default"`** (beta `server-side-fallback-2026-07-01`): se o modelo recusar uma requisição, outro modelo assume automaticamente na mesma chamada. Sempre conferir `stop_reason` antes de ler a resposta.
- **Trocar para `claude-sonnet-5-5`** ($2 / $10) é uma decisão sua de custo. Vale medir com incidentes reais antes.

## 6. Fluxo de uma ação (6c, pronta em 08/12)

```
incidente → diagnóstico (manual ou automático)
  → o worker lista as ações possíveis no site (actionOptions): recurso do site + ação ligada na integração
    + chave de escrita salva + estado certo (ex.: "ligar" só VM parada)
  → se houver alguma, o Claude recebe propose_action e a lista; pode propor até 2, só se tratarem a causa
  → diagnóstico terminou bem → ai_actions (proposed, 2 h para responder) + histórico + push "Claude sugere"
  → alguém com claude.approve no site toca Aprovar → confirma vendo o efeito → API: proposed → approved
  → worker (a cada 5 s): pega approved (SKIP LOCKED), confere tudo de novo, abre a chave de ESCRITA,
    executa, grava succeeded/failed + histórico e pede uma coleta nova da integração
```

**Ações do catálogo** (`packages/connectors/src/actions/catalog.ts`), escolhidas pelo dono em 08/12:

| Ação | Provedor | Em que recurso | Chamada |
|---|---|---|---|
| Reiniciar o serviço | Render | web service, private service, worker | `POST /v1/services/{id}/restart` |
| Refazer o deploy | Render | os mesmos + static site | `POST /v1/services/{id}/deploys` `{clearCache: "do_not_clear"}` |
| Reiniciar a VM | Oracle | instância ligada | `InstanceAction SOFTRESET` (retry token = id da ação) |
| Ligar a VM | Oracle | instância parada | `InstanceAction START` |
| Reiniciar a instância EC2 | AWS | instância EC2 | `RebootInstances` na região da instância |
| Limpar o cache da zona | Cloudflare | zona | `POST /zones/{id}/purge_cache` `{purge_everything: true}` |

Endpoints conferidos nas páginas oficiais em 08/12 (links no topo de `execute.ts`). Nada que apague, escale ou mude configuração.

**Travas:**
- a credencial de escrita é **separada** (`integrations.action_credentials`), cifrada num contexto próprio: a chave de leitura não abre como de escrita, nem o contrário;
- ao salvar, a chave é conferida **sem mudar nada** (Render lista owners, Cloudflare verifica o token, Oracle lê a tenancy, AWS pergunta a identidade e faz um `DryRun` do reboot);
- quem gerencia a integração liga ou desliga cada ação; sem nenhuma ligada, o Claude nem recebe a ferramenta;
- a API aprova só com `claude.approve` no site, só se ainda estiver `proposed`, dentro do prazo, com a chave salva e a ação ligada (a atualização é atômica: se duas pessoas tocam juntas, só uma vale);
- o worker só executa linhas `approved`, e confere de novo chave, ação ligada, recurso e integração antes de chamar o provedor;
- sugestão sem resposta em 2 h, ou de incidente já resolvido, **expira**; ação presa em `running` por 10 min vira `failed` com o aviso de conferir no provedor;
- tudo vai para o histórico (`action.proposed/approved/rejected/succeeded/failed/expired`).

## 7. Verificação (antes de lançar)

- Pergunta fora do escopo → recusa em 1 frase, zero chamadas de ferramenta.
- Pergunta sobre limite de provedor sem cache → 1 busca em domínio oficial, URL em `sources`, trecho salvo em `doc_snippets`. Repetir a pergunta → nenhuma busca nova.
- URL inventada em `sources` → marcada "não verificada" pelo backend.
- `propose_action` → nenhum efeito real até a aprovação (testado de ponta a ponta em 08/12: 13 checagens com o banco e a API reais, Claude e Render falsos).
- 10 diagnósticos de incidentes simulados → medir tokens por diagnóstico e a taxa de cache hit, e ajustar o `effort`.
