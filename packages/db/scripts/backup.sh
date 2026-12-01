#!/usr/bin/env bash
# Backup do banco do Aero SEM as métricas brutas (elas vivem só 7 dias; os resumos por hora vão junto).
#
#   npm run db:backup            # gera backups/aero-AAAA-MM-DD-HHMM.dump
#   npm run db:backup -- --verify   # e testa a restauração num Postgres temporário
#
# Usa o pg_dump da imagem postgres:17 (precisa ser >= versão do servidor; o Supabase usa 17).
# Lê DATABASE_URL do ambiente ou do .env, sem imprimir o valor.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
if [[ -z "${DATABASE_URL:-}" && -f "$ROOT/.env" ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' "$ROOT/.env" | head -1 | cut -d= -f2-)"
fi
[[ -n "${DATABASE_URL:-}" ]] || { echo "DATABASE_URL não definida"; exit 1; }

# Inside the container, "localhost" is the container itself.
URL="${DATABASE_URL//localhost/host.docker.internal}"
URL="${URL//127.0.0.1/host.docker.internal}"
# Same rule as the app: TLS is mandatory outside this machine.
if [[ "$URL" != *host.docker.internal* && "$URL" != *sslmode=* ]]; then
  [[ "$URL" == *\?* ]] && URL="$URL&sslmode=require" || URL="$URL?sslmode=require"
fi
IMAGE=postgres:17-alpine
OUT_DIR="$ROOT/backups"
FILE="aero-$(date +%Y-%m-%d-%H%M).dump"
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"

# Only Aero's schemas: on Supabase the database also holds auth/storage/realtime schemas we don't own.
docker run --rm -e URL="$URL" -v "$OUT_DIR:/out" "$IMAGE" sh -c \
  'pg_dump "$URL" --format=custom --no-owner --no-privileges --schema=public --schema=drizzle \
     --exclude-table-data=public.metrics --file=/out/'"$FILE"
chmod 600 "$OUT_DIR/$FILE"
echo "backup ok → backups/$FILE ($(du -h "$OUT_DIR/$FILE" | cut -f1))"

# Keep the 14 most recent.
ls -1t "$OUT_DIR"/aero-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f

if [[ "${1:-}" == "--verify" ]]; then
  NAME="aero-restore-test-$$"
  docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=t -e POSTGRES_USER=aero -e POSTGRES_DB=aero \
    -v "$OUT_DIR:/out:ro" "$IMAGE" >/dev/null
  trap 'docker stop "$NAME" >/dev/null 2>&1 || true' EXIT
  for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -U aero -d aero >/dev/null 2>&1 && break; sleep 1; done
  sleep 2
  # The dump recreates "public" itself; drop the empty one of this throwaway server first.
  docker exec "$NAME" psql -U aero -d aero -qc "drop schema public cascade" >/dev/null
  docker exec "$NAME" pg_restore -U aero -d aero --no-owner --no-privileges --exit-on-error "/out/$FILE"
  docker exec "$NAME" psql -U aero -d aero -tA -c "
    select 'tabelas: ' || count(*) from information_schema.tables where table_schema = 'public';
    select 'sites: ' || count(*) from sites;
    select 'integrações: ' || count(*) from integrations;
    select 'resumos por hora: ' || count(*) from metrics_hourly;
    select 'migrações: ' || count(*) from drizzle.__drizzle_migrations;"
  echo "restauração ok"
fi
