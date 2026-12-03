#!/usr/bin/env bash
# Exercice de restauration À UN INSTANT PRÉCIS et de réplique (preuve d'exploitation),
# sur des conteneurs JETABLES (jamais la base du poste ni de la production) :
#   1. base principale avec archivage des journaux chiffrés (image infra/postgres) ;
#   2. sauvegarde physique par le VRAI service (infra/backup), chiffrée ;
#   3. écritures A (instant T), puis B ; les journaux sont archivés, chiffrés ;
#   4. réplique : copie initiale, réplication continue, lecture seule ;
#   5. restauration à l'instant T dans une base neuve : A présent, B absent.
# Mesure le temps de restauration (RTO). Tout est supprimé à la fin.
#
#   scripts/pitr-drill.sh   → lignes « wal_encrypted_ok », « replica_ok », « pitr_ok rto_s=… »
set -euo pipefail
export MSYS_NO_PATHCONV=1

# Chemin vu par Docker (Git Bash sous Windows : C:/…).
ROOT="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
ID="pitr-drill$$"
WORK="$(mktemp -d)"
WORK_DOCKER="$(cd "$WORK" && (pwd -W 2>/dev/null || pwd))"
secret() { head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 24; }
SUPER="$(secret)"; BACKUP="$(secret)"; REPLICA="$(secret)"
PG="snowfall-postgres:$ID"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
cleanup() {
  docker rm -f "$ID-primary" "$ID-replica" "$ID-restored" >/dev/null 2>&1 || true
  docker volume rm "$ID-data" "$ID-wal" "$ID-replica" "$ID-restore" >/dev/null 2>&1 || true
  docker network rm "$ID" >/dev/null 2>&1 || true
  docker image rm "snowfall-postgres:$ID-drill" "snowfall-postgres:$ID" "snowfall-backup:$ID" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

sql() { docker exec -e PGPASSWORD="$SUPER" "$1" psql -U postgres -d snowfall -At -v ON_ERROR_STOP=1 -c "$2"; }
wait_sql() { # $1 = conteneur ; attend une base qui répond (l'image redémarre après l'initialisation)
  for _ in $(seq 1 90); do
    if sql "$1" "SELECT 1" >/dev/null 2>&1; then sleep 2; sql "$1" "SELECT 1" >/dev/null 2>&1 && return 0; fi
    sleep 1
  done
  docker logs "$1" | tail -20; return 1
}

log "Images"
docker build -q -t "$PG" "$ROOT/infra/postgres" >/dev/null
docker build -q -t "snowfall-backup:$ID" "$ROOT/infra/backup" >/dev/null

# Clé de sauvegarde (privée : ici seulement, comme la clé de test du RUNBOOK).
mkdir -p "$WORK/secrets" "$WORK/backups"
docker run --rm --entrypoint age-keygen "$PG" > "$WORK/identity.txt" 2>/dev/null
docker run --rm -v "$WORK_DOCKER:/k" --entrypoint age-keygen "$PG" -y /k/identity.txt > "$WORK/secrets/backup_recipients"
printf '%s' "$BACKUP" > "$WORK/secrets/backup_db_password"
printf 'db:5432:replication:snowfall_replica:%s\n' "$REPLICA" > "$WORK/secrets/replica_pgpass"
# Accès de l'exercice : réseau Docker jetable, sans TLS (la configuration de production impose hostssl).
cat > "$WORK/pg_hba.conf" <<'EOF'
local   all          all                                  trust
host    replication  snowfall_backup,snowfall_replica all  scram-sha-256
host    all          all                              all  scram-sha-256
EOF
chmod 644 "$WORK"/secrets/* "$WORK/identity.txt" "$WORK/pg_hba.conf"
# Image de l'exercice : celle de production, avec ces règles d'accès (un fichier monté
# depuis Windows ne serait pas lisible par postgres).
mkdir -p "$WORK/image"
cp "$WORK/pg_hba.conf" "$WORK/image/pg_hba.conf"
printf 'FROM %s
COPY --chmod=0444 pg_hba.conf /etc/postgresql/pg_hba.conf
' "$PG" > "$WORK/image/Dockerfile"
docker build -q -t "$PG-drill" "$WORK_DOCKER/image" >/dev/null
PG="$PG-drill"

docker network create "$ID" >/dev/null
for volume in data wal replica restore; do docker volume create "$ID-$volume" >/dev/null; done
# Volume d'archive : propriétaire repris de l'image (postgres).
docker run --rm -v "$ID-wal:/wal-archive" --entrypoint true "$PG"

log "Base principale : archivage des journaux chiffrés"
docker run -d --name "$ID-primary" --network "$ID" --network-alias db \
  -e POSTGRES_PASSWORD="$SUPER" -e POSTGRES_DB=snowfall \
  -v "$ID-data:/var/lib/postgresql/data" -v "$ID-wal:/wal-archive" \
  -v "$WORK_DOCKER/secrets:/run/secrets:ro" \
  "$PG" postgres -c hba_file=/etc/postgresql/pg_hba.conf -c wal_level=replica -c archive_mode=on \
  -c "archive_command=archive-wal.sh %p %f" -c archive_timeout=60 -c max_wal_senders=5 >/dev/null
wait_sql "$ID-primary"
sql "$ID-primary" "CREATE ROLE snowfall_backup LOGIN REPLICATION BYPASSRLS PASSWORD '$BACKUP'" >/dev/null
sql "$ID-primary" "GRANT pg_read_all_data TO snowfall_backup" >/dev/null
sql "$ID-primary" "CREATE ROLE snowfall_replica LOGIN REPLICATION PASSWORD '$REPLICA'" >/dev/null
sql "$ID-primary" "SELECT pg_create_physical_replication_slot('snowfall_replica')" >/dev/null
sql "$ID-primary" "CREATE TABLE drill (label text PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp())" >/dev/null

log "Sauvegarde physique (service de sauvegarde réel)"
docker run --rm --network "$ID" \
  -e BACKUP_RUN_ONCE=true -e BACKUP_DATABASES=snowfall -e BACKUP_DB_HOST=db -e BACKUP_DB_SSLMODE=disable \
  -e BACKUP_DB_PASSWORD_FILE=/run/secrets/backup_db_password -e BACKUP_RECIPIENTS_FILE=/run/secrets/backup_recipients \
  -v "$WORK_DOCKER/secrets:/run/secrets:ro" -v "$WORK_DOCKER/backups:/backups" "snowfall-backup:$ID" | tail -1
BASE="$(ls "$WORK"/backups/*/base.tar.age)"
[ -s "$BASE" ] || { log "pitr_failed reason=no_base_backup"; exit 1; }

