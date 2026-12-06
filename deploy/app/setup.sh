#!/usr/bin/env bash
# Prepara a VM do app (Ubuntu 24.04, Oracle Ampere A1). Rode uma vez, como o usuário ubuntu:
#   bash setup.sh
# Instala Docker e git, cria 2 GB de swap (o build do Next usa memória), libera 80/443 no firewall
# da imagem da Oracle e cria a chave de leitura (deploy key) para baixar o repositório privado.
set -euo pipefail

echo "▸ Pacotes (Docker, Compose, git)…"
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io docker-compose-v2 git netfilter-persistent iptables-persistent >/dev/null
sudo usermod -aG docker "$USER"

echo "▸ Firewall da VM: a imagem da Oracle só libera o SSH. Liberando 80 e 443…"
for port in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || sudo iptables -I INPUT -p tcp --dport "$port" -j ACCEPT
done
sudo iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT -p udp --dport 443 -j ACCEPT
sudo netfilter-persistent save >/dev/null
sudo systemctl enable --now docker >/dev/null

if [[ ! -f /swapfile ]]; then
  echo "▸ Swap de 2 GB…"
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  echo "/swapfile none swap sw 0 0" | sudo tee -a /etc/fstab >/dev/null
fi

if [[ ! -f ~/.ssh/aero_deploy ]]; then
  echo "▸ Chave de leitura do GitHub (deploy key)…"
  ssh-keygen -t ed25519 -f ~/.ssh/aero_deploy -N "" -C "aero-vm-oracle" >/dev/null
  cat >> ~/.ssh/config <<'CFG'
Host github.com
  IdentityFile ~/.ssh/aero_deploy
  IdentitiesOnly yes
CFG
  chmod 600 ~/.ssh/config
fi

echo
echo "Pronto. Próximo passo: adicione esta chave PÚBLICA como Deploy key (só leitura) no repositório do GitHub:"
echo
cat ~/.ssh/aero_deploy.pub
echo
echo "Depois saia e entre de novo no SSH (para o grupo docker valer) e siga docs/deploy-oracle.md."
