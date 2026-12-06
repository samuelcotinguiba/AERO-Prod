#!/usr/bin/env bash
# Atualiza o Aero na VM do app: baixa o código, reconstrói a imagem, migra o banco e reinicia.
#   cd ~/aero/deploy/app && ./update.sh
# Se a migração falhar, nada é reiniciado: a versão anterior continua no ar.
set -euo pipefail
cd "$(dirname "$0")"
[[ -f .env ]] || { echo "Falta deploy/app/.env (gere no Mac com: npm run deploy:env)"; exit 1; }

echo "▸ Código…"
git -C ../.. pull --ff-only

echo "▸ Imagem (alguns minutos na primeira vez)…"
docker build -f ../Dockerfile -t aero:latest ../..

echo "▸ Migrações do banco…"
docker compose run --rm migrate

echo "▸ Subindo…"
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
docker compose ps --format "table {{.Service}}\t{{.Status}}"
echo "Pronto: https://$(grep -E '^AERO_HOST=' .env | cut -d= -f2-)"
