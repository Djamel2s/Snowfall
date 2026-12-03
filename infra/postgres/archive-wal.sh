#!/bin/sh
# archive_command de PostgreSQL : « archive-wal.sh %p %f ».
# Chaque segment de journal est chiffré (age, clés publiques des sauvegardes)
# puis déposé dans l'archive, de façon atomique. Code non nul : PostgreSQL
# garde le segment et réessaie (rien n'est perdu, l'alerte de supervision suit).
set -eu

source_path="$1"
name="$2"
archive="${WAL_ARCHIVE_DIR:-/wal-archive}"
recipients="${WAL_RECIPIENTS_FILE:-/run/secrets/backup_recipients}"

[ -s "$recipients" ] || { echo "archive_wal_failed reason=no_recipients" >&2; exit 1; }
target="$archive/$name.age"
# Déjà archivé (relance après un arrêt brutal) : succès, jamais d'écrasement.
[ -s "$target" ] && exit 0
age --encrypt --recipients-file "$recipients" --output "$target.partial" "$source_path"
mv "$target.partial" "$target"
