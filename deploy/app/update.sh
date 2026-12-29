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
if ! docker compose up -d --remove-orphans --wait --wait-timeout 180; then
  docker compose ps -a --format "table {{.Service}}\t{{.Status}}"
  echo "ATENÇÃO: algum serviço não ficou saudável. Veja o motivo com: docker compose logs --tail 50 api web worker"
  exit 1
fi
docker image prune -f >/dev/null
# Sem isto, cada atualização deixa centenas de MB de restos de montagem, até encher o disco da VM.
docker builder prune -f --filter until=168h >/dev/null
docker compose ps --format "table {{.Service}}\t{{.Status}}"
echo "Pronto: https://$(grep -E '^AERO_HOST=' .env | cut -d= -f2-)"
