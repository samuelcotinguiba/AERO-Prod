#!/usr/bin/env bash
# Backup do banco do Aero para um bucket PRIVADO do Object Storage da Oracle.
#   ./backup.sh            # pg_dump → backups/ (guarda os 3 últimos) → envia para o bucket
#   ./backup.sh --verify   # e testa a restauração num Postgres temporário (agendado aos domingos)
# O envio usa uma URL pré-autenticada (BACKUP_PAR_URL no .env) que só permite GRAVAR no bucket:
# quem a vir não consegue ler nem apagar backups. Os antigos somem pela regra de ciclo de vida do bucket.
# Banco inteiro (inclui as tabelas internas do TimescaleDB). Restaurar segue o procedimento oficial
# do Timescale (timescaledb_pre_restore / post_restore): ver docs/deploy-oracle.md e o --verify abaixo.
set -euo pipefail
cd "$(dirname "$0")"

# Procedimento oficial do Timescale para restaurar um pg_dump num banco com a extensão já criada.
restore_into() {
  local container="$1" dump="$2"
  docker exec "$container" psql -U aero -d aero -qc "SELECT timescaledb_pre_restore();" >/dev/null
  docker exec -i "$container" pg_restore -U aero -d aero --no-owner < "$dump" 2>&1 | grep -v "already exists" | tail -5 || true
  docker exec "$container" psql -U aero -d aero -qc "SELECT timescaledb_post_restore();" >/dev/null
}
set -a; source "${AERO_ENV_FILE:-.env}"; set +a
export COMPOSE_ENV_FILES="${AERO_ENV_FILE:-.env}"
stamp="$(date -u +%Y-%m-%d-%H%M)"
file="backups/aero-$stamp.dump"
mkdir -p backups && chmod 700 backups
rm -f backups/*.parcial

# Contagem usada pelo --verify, feita antes e depois da cópia: o Aero continua gravando enquanto ela roda.
counts='select (select count(*) from public."user") || '"'"' usuários, '"'"' || (select count(*) from cards) || '"'"' cartões, '"'"' || (select count(*) from resources) || '"'"' recursos'"'"
live() { docker compose exec -T db psql -U aero -d aero -tAc "$counts" </dev/null; }
before=""; [[ "${1:-}" != "--verify" ]] || before="$(live)"

# (O aviso de "circular foreign-key" vem das tabelas internas do TimescaleDB e é esperado.)
docker compose exec -T db pg_dump -U aero -d aero --format=custom > "$file.parcial" \
  2> >(grep -vE "circular foreign-key|continuous_agg|might not be able to restore|full dump instead" >&2)
# Só vira backup quando o pg_dump termina: um arquivo pela metade nunca conta como um dos 3 guardados.
mv "$file.parcial" "$file"
chmod 600 "$file"
after=""; [[ "${1:-}" != "--verify" ]] || after="$(live)"
size="$(du -h "$file" | cut -f1)"
echo "$(date -u +%FT%TZ) backup ok: $file ($size)"

if [[ -n "${BACKUP_PAR_URL:-}" ]]; then
  # A URL termina em /o/: o nome do arquivo vai no fim. A URL nunca é impressa.
  if curl -fsS --max-time 600 -T "$file" "${BACKUP_PAR_URL%/}/$(basename "$file")" -o /dev/null; then
    echo "$(date -u +%FT%TZ) enviado para o Object Storage"
  else
    echo "$(date -u +%FT%TZ) ERRO ao enviar para o Object Storage (o arquivo local ficou)"; exit 1
  fi
else
  echo "$(date -u +%FT%TZ) aviso: BACKUP_PAR_URL vazio, o backup ficou só nesta VM"
fi
ls -1t backups/aero-*.dump | tail -n +4 | xargs -r rm -f

if [[ "${1:-}" == "--verify" ]]; then
  echo "$(date -u +%FT%TZ) testando a restauração…"
  name="aero-restore-test-$$"
  docker run -d --rm --name "$name" -e POSTGRES_PASSWORD=teste -e POSTGRES_USER=aero -e POSTGRES_DB=aero timescale/timescaledb:latest-pg17 >/dev/null
  # -v: sem ele, sobra na VM um volume com uma cópia do banco a cada teste.
  trap 'docker rm -fv "$name" >/dev/null 2>&1 || true' EXIT
  for _ in $(seq 1 30); do docker exec "$name" pg_isready -U aero -d aero >/dev/null 2>&1 && break; sleep 2; done
  restore_into "$name" "$file"
  got="$(docker exec "$name" psql -U aero -d aero -tAc "$counts")"
  if [[ "$got" == "$before" || "$got" == "$after" ]]; then
    echo "$(date -u +%FT%TZ) restauração ok: $got (igual ao banco)"
  else
    echo "$(date -u +%FT%TZ) ERRO na restauração: backup tem $got, banco tinha $before"; exit 1
  fi
fi
