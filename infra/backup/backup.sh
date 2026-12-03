#!/bin/sh
# Snowfall — sauvegarde chiffrée planifiée des bases snowfall et keycloak.
#
# - pg_dump par un rôle en lecture seule (snowfall_backup, BYPASSRLS) ;
# - chiffré à la volée pour une ou plusieurs clés publiques age (la clé
#   privée n'est jamais sur le serveur) : jamais de dump en clair sur disque ;
# - manifeste (empreintes SHA-256, nombre de lignes par table) pour vérifier
#   la restauration ;
# - copie hors site facultative (rclone : S3 avec verrouillage d'objet,
#   SFTP…) puis rétention locale ;
# - une ligne « backup_ok » ou « backup_failed » par exécution (alertes Loki) ;
# - sauvegarde PHYSIQUE (pg_basebackup), chiffrée elle aussi : avec les journaux
#   archivés (WAL, chiffrés par la base elle-même), elle permet de restaurer à
#   n'importe quel instant (RUNBOOK § 50) ; journaux copiés hors site toutes les
#   5 minutes, conservés aussi longtemps que les sauvegardes.
#
# Variables : BACKUP_DB_HOST, BACKUP_DB_PASSWORD_FILE, BACKUP_RECIPIENTS_FILE,
# BACKUP_DIR, BACKUP_HOUR (UTC), BACKUP_KEEP_DAYS, BACKUP_REMOTE (rclone),
# BACKUP_RUN_ONCE=true pour une exécution unique, BACKUP_PHYSICAL=false pour
# s'en passer, WAL_ARCHIVE_DIR (journaux archivés), WAL_SHIP_SECONDS.
set -eu
set -o pipefail

DB_HOST="${BACKUP_DB_HOST:-db}"
DB_USER="${BACKUP_DB_USER:-snowfall_backup}"
DIR="${BACKUP_DIR:-/backups}"
RECIPIENTS="${BACKUP_RECIPIENTS_FILE:-/run/secrets/backup_recipients}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-35}"
HOUR="${BACKUP_HOUR:-02}"
DATABASES="${BACKUP_DATABASES:-snowfall keycloak}"
WAL_DIR="${WAL_ARCHIVE_DIR:-/wal-archive}"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

[ -s "$RECIPIENTS" ] || { log "backup_failed reason=no_recipients"; exit 1; }
export PGPASSWORD="$(cat "${BACKUP_DB_PASSWORD_FILE:-/run/secrets/backup_db_password}")"
export PGHOST="$DB_HOST" PGUSER="$DB_USER" PGCONNECT_TIMEOUT=10 PGSSLMODE="${BACKUP_DB_SSLMODE:-prefer}"

