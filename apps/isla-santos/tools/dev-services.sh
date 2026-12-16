#!/usr/bin/env bash
# Local backend services for the Isla Santos game server: PostgreSQL 16 and Redis 7.
#
#   bash tools/dev-services.sh up       # start both, create .env, role and databases (idempotent)
#   bash tools/dev-services.sh status   # report what is running and reachable
#   bash tools/dev-services.sh down     # stop both
#
# On first run .env is created from .env.example with a DB_PASSWORD and a random TOKEN_SECRET
# (nothing secret is committed). The role DB_USER and the databases DB_NAME and DB_NAME_TEST
# are created if missing; the role's password is re-synced with .env on every `up`.
#
# The PostgreSQL cluster and its role are shared by every checkout on the machine (git
# worktrees included), so the generated DB_PASSWORD is shared too: it is kept in
# $ISLA_DEV_STATE/db-password (default ~/.local/state/isla-santos, mode 600) and copied into
# each checkout's .env. Without this, every checkout generated its own password and each `up`
# re-synced the shared role to it, locking the other checkouts out of the database.
#
# PostgreSQL: on Debian/Ubuntu the packaged cluster is driven with pg_ctlcluster
# (PG_CLUSTER, default "16 main"). Elsewhere (macOS, other distros) a private cluster is
# initialised under .cache/services/pg with initdb/pg_ctl from PG_BIN.
# Redis: started with explicit arguments (no system config), data under .cache/services/redis,
# no persistence: Redis only holds ephemeral state (presence, sessions, invites, rate limits).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env"
EXAMPLE_FILE="$ROOT/.env.example"
STATE_DIR="$ROOT/.cache/services"
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
PG_CLUSTER="${PG_CLUSTER:-16 main}"

log() { printf '[services] %s\n' "$*"; }
die() { printf '[services] error: %s\n' "$*" >&2; exit 1; }

random_hex() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"
  else head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; fi
}

# Read KEY from .env (last assignment wins), without sourcing the file.
env_get() {
  local key="$1" line
  line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)"
  printf '%s' "${line#*=}"
}

env_set() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  if grep -qE "^${key}=" "$ENV_FILE"; then
    awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k {print k "=" v; next} {print}' "$ENV_FILE" >"$tmp"
  else
    cp "$ENV_FILE" "$tmp"
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  cat "$tmp" >"$ENV_FILE"
  rm -f "$tmp"
}

# One dev DB password per machine (see the header). An explicit DB_PASSWORD in the caller's
# environment still wins for this run and is not recorded.
ensure_shared_db_password() {
  local dir="${ISLA_DEV_STATE:-${XDG_STATE_HOME:-$HOME/.local/state}/isla-santos}"
  local file="$dir/db-password" shared current
  [[ -n "${DB_PASSWORD:-}" ]] && return 0
  current="$(env_get DB_PASSWORD)"
  if [[ ! -s "$file" ]]; then
    mkdir -p "$dir"
    chmod 700 "$dir"
    # adopt this checkout's password if it has one (it is what the role was last set to)
    ( umask 077; printf '%s\n' "${current:-$(random_hex 24)}" >"$file" )
    log "recorded the machine's shared dev DB password in $file"
  fi
  shared="$(head -n 1 "$file")"
  if [[ "$current" != "$shared" ]]; then
    env_set DB_PASSWORD "$shared"
    if [[ -z "$current" ]]; then log "DB_PASSWORD in .env set to the machine's shared dev password"
    else log "DB_PASSWORD in .env replaced by the machine's shared dev password ($file)"; fi
  fi
}

