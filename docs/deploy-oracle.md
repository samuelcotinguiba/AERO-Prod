# Aero no ar: Oracle Cloud (Always Free, São Paulo)

Tudo grátis, em duas máquinas virtuais (VMs) da sua conta Oracle:

```
                 internet
                    │ 443 (HTTPS, Let's Encrypt)
            ┌───────▼────────┐        rede interna da Oracle (10.0.0.0/16)
            │  VM aero-app   │        TLS + senha, só da VM do app
            │ 1 OCPU · 6 GB  ├────────────────────────┐
            │ Caddy · web    │                  ┌─────▼──────────┐
            │ API · worker   │                  │  VM aero-db    │──► backup diário 03:30
            │ Redis · DuckDNS│                  │ 1 OCPU · 6 GB  │    (bucket privado
            └────────────────┘                  │ Postgres 17 +  │     aero-backups)
                                                │ TimescaleDB    │
                                                └────────────────┘
```

- **Endereço:** `https://SEU-NOME.duckdns.org` (grátis). Quando tiver domínio próprio, basta trocar `AERO_HOST`, `BETTER_AUTH_URL` e `WEB_ORIGIN` no `.env` da VM do app e rodar `./update.sh`.
- **E-mail:** por um Gmail com senha de app (chega para qualquer pessoa, até 500 por dia).
- **Banco:** a VM do banco não aceita nenhuma conexão da internet. Só a VM do app entra, com TLS e senha.
- **Segredos:** os arquivos `.env` de produção são gerados no seu Mac (`npm run deploy:env`), copiados por `scp` e nunca vão para o GitHub.
- **Ensaiado no Mac em 06/12:** imagem ARM, banco com TLS, migrações, cópia dos dados (todas as tabelas conferidas), app atrás do Caddy com HTTPS, login, backup e restauração. Repetido em 28/12 com a versão atual.

Tempo estimado: 1 a 2 horas na primeira vez.

---

## 1. Antes da Oracle (no navegador)

### 1.1 DuckDNS (endereço)
1. Entre em **duckdns.org** com Google ou GitHub.
2. Em *sub domain*, crie um nome, por exemplo `aero-samuel`, e toque em **add domain**. O IP pode ficar o que aparecer, porque a VM corrige sozinha a cada 5 min.
3. Deixe aberta a página: o **token** aparece no topo.

### 1.2 Gmail (e-mail)
Recomendado: um Gmail só do Aero (ex.: `aero.alertas@gmail.com`), para não misturar com o seu.
1. **myaccount.google.com → Segurança → Verificação em duas etapas:** ligue. A senha de app exige isso.
2. **myaccount.google.com/apppasswords:** crie uma senha de app chamada `Aero` e copie as 16 letras. Elas só aparecem uma vez.

### 1.3 GitHub (código)
O código vai para um repositório **privado**. A VM baixa de lá com uma chave só de leitura (*deploy key*), criada no passo 4.

---

## 2. Oracle: rede e regras de acesso

Console: **cloud.oracle.com**, região **Brazil East (São Paulo)**. Os nomes do menu podem aparecer em português ou inglês.

### 2.1 Rede (VCN)
Mais simples: ela é criada junto com a primeira VM (passo 3.1), em **Create new virtual cloud network** + **Create new public subnet**. Esse caminho cria a rede, a sub-rede pública e o gateway de internet. **Não use** o assistente "VCN with Internet Connectivity": ele cria também um gateway NAT, cujo custo no Always Free não conseguimos confirmar.

### 2.2 Grupos de segurança (NSG)
Depois que a rede existir: **Networking → Virtual cloud networks → (sua VCN) → Network Security Groups → Create**.

| NSG | Regra de entrada (Ingress) | Origem |
|---|---|---|
| `aero-app` | TCP 22 (SSH) | `0.0.0.0/0` (só entra com a sua chave SSH) |
| `aero-app` | TCP 80 e TCP 443 | `0.0.0.0/0` |
| `aero-app` | UDP 443 (HTTP/3, opcional) | `0.0.0.0/0` |
| `aero-db` | TCP 5432 (Postgres) | Source type **Network Security Group** → `aero-app` |
| `aero-db` | TCP 22 (SSH) | Source type **Network Security Group** → `aero-app` |

### 2.3 Fechar o SSH aberto da sub-rede
**VCN → Security Lists → Default Security List → Ingress Rules:** apague a regra `0.0.0.0/0 TCP 22`, mas mantenha as de ICMP. Assim o SSH vale só pelo NSG: aberto na VM do app e fechado na do banco.

