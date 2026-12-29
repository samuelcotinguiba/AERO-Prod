# Autenticação

Implementada com **Better Auth** (`apps/api/src/auth.ts`), servida em `/api/auth/*` e acessada pelo web via proxy no mesmo domínio.

## Formas de entrar

| Método | Situação | Precisa configurar |
|---|---|---|
| E-mail e senha (mín. 10 caracteres) | pronto | nada (e-mails saem no terminal até haver provedor) |
| Confirmação de e-mail | enviada no cadastro | — |
| Esqueci a senha | link válido por 1 h; mesma resposta exista ou não a conta | — |
| **Passkey** (Face ID, Touch ID, Windows Hello, chave física) | pronto | nada |
| **2FA por app autenticador** (Google Authenticator, 1Password, Authy) + códigos de backup | pronto | nada |
| Google | botão desativado até configurar | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` |
| GitHub | botão desativado até configurar | `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` |
| Apple | botão desativado até configurar | conta Apple Developer (paga) + domínio real |

O front pergunta à API quais provedores estão ativos (`GET /api/meta/auth`) e só habilita esses botões.

## Configurar os logins sociais

Passo a passo também está no `.env.example`.

- **Google:** console.cloud.google.com → APIs e serviços → Credenciais → ID do cliente OAuth (Aplicativo da Web). Redirecionamento: `http://localhost:3000/api/auth/callback/google`.
- **GitHub:** github.com/settings/developers → New OAuth App. Callback: `http://localhost:3000/api/auth/callback/github`.
- **Apple:** Apple Developer Program → Services ID + chave privada → client secret (JWT). Return URL em domínio HTTPS real (Apple não aceita localhost).

Contas com o mesmo e-mail são vinculadas automaticamente entre Google, GitHub e Apple.

## Telas

| Rota | Função |
|---|---|
| `/entrar` | passkey em destaque, e-mail/senha, botões sociais |
| `/entrar/2fa` | código de 6 dígitos (aceita colar) ou código de backup; "confiar neste dispositivo por 30 dias" |
| `/criar-conta` | cadastro com medidor de força da senha |
| `/recuperar-senha` e `/redefinir-senha` | troca de senha por link |
| `/conta/seguranca` | ativar/desativar 2FA (QR code → código → códigos de backup), passkeys, contas conectadas, sair |
| `/conta/notificacoes` | preferências de push e resumo por site |

## Proteção das páginas

`apps/web/proxy.ts` redireciona para `/entrar?next=<página>` quando não há cookie de sessão. É uma checagem otimista — **toda rota da API valida a sessão no servidor**. O `next` só aceita caminhos relativos do próprio site (sem redirecionamento aberto).

## Backend Java (refactor)

O `backend/` reconhece a sessão criada pelo Node. **Ele só lê:** entrar, cadastrar, renovar o prazo da sessão, sair, senha, passkey e 2FA continuam no Better Auth (`apps/api`).

A cada pedido (`identidade/interno`):

1. `FiltroDeSessao` pega o cookie `__Secure-better-auth.session_token` ou, se ele não vier, `better-auth.session_token`. Com o `__Secure-` presente, o outro é ignorado, mesmo que o primeiro não valha.
2. `CookieAssinado` confere a assinatura (HMAC-SHA256) com o `BETTER_AUTH_SECRET`.
3. `Sessoes` procura o token na tabela `session` e exige que não tenha vencido.
4. Sem sessão válida, a resposta é 401 `{"error":"UNAUTHORIZED"}`. Só `/health` é livre.

- **Segredo compartilhado:** o Java precisa do **mesmo** `BETTER_AUTH_SECRET` do Node; com outro, todo cookie é recusado. Sem ele, ou vazio, o backend não sobe.
- **De onde vem:** do `.env` da raiz, quando o backend roda a partir de `backend/`, lido com as regras do Node (`comum/env/ArquivoEnv`). Uma variável de ambiente vale sobre o arquivo. Em contêiner não há `.env`: passe a variável.
- **Sair** apaga a sessão do banco, e o Java recusa o cookie no pedido seguinte. O Node pode aceitar por até 5 minutos, por causa do cache em cookie.
- **CSRF está desligado** no Java. Antes da primeira rota que grave, é preciso conferir ao menos o `Origin`.

## Tabelas

`user` (com `twoFactorEnabled`), `session`, `account`, `verification`, `two_factor`, `passkey`, `organization`, `member`, `invitation` — geradas a partir da definição dos plugins instalados, para casar exatamente com a versão do Better Auth.