ensure_env() {
  if [[ ! -f "$ENV_FILE" ]]; then
    [[ -f "$EXAMPLE_FILE" ]] || die "missing $EXAMPLE_FILE"
    cp "$EXAMPLE_FILE" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    log "created .env from .env.example"
  fi
  ensure_shared_db_password
  if [[ -z "$(env_get TOKEN_SECRET)" ]]; then env_set TOKEN_SECRET "$(random_hex 32)"; log "generated TOKEN_SECRET in .env"; fi

  DB_HOST="${DB_HOST:-$(env_get DB_HOST)}"
  DB_PORT="${DB_PORT:-$(env_get DB_PORT)}"
  DB_NAME="${DB_NAME:-$(env_get DB_NAME)}"
  DB_NAME_TEST="${DB_NAME_TEST:-$(env_get DB_NAME_TEST)}"
  DB_USER="${DB_USER:-$(env_get DB_USER)}"
  DB_PASSWORD="${DB_PASSWORD:-$(env_get DB_PASSWORD)}"
  REDIS_URL="${REDIS_URL:-$(env_get REDIS_URL)}"
  : "${DB_HOST:=127.0.0.1}" "${DB_PORT:=5432}" "${DB_NAME:=isla_santos}" "${DB_NAME_TEST:=isla_santos_test}"
  : "${DB_USER:=isla_santos}" "${REDIS_URL:=redis://127.0.0.1:6379/0}"
  for v in DB_NAME DB_NAME_TEST DB_USER; do
    [[ "${!v}" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "$v must be a lowercase SQL identifier (got '${!v}')"
  done
  [[ "$DB_PASSWORD" =~ ^[A-Za-z0-9_.~-]+$ ]] || die "DB_PASSWORD must be URL-safe (letters, digits, _ . ~ -)"
  local hostport="${REDIS_URL#redis://}"
  hostport="${hostport%%/*}"
  hostport="${hostport##*@}"
  REDIS_HOST="${hostport%%:*}"
  REDIS_PORT="${hostport##*:}"
  [[ "$REDIS_PORT" =~ ^[0-9]+$ ]] || REDIS_PORT=6379
}

# --- PostgreSQL ----------------------------------------------------------------------------

use_packaged_cluster() { command -v pg_ctlcluster >/dev/null 2>&1 && pg_lsclusters 2>/dev/null | awk 'NR>1{print $1" "$2}' | grep -qx "$PG_CLUSTER"; }

as_postgres() {
  # Run a command as the database superuser (peer authentication on the local socket).
  if use_packaged_cluster; then
    if [[ "$(id -u)" == 0 ]]; then runuser -u postgres -- "$@"
    elif [[ "$(id -un)" == postgres ]]; then "$@"
    else sudo -u postgres -- "$@"; fi
  else
    "$@"
  fi
}

pg_ready() { pg_isready -h "$DB_HOST" -p "$DB_PORT" -q 2>/dev/null; }

pg_up() {
  if pg_ready; then log "postgres already accepting connections on $DB_HOST:$DB_PORT"
  elif use_packaged_cluster; then
    log "starting packaged cluster $PG_CLUSTER"
    # shellcheck disable=SC2086
    pg_ctlcluster $PG_CLUSTER start
  else
    local data="$STATE_DIR/pg"
    if [[ ! -f "$data/PG_VERSION" ]]; then
      mkdir -p "$data"
      log "initialising private cluster in $data"
      "$PG_BIN/initdb" -D "$data" --auth-local=trust --auth-host=scram-sha-256 -U "$(id -un)" >/dev/null
    fi
    "$PG_BIN/pg_ctl" -D "$data" -l "$STATE_DIR/pg.log" -o "-p $DB_PORT -k $STATE_DIR" -w start >/dev/null
  fi
  for _ in $(seq 1 50); do pg_ready && break; sleep 0.2; done
  pg_ready || die "postgres did not become ready on $DB_HOST:$DB_PORT"
  pg_bootstrap
}

pg_bootstrap() {
  # Idempotent: create the role (or re-sync its password) and both databases.
  local psql_args=(-v ON_ERROR_STOP=1 -q -X -d postgres)
  if ! use_packaged_cluster; then psql_args+=(-h "$STATE_DIR" -p "$DB_PORT"); fi
  as_postgres psql "${psql_args[@]}" <<SQL
\set role_name '$DB_USER'
\set role_pw '$DB_PASSWORD'
\set db_name '$DB_NAME'
\set db_test '$DB_NAME_TEST'
SELECT format('CREATE ROLE %I LOGIN', :'role_name') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role_name') \gexec
SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'role_name', :'role_pw') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'role_name') WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'db_test', :'role_name') WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_test') \gexec
SQL
  log "role $DB_USER and databases $DB_NAME, $DB_NAME_TEST ready"
}

pg_down() {
  if use_packaged_cluster; then
    # shellcheck disable=SC2086
    if pg_ready; then pg_ctlcluster $PG_CLUSTER stop && log "postgres stopped"; else log "postgres not running"; fi
  elif [[ -f "$STATE_DIR/pg/postmaster.pid" ]]; then
    "$PG_BIN/pg_ctl" -D "$STATE_DIR/pg" -m fast -w stop >/dev/null && log "postgres stopped"
  else log "postgres not running"; fi
}

# --- Redis ---------------------------------------------------------------------------------

redis_ready() { redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" ping 2>/dev/null | grep -q PONG; }

redis_up() {
  if redis_ready; then log "redis already answering on $REDIS_HOST:$REDIS_PORT"; return; fi
  command -v redis-server >/dev/null 2>&1 || die "redis-server not found"
  mkdir -p "$STATE_DIR/redis"
  redis-server --daemonize yes --bind "$REDIS_HOST" --port "$REDIS_PORT" \
    --dir "$STATE_DIR/redis" --pidfile "$STATE_DIR/redis/redis.pid" --logfile "$STATE_DIR/redis/redis.log" \
    --save '' --appendonly no >/dev/null
  for _ in $(seq 1 50); do redis_ready && break; sleep 0.1; done
  redis_ready || die "redis did not start (see $STATE_DIR/redis/redis.log)"
  log "redis started on $REDIS_HOST:$REDIS_PORT"
}

redis_down() {
  if redis_ready; then redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" shutdown nosave >/dev/null 2>&1 || true; log "redis stopped"
  else log "redis not running"; fi
}

status() {
  local ok=0
  if pg_ready; then
    log "postgres: up ($DB_HOST:$DB_PORT)"
    if PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -X -q -tAc 'select 1' >/dev/null 2>&1; then
      log "postgres: role $DB_USER can log in to $DB_NAME"
    else log "postgres: role $DB_USER cannot log in to $DB_NAME (run: up)"; ok=1; fi
  else log "postgres: down"; ok=1; fi
  if redis_ready; then log "redis: up ($REDIS_HOST:$REDIS_PORT, $(redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" info server | grep -m1 redis_version | tr -d '\r'))"
  else log "redis: down"; ok=1; fi
  return $ok
}

mkdir -p "$STATE_DIR"
cmd="${1:-status}"
ensure_env
case "$cmd" in
  up) pg_up; redis_up; status ;;
  down) redis_down; pg_down ;;
  status) status ;;
  *) die "usage: $0 up|down|status" ;;
esac