---

## 3. Oracle: as duas VMs

**Compute → Instances → Create instance**, duas vezes:

| Campo | aero-db (crie primeiro) | aero-app |
|---|---|---|
| Image | Canonical **Ubuntu 24.04** (aarch64) | igual |
| Shape | **VM.Standard.A1.Flex**, **1 OCPU, 6 GB** | igual |
| Rede | a VCN do Aero, sub-rede pública | igual |
| IP público | **sim** (só para a VM baixar atualizações; a entrada fica fechada pelo NSG) | **sim** |
| NSG | `aero-db` | `aero-app` |
| Chave SSH | **Upload public key**: `~/.ssh/id_ed25519.pub` do Mac (se não existir: `ssh-keygen -t ed25519`) | igual |
| Boot volume | 50 GB (padrão) | 50 GB |

As duas somam exatamente o grátis da A1 (2 OCPUs, 12 GB) e 100 dos 200 GB de disco.

- **"Out of host capacity":** a A1 em São Paulo às vezes está esgotada. Tente outro *Availability Domain* ou tente de novo mais tarde.
- **Anote:** o **IP público** da `aero-app` e o **IP privado** (10.0.0.x) da `aero-db`. Eles ficam na página da instância, em *Primary VNIC*.

### 3.1 Bucket de backup
1. **Storage → Buckets → Create bucket:** nome `aero-backups`, Standard, **sem acesso público**.
2. **Lifecycle Policy Rules → Create rule:** *Delete* objetos com mais de **14 dias**. Se a Oracle pedir permissão para o serviço, crie em **Identity → Policies** (compartimento raiz):
   ```
   Allow service objectstorage-sa-saopaulo-1 to manage object-family in tenancy
   ```
3. **Pre-Authenticated Requests → Create:** alvo **Bucket**, acesso **Permit object writes** (só gravar), validade longa (ex.: 2 anos). Copie a URL: ela só aparece uma vez. Quem tiver essa URL consegue gravar, mas não ler nem apagar.

O backup diário fica bem abaixo dos 20 GB grátis.

---

## 4. No Mac: arquivos de produção e acesso

### 4.1 Gerar os `.env` de produção
```bash
npm run deploy:env
```
O comando pergunta: o subdomínio e o token do DuckDNS, o **IP privado** da `aero-db`, o Gmail com a senha de app e a URL do backup. O resto é copiado do seu `.env`, como a `MASTER_KEY` (sem ela, as integrações copiadas do Supabase não abrem), login e push. A senha do banco é gerada na hora. Nada é mostrado na tela. O comando grava `deploy/app/.env` e `deploy/db/.env`, que ficam fora do Git.

### 4.2 Atalhos de SSH
Acrescente ao `~/.ssh/config` do Mac:
```
Host aero-app
  HostName IP_PUBLICO_DO_APP
  User ubuntu
Host aero-db
  HostName IP_PRIVADO_DO_BANCO
  User ubuntu
  ProxyJump aero-app
```
Teste com `ssh aero-app` e `ssh aero-db`. O banco é alcançado **através** da VM do app.

---

## 5. VM do banco
```bash
ssh aero-db mkdir -p aero-db
scp deploy/db/compose.yml deploy/db/pg_hba.conf deploy/db/setup.sh deploy/db/backup.sh deploy/db/.env aero-db:aero-db/
ssh aero-db 'cd aero-db && bash setup.sh'
```
O `setup.sh` faz o seguinte:
- instala o Docker;
- cria o certificado TLS;
- deixa o banco escutando **só no IP privado**;
- agenda o backup (todo dia às 03:30 e, aos domingos, também o teste de restauração);
- sobe o Postgres.

## 6. VM do app
```bash
ssh aero-app 'bash -s' < deploy/app/setup.sh
```
1. O script mostra uma **chave pública**. No GitHub: **repositório → Settings → Deploy keys → Add deploy key**, cole a chave e deixe **sem** "Allow write access".
2. Saia e entre de novo (`ssh aero-app`), para o grupo do Docker valer, e baixe o código:
   ```bash
   git clone git@github.com:SEU-USUARIO/SEU-REPO.git ~/aero
   ```
3. No Mac, envie o `.env` do app:
   ```bash
   scp deploy/app/.env aero-app:aero/deploy/app/.env
   ```
