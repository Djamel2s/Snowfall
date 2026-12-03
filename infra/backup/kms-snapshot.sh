#!/bin/sh
# Instantané du KMS (OpenBao, stockage raft), chiffré pour les clés de sauvegarde :
#   kms-snapshot.sh <fichier.age>
# Compte AppRole « snowfall-backup » : lecture de l'instantané seulement, jeton
# de 15 min révoqué aussitôt. L'instantané est lui-même chiffré par OpenBao
# (restaurable seulement avec les clés de descellement) ; age ajoute la clé de
# sauvegarde. Sans lui, perdre le KMS rend toutes les données illisibles.
set -eu

out="$1"
ADDR="${KMS_ADDR:-https://openbao:8200}"
CA="${KMS_CACERT:-/etc/snowfall/ca.crt}"
RECIPIENTS="${BACKUP_RECIPIENTS_FILE:-/run/secrets/backup_recipients}"
role="$(cat "${KMS_ROLE_ID_FILE:-/run/secrets/kms_backup_role_id}")"
secret="$(cat "${KMS_SECRET_ID_FILE:-/run/secrets/kms_backup_secret_id}")"

call() { curl --silent --show-error --fail --cacert "$CA" --noproxy '*' --max-time 120 "$@"; }

token="$(call -X POST --data "{\"role_id\":\"$role\",\"secret_id\":\"$secret\"}" "$ADDR/v1/auth/approle/login" \
  | sed -n 's/.*"client_token":"\([^"]*\)".*/\1/p')"
[ -n "$token" ] || { echo "kms_snapshot_failed reason=login" >&2; exit 1; }

call -H "X-Vault-Token: $token" "$ADDR/v1/sys/storage/raft/snapshot" \
  | age --encrypt --recipients-file "$RECIPIENTS" --output "$out.partial"
call -X POST -H "X-Vault-Token: $token" "$ADDR/v1/auth/token/revoke-self" >/dev/null || true
[ "$(wc -c < "$out.partial")" -gt 1024 ] || { rm -f "$out.partial"; echo "kms_snapshot_failed reason=empty" >&2; exit 1; }
mv "$out.partial" "$out"
