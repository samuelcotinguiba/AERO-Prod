#!/usr/bin/env bash
# Copia TODOS os dados do banco atual (DATABASE_URL do .env, o Supabase) para o banco novo na Oracle.
# Roda no Mac. Antes:
#   1. o banco novo já recebeu as migrações (na VM do app: docker compose run --rm migrate);
#   2. um túnel SSH aberto noutro terminal:  ssh -N -L 15432:IP_PRIVADO_DO_BANCO:5432 ubuntu@IP_DO_APP
# Uso:  bash deploy/import-supabase.sh            (destino: localhost:15432, senha de deploy/db/.env)
#       TARGET_URL=postgres://… bash deploy/import-supabase.sh   (outro destino, ex.: teste local)
# Nenhuma senha é impressa. O destino precisa estar vazio (sem usuários): nada é sobrescrito.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE=postgres:17-alpine

if [[ -z "${SOURCE_URL:-}" ]]; then
  SOURCE_URL="$(grep -E '^DATABASE_URL=' "$ROOT/.env" | head -1 | cut -d= -f2-)"
fi
[[ -n "$SOURCE_URL" ]] || { echo "DATABASE_URL (origem) não encontrada no .env"; exit 1; }
if [[ -z "${TARGET_URL:-}" ]]; then
  pw="$(grep -E '^POSTGRES_PASSWORD=' "$ROOT/deploy/db/.env" | head -1 | cut -d= -f2-)"
  [[ -n "$pw" ]] || { echo "POSTGRES_PASSWORD não encontrada em deploy/db/.env (rode npm run deploy:env)"; exit 1; }
  TARGET_URL="postgres://aero:${pw}@host.docker.internal:15432/aero?sslmode=require"
fi
# Dentro do contêiner, "localhost" é o próprio contêiner.
fix() { local u="${1//localhost/host.docker.internal}"; u="${u//127.0.0.1/host.docker.internal}"; if [[ "$u" != *host.docker.internal* && "$u" != *sslmode=* ]]; then [[ "$u" == *\?* ]] && u="$u&sslmode=require" || u="$u?sslmode=require"; fi; echo "$u"; }
SRC="$(fix "$SOURCE_URL")"
DST="$(fix "$TARGET_URL")"
psql_() { docker run --rm -i -e URL="$1" "$IMAGE" sh -c 'psql "$URL" -v ON_ERROR_STOP=1 -tA -q' ; }

echo "▸ Conferindo o destino…"
users="$(echo 'select count(*) from public."user";' | psql_ "$DST")" || { echo "Não consegui entrar no banco novo (túnel aberto? migrações aplicadas?)"; exit 1; }
[[ "$users" == "0" ]] || { echo "O banco novo já tem $users usuário(s): nada foi feito. A cópia só roda num banco vazio."; exit 1; }

# Origem e destino precisam ter a mesma estrutura: numa origem atrasada, a cópia apagaria o que as migrações novas gravaram.
mig="select count(*) from drizzle.__drizzle_migrations;"
ma="$(echo "$mig" | psql_ "$SRC")" || { echo "Não consegui ler as migrações da origem."; exit 1; }
mb="$(echo "$mig" | psql_ "$DST")"
[[ "$ma" == "$mb" ]] || { echo "Origem com $ma migrações, destino com $mb: nada foi feito. Atualize a origem (npm run db:migrate no Mac) e, no destino, rode a migração da mesma versão do código."; exit 1; }

dir="$(mktemp -d)"; chmod 700 "$dir"; trap 'rm -rf "$dir"' EXIT
echo "▸ Lendo os dados da origem (só dados; a estrutura vem das migrações)…"
docker run --rm -e URL="$SRC" -v "$dir:/out" "$IMAGE" sh -c \
  'pg_dump "$URL" --data-only --format=custom --no-owner --no-privileges --schema=public --file=/out/dados.dump'

echo "▸ Esvaziando o destino (só o que as migrações semearam) e gravando…"
echo "DO \$\$ DECLARE t text; BEGIN
  SELECT string_agg(format('public.%I', tablename), ', ') INTO t FROM pg_tables WHERE schemaname = 'public';
  IF t IS NOT NULL THEN EXECUTE 'TRUNCATE ' || t || ' CASCADE'; END IF;
END \$\$;" | psql_ "$DST" >/dev/null
docker run --rm -e URL="$DST" -v "$dir:/out" "$IMAGE" sh -c \
  'pg_restore --dbname="$URL" --data-only --disable-triggers --no-owner --exit-on-error /out/dados.dump'

echo "▸ Conferindo tabela por tabela…"
count_sql="select string_agg(format('%s=%s', table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text), ' ' order by table_name) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE';"
a="$(echo "$count_sql" | psql_ "$SRC")"
b="$(echo "$count_sql" | psql_ "$DST")"
diff <(tr ' ' '\n' <<<"$a") <(tr ' ' '\n' <<<"$b") >/dev/null && ok=1 || ok=0
printf '%-28s %10s %10s\n' tabela origem destino
join -t= -a1 -a2 -e '-' -o 0,1.2,2.2 <(tr ' ' '\n' <<<"$a" | sort) <(tr ' ' '\n' <<<"$b" | sort) | awk -F= '{ printf "%-28s %10s %10s%s\n", $1, $2, $3, ($2==$3 ? "" : "  ← diferente") }'
[[ "$ok" == 1 ]] && echo "Pronto: todas as tabelas batem." || { echo "Atenção: há tabelas diferentes (acima)."; exit 1; }