4. Na VM, ligue o DuckDNS antes, para o endereço já apontar para cá quando o Caddy pedir o certificado. Depois monte a imagem e crie as tabelas no banco novo:
   ```bash
   cd ~/aero/deploy/app
   docker compose up -d duckdns
   docker build -f ../Dockerfile -t aero:latest ../..
   docker compose run --rm migrate
   ```

## 7. Copiar os dados do Supabase
No Mac:
1. **Pare o `npm run dev`**, para ninguém gravar no Supabase durante a cópia.
2. Atualize a estrutura do Supabase com `npm run db:migrate`. Os dois bancos precisam ter as mesmas migrações; se não tiverem, o script para sem copiar nada.
3. Num terminal, abra o túnel até o banco novo e deixe aberto:
   ```bash
   ssh -N -L 15432:IP_PRIVADO_DO_BANCO:5432 aero-app
   ```
4. Noutro terminal:
   ```bash
   bash deploy/import-supabase.sh
   ```
O script lê o Supabase pelo `DATABASE_URL` do seu `.env` e grava no banco novo. Depois confere **tabela por tabela** e diz se tudo bateu. Ele só roda num banco vazio, então nunca sobrescreve nada. A senha do Supabase não sai do Mac.

## 8. Subir o Aero
Na VM do app:
```bash
cd ~/aero/deploy/app && ./update.sh
```
Abra `https://SEU-NOME.duckdns.org`. Na primeira visita, o Caddy pode levar uns segundos para obter o certificado.

**Atualizações futuras:**
1. No Mac, faça o commit e o push.
2. Na VM, rode `./update.sh`.

O script segue esta ordem: baixa o código, monta a imagem, aplica as migrações e só então reinicia. Se a migração falhar, a versão anterior continua no ar. No fim, ele espera web e API responderem e avisa se alguma não ficou saudável.

---

## 9. Depois de subir
- [ ] **Login com Google/GitHub** (se usar): no Google Cloud Console, acrescente as URIs de redirecionamento `https://SEU-NOME.duckdns.org/api/auth/callback/google` e `…/api/calendar/google/callback`. No GitHub OAuth App, troque a *callback URL*.
- [ ] **Push no celular:** abra o novo endereço no celular, instale o app de novo e ligue as notificações. A inscrição é por endereço.
- [ ] **E-mail:** peça "esqueci a senha" com um e-mail que não seja o seu, para conferir o Gmail.
- [ ] **MongoDB Atlas** (se usar): acrescente o IP público da `aero-app` na API Access List da conta de serviço.
- [ ] **Monitorar a própria Oracle:** em Integrações → Oracle Cloud, conecte a conta (usuário só leitura, `docs/conectores.md`). O Aero mostra as duas VMs, os discos, o bucket e o **Uso do Always Free**.
- [ ] **Máquina ociosa:** a Oracle pode recuperar VM Always Free parada por 7 dias, isto é, com CPU, rede e memória abaixo de 20%. A integração Oracle avisa quando a VM fica abaixo disso. Fique de olho na `aero-db`, que trabalha pouco.
- [ ] **Desenvolvimento no Mac:** aponte o `DATABASE_URL` do `.env` local de volta para o Docker local (`postgres://aero:aero@localhost:5433/aero`). Se continuar no Supabase, o `npm run dev` coleta e alerta em dobro.
- [ ] **Supabase:** mantenha como reserva por 1 a 2 semanas e depois pause ou apague o projeto.

## Comandos úteis (na VM do app, em `~/aero/deploy/app`)
| O quê | Comando |
|---|---|
| Ver o que está rodando | `docker compose ps` |
| Logs da API / worker | `docker compose logs -f --tail 100 api` (ou `worker`, `web`, `caddy`) |
| Reiniciar um serviço | `docker compose restart worker` |
| Atualizar | `./update.sh` |

Na VM do banco (`~/aero-db`):

| O quê | Comando |
|---|---|
| Backup agora | `./backup.sh` |
| Backup + teste de restauração | `./backup.sh --verify` |
| Histórico dos backups | `tail backups/backup.log` |

**Restaurar um backup** (perda do banco), segundo o procedimento oficial do TimescaleDB:
1. Banco novo e vazio: `docker compose up -d`.
2. `docker compose exec db psql -U aero -d aero -c "SELECT timescaledb_pre_restore();"`
3. `docker compose exec -T db pg_restore -U aero -d aero --no-owner < backups/ARQUIVO.dump`
4. `docker compose exec db psql -U aero -d aero -c "SELECT timescaledb_post_restore();"`

Os backups do bucket podem ser baixados pelo console da Oracle (Buckets → `aero-backups`).
