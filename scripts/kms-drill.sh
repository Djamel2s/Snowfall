#!/usr/bin/env bash
# Exercice de sauvegarde et de restauration du KMS (preuve), sur des conteneurs JETABLES :
#   1. OpenBao avec la configuration de production (TLS, raft, audit), initialisé,
#      descellé, préparé par infra/openbao/bootstrap.sh ;
#   2. une valeur chiffrée par la clé Transit « snowfall » (comme une clé d'organisation) ;
#   3. instantané par le VRAI service de sauvegarde (kms-snapshot.sh, compte
#      AppRole limité à la lecture de l'instantané), chiffré par age ;
#   4. le KMS est DÉTRUIT (conteneur et volume), un KMS neuf est créé, l'instantané
#      restauré, puis descellé avec les clés d'origine ;
#   5. la valeur se déchiffre de nouveau : les données restent lisibles.
#
#   scripts/kms-drill.sh   → « kms_snapshot_ok », « kms_restore_ok rto_s=… »
set -euo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DOCKER="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"
ID="kms-drill$$"
SUBNET="172.29.$(( $$ % 200 + 20 )).0/24"
WORK="$(mktemp -d)"
WORK_DOCKER="$(cd "$WORK" && (pwd -W 2>/dev/null || pwd))"
BAO="openbao/openbao:2.6.4@sha256:cf2340fc9a22cb9358ca0defd1f39b65673836bd23fe2bb8984a07e11fe13ef4"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
cleanup() {
  docker rm -f "$ID-bao" >/dev/null 2>&1 || true
  docker volume rm "$ID-data" "$ID-data2" >/dev/null 2>&1 || true
  docker network rm "$ID" >/dev/null 2>&1 || true
  docker image rm "snowfall-backup:$ID" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

bao_cmd() { docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.crt ${TOKEN:+-e BAO_TOKEN="$TOKEN"} "$ID-bao" bao "$@"; }
start_bao() { # $1 = volume
  docker run -d --name "$ID-bao" --network "$ID" --network-alias openbao --user 100:1000 \
    --read-only --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp \
    -v "$1:/openbao/file" -v "$ROOT_DOCKER/infra/openbao/config.hcl:/openbao/config/config.hcl:ro" \
    -v "$ROOT_DOCKER/infra/openbao:/openbao/bootstrap:ro" -v "$WORK_DOCKER/tls/openbao:/openbao/tls:ro" \
    -v "$WORK_DOCKER/approle:/openbao/approle" \
    "$BAO" server -config=/openbao/config/config.hcl >/dev/null
  for _ in $(seq 1 30); do
    TOKEN="" bao_cmd status -format=json >/dev/null 2>&1 && return 0
    [ $? -eq 2 ] && return 0  # 2 = scellé : le serveur répond
    sleep 1
  done
}
wait_answering() { for _ in $(seq 1 30); do docker exec "$ID-bao" sh -c 'BAO_ADDR=https://127.0.0.1:8200 BAO_CACERT=/openbao/tls/ca.crt bao status >/dev/null 2>&1; [ $? -ne 1 ]' && return 0; sleep 1; done; docker logs "$ID-bao" | tail -15; return 1; }

log "Certificats, réseau, image de sauvegarde"
bash "$ROOT/scripts/internal-tls.sh" "$WORK_DOCKER/tls" >/dev/null
cp "$WORK/tls/ca.crt" "$WORK/tls/openbao/ca.crt"
mkdir -p "$WORK/approle" "$WORK/secrets" "$WORK/backups"
chmod -R a+rwX "$WORK/tls" "$WORK/approle"
docker network create --subnet "$SUBNET" "$ID" >/dev/null
docker build -q -t "snowfall-backup:$ID" "$ROOT_DOCKER/infra/backup" >/dev/null
docker volume create "$ID-data" >/dev/null
docker volume create "$ID-data2" >/dev/null
docker run --rm --entrypoint age-keygen "snowfall-backup:$ID" > "$WORK/identity.txt" 2>/dev/null
docker run --rm -v "$WORK_DOCKER:/k" --entrypoint age-keygen "snowfall-backup:$ID" -y /k/identity.txt > "$WORK/secrets/backup_recipients"

log "KMS : initialisation, descellement, préparation (bootstrap.sh)"
start_bao "$ID-data"; wait_answering
TOKEN="" bao_cmd operator init -key-shares=1 -key-threshold=1 -format=json > "$WORK/init.json"
UNSEAL="$(sed -n 's/.*"unseal_keys_b64": *\[ *"\([^"]*\)".*/\1/p' "$WORK/init.json" | head -1)"
[ -n "$UNSEAL" ] || UNSEAL="$(tr -d '\n ' < "$WORK/init.json" | sed -n 's/.*"unseal_keys_b64":\["\([^"]*\)".*/\1/p')"
TOKEN="$(tr -d '\n ' < "$WORK/init.json" | sed -n 's/.*"root_token":"\([^"]*\)".*/\1/p')"
bao_cmd operator unseal "$UNSEAL" >/dev/null
for _ in $(seq 1 30); do bao_cmd status >/dev/null 2>&1 && break; sleep 1; done
sleep 3
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.crt -e BAO_TOKEN="$TOKEN" \
  -e SNOWFALL_BACKEND_CIDR="$SUBNET" "$ID-bao" sh /openbao/bootstrap/bootstrap.sh | tail -1

CONTEXT="$(printf 'organisation-test:1' | base64)"
PLAIN="$(printf 'cle-de-donnees-de-test' | base64)"
CIPHER="$(bao_cmd write -field=ciphertext transit/encrypt/snowfall plaintext="$PLAIN" context="$CONTEXT")"
[ -n "$CIPHER" ] || { log "kms_failed reason=encrypt"; exit 1; }

log "Instantané par le service de sauvegarde (compte limité)"
cp "$WORK/approle/backup_role_id" "$WORK/secrets/kms_backup_role_id"
cp "$WORK/approle/backup_secret_id" "$WORK/secrets/kms_backup_secret_id"
chmod 644 "$WORK"/secrets/*
docker run --rm --network "$ID" -e KMS_ADDR=https://openbao:8200 -e KMS_CACERT=/tls/ca.crt \
  -v "$WORK_DOCKER/secrets:/run/secrets:ro" -v "$WORK_DOCKER/tls:/tls:ro" -v "$WORK_DOCKER/backups:/backups" \
  --entrypoint kms-snapshot.sh "snowfall-backup:$ID" /backups/openbao.snap.age
[ -s "$WORK/backups/openbao.snap.age" ] || { log "kms_failed reason=no_snapshot"; exit 1; }
head -c 21 "$WORK/backups/openbao.snap.age" | grep -q "age-encryption.org/v1" || { log "kms_failed reason=snapshot_not_encrypted"; exit 1; }
# Le compte de sauvegarde ne peut RIEN d'autre : depuis le réseau interne, déchiffrer est refusé (403).
cat > "$WORK/deny.sh" <<'EOF'
set -eu
call() { curl --silent --cacert /tls/ca.crt --noproxy '*' "$@"; }
login="{\"role_id\":\"$(cat /run/secrets/kms_backup_role_id)\",\"secret_id\":\"$(cat /run/secrets/kms_backup_secret_id)\"}"
token="$(call -X POST --data "$login" https://openbao:8200/v1/auth/approle/login | sed -n 's/.*"client_token":"\([^"]*\)".*/\1/p')"
[ -n "$token" ] || { echo "login impossible"; exit 1; }
code="$(call -o /dev/null -w '%{http_code}' -X POST -H "X-Vault-Token: $token" \
  --data "{\"ciphertext\":\"$CIPHER\",\"context\":\"$CONTEXT\"}" https://openbao:8200/v1/transit/decrypt/snowfall)"
echo "dechiffrer=$code"
[ "$code" = "403" ]
EOF
docker run --rm --network "$ID" -e CIPHER="$CIPHER" -e CONTEXT="$CONTEXT" \
  -v "$WORK_DOCKER/secrets:/run/secrets:ro" -v "$WORK_DOCKER/tls:/tls:ro" -v "$WORK_DOCKER:/k:ro" \
  --entrypoint sh "snowfall-backup:$ID" /k/deny.sh || { log "kms_failed reason=backup_role_can_decrypt"; exit 1; }
log "kms_snapshot_ok size_bytes=$(wc -c < "$WORK/backups/openbao.snap.age")"

log "Sinistre : KMS détruit (conteneur et volume)"
docker rm -f "$ID-bao" >/dev/null
docker volume rm "$ID-data" >/dev/null
started="$(date +%s)"

log "Reprise : KMS neuf, instantané restauré, descellé avec les clés d'origine"
start_bao "$ID-data2"; wait_answering
OLD_TOKEN="$TOKEN"
TOKEN="" bao_cmd operator init -key-shares=1 -key-threshold=1 -format=json > "$WORK/init2.json"
NEW_UNSEAL="$(tr -d '\n ' < "$WORK/init2.json" | sed -n 's/.*"unseal_keys_b64":\["\([^"]*\)".*/\1/p')"
TOKEN="$(tr -d '\n ' < "$WORK/init2.json" | sed -n 's/.*"root_token":"\([^"]*\)".*/\1/p')"
bao_cmd operator unseal "$NEW_UNSEAL" >/dev/null
for _ in $(seq 1 30); do bao_cmd status >/dev/null 2>&1 && break; sleep 1; done
sleep 3
docker run --rm -v "$WORK_DOCKER:/k" --entrypoint sh "snowfall-backup:$ID" -c \
  'age --decrypt --identity /k/identity.txt --output /k/approle/openbao.snap /k/backups/openbao.snap.age'
bao_cmd operator raft snapshot restore -force /openbao/approle/openbao.snap
for _ in $(seq 1 30); do
  # 2 = scellé (attendu après la restauration) ; capté sans arrêter le script.
  rc=0; TOKEN="" bao_cmd status >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 2 ] && break
  sleep 1
done
TOKEN="" bao_cmd operator unseal "$UNSEAL" >/dev/null
for _ in $(seq 1 30); do TOKEN="" bao_cmd status >/dev/null 2>&1 && break; sleep 1; done
sleep 2
TOKEN="$OLD_TOKEN"
BACK="$(bao_cmd write -field=plaintext transit/decrypt/snowfall ciphertext="$CIPHER" context="$CONTEXT")"
rto=$(( $(date +%s) - started ))
[ "$BACK" = "$PLAIN" ] || { log "kms_failed reason=decrypt_after_restore"; exit 1; }
log "kms_restore_ok rto_s=$rto"
