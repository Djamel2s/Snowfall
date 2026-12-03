#!/usr/bin/env bash
# Banc de charge (preuve de capacité), entièrement JETABLE :
#   base PostgreSQL neuve (migrée, rôles à moindre privilège), faux modèle
#   (scripts/load/fake-llm.mjs), VRAIE API (sans le .env du poste), N membres (agent + clé d'API),
#   puis k6 (scripts/load/scenario.js) : 5 → 40 questions/s par l'API publique.
# Écrit le résumé k6 et les seuils (code de sortie 1 si un seuil est dépassé).
#
#   scripts/load-test.sh            (LLM_DELAY_MS=200, LOAD_CLIENTS=150, LOAD_PEAK=40 /s, DATABASE_POOL_MAX=10 par défaut)
set -euo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DOCKER="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"
ID="load$$"
PG_PORT="${LOAD_PG_PORT:-55497}"
API_PORT="${LOAD_API_PORT:-3101}"
LLM_PORT="${LOAD_LLM_PORT:-4010}"
WORK="$(mktemp -d)"
WORK_DOCKER="$(cd "$WORK" && (pwd -W 2>/dev/null || pwd))"
PG="postgres:17-alpine@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24"
K6="grafana/k6:2.3.0@sha256:2dd4756ec6e14e62778916e1eb850108e4b499304c02df56760fa0bdb0fba0b8"
secret() { head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 24; }
SUPER="$(secret)"; MIGRATOR="$(secret)"; APP="$(secret)"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] || continue
    # Git Bash (Windows) : tuer l'arbre du processus natif, sinon node survit au kill.
    if [ -r "/proc/$pid/winpid" ] && command -v taskkill >/dev/null 2>&1; then
      taskkill //F //T //PID "$(cat "/proc/$pid/winpid")" >/dev/null 2>&1 || true
    fi
    kill "$pid" 2>/dev/null || true
  done
  docker rm -f "$ID-db" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

for port in "$API_PORT" "$LLM_PORT"; do
  if curl -s -o /dev/null "http://127.0.0.1:$port/"; then log "load_failed reason=port_busy port=$port"; exit 1; fi
done

log "Base jetable"
docker run -d --name "$ID-db" -e POSTGRES_DB=snowfall -e POSTGRES_USER=snowfall -e POSTGRES_PASSWORD="$SUPER" -p "127.0.0.1:$PG_PORT:5432" "$PG" >/dev/null
for _ in $(seq 1 60); do docker exec "$ID-db" pg_isready -U snowfall -d snowfall >/dev/null 2>&1 && break; sleep 1; done
sleep 2

# Environnement du banc : jamais le .env du poste (aucune vraie clé de fournisseur).
cat > "$WORK/bench.env" <<EOF
NODE_ENV=development
HOST=0.0.0.0
PORT=$API_PORT
DATABASE_ADMIN_URL=postgresql://snowfall:$SUPER@127.0.0.1:$PG_PORT/snowfall
DATABASE_MIGRATION_URL=postgresql://snowfall_migrator:$MIGRATOR@127.0.0.1:$PG_PORT/snowfall
DATABASE_URL=postgresql://snowfall_app:$APP@127.0.0.1:$PG_PORT/snowfall
KEYCLOAK_DB_PASSWORD=$(secret)
OIDC_ISSUER=http://127.0.0.1:9/realms/banc
OIDC_CLIENT_ID=snowfall-bff
OIDC_CLIENT_SECRET=$(secret)$(secret)
SNOWFALL_MASTER_KEY=$(head -c 32 /dev/urandom | base64)
LOCAL_LLM_BASE_URL=http://127.0.0.1:$LLM_PORT/v1
LLM_DEFAULT_MODEL=local:fake
ANTIVIRUS=off
METRICS_PORT=0
RATE_LIMIT_MAX=1000000
DATABASE_POOL_MAX=${DATABASE_POOL_MAX:-10}
EOF
set -a; . "$WORK/bench.env"; set +a
export SNOWFALL_ENV_FILE="$WORK/bench.env"