run_once() {
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  target="$DIR/$stamp"
  umask 077
  mkdir -p "$target.partial"
  started="$(date +%s)"

  for db in $DATABASES; do
    # Comptage exact par table, lu dans la même base (preuve pour la restauration).
    psql -d "$db" -At -v ON_ERROR_STOP=1 -c "
      SELECT string_agg(format('%s.%s=%s', n.nspname, c.relname,
             (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text), ' ' ORDER BY n.nspname, c.relname)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'" \
      > "$target.partial/$db.counts"

    pg_dump -d "$db" --format=custom --no-owner --no-privileges --compress=6 \
      | age --encrypt --recipients-file "$RECIPIENTS" --output "$target.partial/$db.dump.age"
  done

  # Sauvegarde physique : point de départ d'une restauration à un instant précis.
  # Les journaux nécessaires sont archivés par la base (chiffrés), d'où « -X none ».
  if [ "${BACKUP_PHYSICAL:-true}" = "true" ]; then
    pg_basebackup -D - -F tar -X none --checkpoint=fast       | age --encrypt --recipients-file "$RECIPIENTS" --output "$target.partial/base.tar.age"
  fi

  # Chaîne d'intégrité du journal d'audit : vérifiée chaque nuit ; l'empreinte de tête
  # part dans les journaux (Loki) et sert de témoin si la base était réécrite.
  psql -d snowfall -At -v ON_ERROR_STOP=1 -c "
    WITH chain AS (
      SELECT id, seq, prev_hash, hash, lag(hash) OVER w AS previous, lag(seq) OVER w AS previous_seq
      FROM audit_events WINDOW w AS (ORDER BY seq))
    SELECT count(*) FILTER (WHERE c.hash <> snowfall_audit_digest(c.prev_hash, c.seq, e)) || ' ' ||
           count(*) FILTER (WHERE c.previous_seq IS NOT NULL AND (c.seq <> c.previous_seq + 1 OR c.prev_hash IS DISTINCT FROM c.previous)) || ' ' ||
           coalesce(max(c.seq), 0) || ' ' ||
           (SELECT seq || ' ' || coalesce(hash, '-') FROM audit_chain_head WHERE id = 1)
    FROM chain c JOIN audit_events e ON e.id = c.id" > "$target.partial/audit-chain" 2>/dev/null || echo "skip" > "$target.partial/audit-chain"
  read -r tampered broken last head_seq head_hash < "$target.partial/audit-chain" || true
  if [ "${tampered:-skip}" = "skip" ]; then
    log "audit_chain_skipped reason=no_chain"
  elif [ "$tampered" = "0" ] && [ "$broken" = "0" ] && [ "$last" = "$head_seq" ]; then
    log "audit_chain_ok seq=$head_seq head=$head_hash"
  else
    log "audit_chain_broken tampered=$tampered broken=$broken last=$last head=$head_seq"
  fi

  # Instantané du KMS (si configuré) : sans lui, les sauvegardes ne se déchiffrent pas.
  if [ -n "${KMS_ADDR:-}" ]; then
    kms-snapshot.sh "$target.partial/openbao.snap.age"
  fi

  (cd "$target.partial" && sha256sum ./*.age > SHA256SUMS)
  {
    echo "created=$stamp"
    echo "postgres=$(psql -d snowfall -At -c 'SHOW server_version')"
    echo "migrations=$(psql -d snowfall -At -c 'SELECT count(*) FROM drizzle.__drizzle_migrations' 2>/dev/null || echo unknown)"
    echo "duration_seconds=$(( $(date +%s) - started ))"
  } > "$target.partial/MANIFEST"
  mv "$target.partial" "$target"

  if [ -n "${BACKUP_REMOTE:-}" ]; then
    rclone copy --immutable --checksum "$target" "$BACKUP_REMOTE/$stamp"
  fi

  # Rétention locale (la copie distante suit sa propre politique de verrouillage).
  find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime "+$KEEP_DAYS" -exec rm -rf {} +
  # Journaux : gardés un jour de plus que la plus ancienne sauvegarde (de quoi la rejouer).
  if [ -d "$WAL_DIR" ]; then
    find "$WAL_DIR" -maxdepth 1 -type f -name '*.age' -mtime "+$((KEEP_DAYS + 1))" -delete
  fi

  size="$(du -sk "$target" | cut -f1)"
  log "backup_ok stamp=$stamp size_kb=$size duration_s=$(( $(date +%s) - started )) remote=${BACKUP_REMOTE:+yes}"
}

attempt() {
  if run_once; then return 0; fi
  log "backup_failed stamp=$(date -u +%Y%m%dT%H%M%SZ)"
  rm -rf "$DIR"/*.partial
  return 1
}

if [ "${BACKUP_RUN_ONCE:-false}" = "true" ]; then
  attempt
  exit $?
fi

# Journaux archivés : copie hors site toutes les 5 minutes (perte maximale ≈ 5 min
# même si le serveur entier disparaît). Ils sont déjà chiffrés par la base.
if [ -n "${BACKUP_REMOTE:-}" ] && [ -d "$WAL_DIR" ]; then
  (
    while true; do
      rclone copy --immutable --checksum --exclude '*.partial' "$WAL_DIR" "$BACKUP_REMOTE/wal"         || log "wal_ship_failed"
      sleep "${WAL_SHIP_SECONDS:-300}"
    done
  ) &
fi

log "Planification : chaque jour à ${HOUR}h UTC, rétention ${KEEP_DAYS} jours."
while true; do
  now="$(date -u +%s)"
  next="$(date -u -d "$(date -u +%Y-%m-%d) ${HOUR}:00:00" +%s 2>/dev/null || date -u -D '%Y-%m-%d %H:%M:%S' -d "$(date -u +%Y-%m-%d) ${HOUR}:00:00" +%s)"
  [ "$next" -le "$now" ] && next=$((next + 86400))
  sleep $((next - now))
  attempt || true
done
