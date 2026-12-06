#!/usr/bin/env bash
# Prepara a VM do banco (Ubuntu 24.04, Oracle Ampere A1). Rode uma vez, nesta pasta (~/aero-db):
#   bash setup.sh
# Instala Docker, cria o certificado TLS do Postgres, libera a 5432 só para a rede interna,
# agenda o backup diário (03:30) e sobe o banco.
set -euo pipefail
cd "$(dirname "$0")"
[[ -f .env ]] || { echo "Falta .env nesta pasta (gere no Mac com: npm run deploy:env e copie com scp)"; exit 1; }
chmod 600 .env

echo "▸ Pacotes (Docker, Compose)…"
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io docker-compose-v2 openssl curl netfilter-persistent iptables-persistent >/dev/null
sudo usermod -aG docker "$USER"

echo "▸ Firewall da VM: 5432 só da rede interna (10.0.0.0/16)…"
sudo iptables -C INPUT -p tcp -s 10.0.0.0/16 --dport 5432 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT -p tcp -s 10.0.0.0/16 --dport 5432 -j ACCEPT
sudo netfilter-persistent save >/dev/null
sudo systemctl enable --now docker >/dev/null

if [[ ! -f certs/server.key ]]; then
  echo "▸ Certificado TLS do Postgres (10 anos, autoassinado: o tráfego fica cifrado dentro da rede da Oracle)…"
  mkdir -p certs
  openssl req -new -x509 -days 3650 -nodes -subj "/CN=aero-db" -keyout certs/server.key -out certs/server.crt 2>/dev/null
  # O Postgres da imagem roda como o usuário 70 e exige a chave só dele.
  sudo chown 70:70 certs/server.key certs/server.crt
  sudo chmod 600 certs/server.key
fi

# O IP privado desta VM, para o banco não escutar na interface pública.
ip_priv="$(hostname -I | tr ' ' '\n' | grep -E '^10\.' | head -1)"
[[ -n "$ip_priv" ]] || { echo "Não achei o IP privado 10.x desta VM"; exit 1; }
grep -q '^DB_BIND_IP=' .env && sed -i "s/^DB_BIND_IP=.*/DB_BIND_IP=$ip_priv/" .env || echo "DB_BIND_IP=$ip_priv" >> .env

echo "▸ Backup diário às 03:30 (horário da VM)…"
mkdir -p backups && chmod 700 backups
echo "30 3 * * * $USER cd $(pwd) && ./backup.sh >> backups/backup.log 2>&1" | sudo tee /etc/cron.d/aero-backup >/dev/null
echo "15 4 * * 0 $USER cd $(pwd) && ./backup.sh --verify >> backups/backup.log 2>&1" | sudo tee -a /etc/cron.d/aero-backup >/dev/null

echo "▸ Subindo o banco…"
sudo docker compose up -d
echo
echo "Pronto: banco escutando em $ip_priv:5432 (só a rede interna). Use este IP no DATABASE_URL do app."