log "Migrations"
(cd "$ROOT" && npm run db:setup >/dev/null 2>&1 && npm run db:migrate >/dev/null 2>&1)

log "Faux modèle (délai ${LLM_DELAY_MS:-200} ms) et API"
(cd "$ROOT" && LLM_PORT="$LLM_PORT" exec node scripts/load/fake-llm.mjs > "$WORK/llm.log" 2>&1) &
PIDS+=("$!")
for _ in $(seq 1 20); do curl -s "http://127.0.0.1:$LLM_PORT/v1/models" >/dev/null 2>&1 && break; sleep 0.5; done
curl -s "http://127.0.0.1:$LLM_PORT/v1/models" >/dev/null || { cat "$WORK/llm.log"; log "load_failed reason=fake_llm_not_started"; exit 1; }
# LOAD_PROFILE_OUT=<fichier.cpuprofile> : profil CPU de l'API pendant la charge.
PROFILE_ARGS=()
if [ -n "${LOAD_PROFILE_OUT:-}" ]; then PROFILE_ARGS=(--import ../../scripts/load/profile.mjs); fi
(cd "$ROOT/apps/api" && exec node --import tsx "${PROFILE_ARGS[@]}" src/server.ts > "$WORK/api.log" 2>&1) &
PIDS+=("$!")
for _ in $(seq 1 90); do curl -s "http://127.0.0.1:$API_PORT/health" >/dev/null 2>&1 && break; sleep 1; done
curl -s "http://127.0.0.1:$API_PORT/health" >/dev/null || { tail -30 "$WORK/api.log"; log "load_failed reason=api_not_started"; exit 1; }

log "Amorçage : organisation, ${LOAD_CLIENTS:-150} membres (agent + clé d'API)"
(cd "$ROOT/apps/api" && npx tsx scripts/load-seed.ts "${LOAD_CLIENTS:-150}" "$WORK_DOCKER/load-seed.json")

log "Charge (k6)"
# Échantillons toutes les 10 s : connexions de l'API (actives / en attente de verrou) et CPU de l'API.
API_WINPID="$(cat "/proc/${PIDS[1]}/winpid" 2>/dev/null || true)"
(
  while sleep 10; do
    db="$(docker exec "$ID-db" psql -U snowfall -d snowfall -At -c "SELECT count(*) || ' connexions (' || count(*) FILTER (WHERE state = 'active') || ' actives, ' || count(*) FILTER (WHERE state LIKE 'idle in transaction%') || ' en transaction oisive), ' || count(*) FILTER (WHERE wait_event_type = 'Lock') || ' en attente de verrou' FROM pg_stat_activity WHERE application_name = 'snowfall-api'" 2>/dev/null)"
    cpu=""
    [ -n "$API_WINPID" ] && cpu="$(powershell -NoProfile -Command "(Get-Process -Id $API_WINPID).CPU" 2>/dev/null | tr -d '\r')"
    log "échantillon base: $db ; cpu_api_s: $cpu"
  done
) &
SAMPLER=$!
set +e
docker run --rm --add-host host.docker.internal:host-gateway \
  -e BASE_URL="http://host.docker.internal:$API_PORT" -e SEED=/seed/load-seed.json -e LOAD_PEAK="${LOAD_PEAK:-40}" \
  -v "$ROOT_DOCKER/scripts/load:/scripts:ro" -v "$WORK_DOCKER:/seed" \
  "$K6" run --quiet --summary-export /seed/summary.json /scripts/scenario.js 2>&1 | grep -v '^\s*$'
status=${PIPESTATUS[0]}
kill "$SAMPLER" 2>/dev/null || true
set -e
cp "$WORK/summary.json" "${LOAD_SUMMARY_OUT:-$ROOT/load-summary.json}" 2>/dev/null || true
if [ "$status" != "0" ]; then
  log "Faux modèle :"; tail -5 "$WORK/llm.log"
  log "Erreurs de l'API (messages) :"; grep -o '"msg":"[^"]*"' "$WORK/api.log" | sort | uniq -c | sort -rn | head -8
fi
log "load_done status=$status résumé=${LOAD_SUMMARY_OUT:-$ROOT/load-summary.json}"
exit "$status"