log "Écritures : A, instant T, puis B"
sql "$ID-primary" "INSERT INTO drill (label) VALUES ('A')" >/dev/null
sleep 1
TARGET="$(sql "$ID-primary" "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00'")"
sleep 1
sql "$ID-primary" "INSERT INTO drill (label) VALUES ('B')" >/dev/null
SEGMENT="$(sql "$ID-primary" "SELECT pg_walfile_name(pg_switch_wal())")"
for _ in $(seq 1 60); do
  [ "$(sql "$ID-primary" "SELECT coalesce(last_archived_wal >= '$SEGMENT', false) FROM pg_stat_archiver")" = "t" ] && break
  sleep 1
done
[ "$(sql "$ID-primary" "SELECT coalesce(last_archived_wal >= '$SEGMENT', false) FROM pg_stat_archiver")" = "t" ] || { log "pitr_failed reason=wal_not_archived"; exit 1; }
# Chaque journal de l'archive est chiffré (en-tête age), aucun en clair.
docker run --rm -v "$ID-wal:/w:ro" --entrypoint sh "$PG" -c '
  set -e; count=0
  for f in /w/*.age; do head -c 21 "$f" | grep -q "age-encryption.org/v1" || { echo "en clair : $f"; exit 1; }; count=$((count+1)); done
  [ -z "$(find /w -type f ! -name "*.age")" ] || { echo "fichier non chiffré dans l archive"; exit 1; }
  echo "$count"' > "$WORK/wal_count"
log "wal_encrypted_ok files=$(cat "$WORK/wal_count")"

log "Réplique : copie initiale, puis réplication continue"
docker run -d --name "$ID-replica" --network "$ID" \
  -e PRIMARY_HOST=db -e REPLICA_SSLMODE=disable -e REPLICA_SSLROOTCERT=/dev/null \
  -v "$ID-replica:/var/lib/postgresql/data" -v "$WORK_DOCKER/secrets:/run/secrets:ro" \
  \
  --entrypoint replica-entrypoint.sh "$PG" -c hba_file=/etc/postgresql/pg_hba.conf >/dev/null
wait_sql "$ID-replica"
[ "$(sql "$ID-replica" "SELECT pg_is_in_recovery()")" = "t" ] || { log "replica_failed reason=not_standby"; exit 1; }
sql "$ID-primary" "INSERT INTO drill (label) VALUES ('C')" >/dev/null
for _ in $(seq 1 30); do
  [ "$(sql "$ID-replica" "SELECT count(*) FROM drill WHERE label = 'C'")" = "1" ] && break
  sleep 1
done
[ "$(sql "$ID-replica" "SELECT count(*) FROM drill WHERE label = 'C'")" = "1" ] || { log "replica_failed reason=no_streaming"; exit 1; }
if sql "$ID-replica" "INSERT INTO drill (label) VALUES ('X')" >/dev/null 2>&1; then log "replica_failed reason=writable"; exit 1; fi
log "replica_ok rows=$(sql "$ID-replica" "SELECT count(*) FROM drill") read_only=true"

log "Restauration à l'instant T ($TARGET) dans une base neuve"
started="$(date +%s)"
cat > "$WORK/restore.sh" <<EOF
set -eu
cd /var/lib/postgresql/data
age --decrypt --identity /k/identity.txt "/k/backups/$(basename "$(dirname "$BASE")")/base.tar.age" | tar -x
cat >> postgresql.auto.conf <<'CONF'
restore_command = 'age --decrypt --identity /k/identity.txt --output %p /wal/%f.age'
recovery_target_time = '$TARGET'
recovery_target_action = 'promote'
CONF
touch recovery.signal
chown -R postgres:postgres . && chmod 0700 .
EOF
docker run --rm -v "$ID-restore:/var/lib/postgresql/data" -v "$WORK_DOCKER:/k:ro" --entrypoint sh "$PG" /k/restore.sh
docker run -d --name "$ID-restored" --network "$ID" \
  -v "$ID-restore:/var/lib/postgresql/data" -v "$ID-wal:/wal:ro" -v "$WORK_DOCKER:/k:ro" \
  \
  "$PG" postgres -c hba_file=/etc/postgresql/pg_hba.conf >/dev/null
for _ in $(seq 1 120); do
  [ "$(sql "$ID-restored" "SELECT NOT pg_is_in_recovery()" 2>/dev/null)" = "t" ] && break
  sleep 1
done
[ "$(sql "$ID-restored" "SELECT NOT pg_is_in_recovery()" 2>/dev/null)" = "t" ] || { docker logs "$ID-restored" | tail -20; log "pitr_failed reason=no_promotion"; exit 1; }
rows="$(sql "$ID-restored" "SELECT string_agg(label, ',' ORDER BY label) FROM drill")"
rto=$(( $(date +%s) - started ))
[ "$rows" = "A" ] || { log "pitr_failed reason=wrong_rows rows=$rows"; exit 1; }
log "pitr_ok rto_s=$rto rows=$rows target=$TARGET"
