# Documentação do Aero

Monitor de infraestrutura multi-cloud com alertas no celular, sites compartilhados com amigos e diagnóstico pelo Claude.

| Documento | O que responde |
|---|---|
| [Desenvolvimento](desenvolvimento.md) | Como rodar, variáveis de ambiente, modo demonstração, testes, migrações |
| [Arquitetura](arquitetura.md) | Como o sistema é dividido, como os dados fluem, onde fica cada coisa |
| [Design system](design-system.md) | Cores e o papel de cada uma, superfícies de vidro, bolhas, esfera líquida, animações |
| [Autenticação](autenticacao.md) | Formas de login, 2FA, passkey, como configurar Google/GitHub/Apple |
| [Permissões e compartilhamento](permissoes-e-compartilhamento.md) | Sites, papéis, ajuste fino, convites, quem recebe notificações |
| [Conectores de nuvem](conectores.md) | Como conectar AWS, Cloudflare, Supabase, Render e Oracle Cloud, política IAM mínima, permissões dos tokens, custo das chamadas |
| [Alertas e notificações](notificacoes.md) | Regras de alerta, como ligar o push (VAPID), testar no celular/iPhone, quem recebe, segurança |
| [Integração com o Claude](claude-integration.md) | MCP próprio, escopo de especialista, anti-alucinação, economia de tokens (fase 5) |
| [Aero no ar (Oracle)](deploy-oracle.md) | Passo a passo para subir na Oracle grátis: rede, duas VMs, DuckDNS, Gmail, cópia do Supabase, backup, atualizações |
| [Prompts para o Codex](codex-prompts.md) | Próximas etapas em partes, prontas para colar (regras fixas em `../AGENTS.md`) |
| [Testes pendentes](testes-pendentes.md) | O que falta conferir com as contas reais (GitHub, Agenda, arquivados…) |
| [Decisões](decisoes.md) | Registro das escolhas feitas e por quê |
| [CHANGELOG](../CHANGELOG.md) | O que entrou em cada etapa |

**Regra da casa:** toda etapa nova atualiza o CHANGELOG e os documentos que ela muda.
