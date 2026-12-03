#!/usr/bin/env bash
# Certificats du réseau interne (TLS entre services) : une autorité interne et
# un certificat par service, clés EC P-256, 825 jours, noms de service en SAN.
#
#   scripts/internal-tls.sh [dossier]      (défaut : infra/tls)
#
# Ne remplace JAMAIS un fichier existant (supprimer d'abord pour renouveler).
# La clé de l'autorité (ca.key) ne doit pas rester sur le serveur : la mettre au
# coffre après usage (RUNBOOK § 51). Le certificat public d'Internet (nginx,
# infra/tls/web) et ceux de Keycloak et OpenBao restent fournis à part.
set -euo pipefail

OUT="${1:-$(cd "$(dirname "$0")/.." && pwd)/infra/tls}"
DAYS="${TLS_DAYS:-825}"
mkdir -p "$OUT"
umask 077
# Git Bash (Windows) prend « /CN=… » pour un chemin : préfixe « // » pour l'éviter.
S="/"; [ -n "${MSYSTEM:-}" ] && S="//"

if [ ! -f "$OUT/ca.crt" ]; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$OUT/ca.key"
  openssl req -x509 -new -key "$OUT/ca.key" -sha256 -days 3650 -subj "${S}CN=Snowfall internal CA" \
    -addext "basicConstraints=critical,CA:true,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -out "$OUT/ca.crt"
  chmod 644 "$OUT/ca.crt"
  echo "Autorité interne créée : $OUT/ca.crt (clé : $OUT/ca.key, à mettre au coffre)."
fi

# dossier/nom : noms DNS (le premier est le nom principal)
issue() {
  local path="$1"; shift
  local crt="$OUT/$path.crt" key="$OUT/$path.key"
  if [ -f "$crt" ]; then echo "Existe déjà : $crt"; return; fi
  [ -f "$OUT/ca.key" ] || { echo "ca.key absente : impossible d'émettre $crt" >&2; exit 1; }
  mkdir -p "$(dirname "$crt")"
  # « IP:… » tel quel, le reste en nom DNS.
  local san="" name
  for name in "$@"; do case "$name" in IP:*) san="$san$name," ;; *) san="${san}DNS:$name," ;; esac; done
  san="${san%,}"
  openssl ecparam -name prime256v1 -genkey -noout -out "$key"
  openssl req -new -key "$key" -subj "${S}CN=$1" -out "$crt.csr"
  printf 'subjectAltName=%s\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n' "$san" > "$crt.ext"
  openssl x509 -req -in "$crt.csr" -CA "$OUT/ca.crt" -CAkey "$OUT/ca.key" -CAcreateserial -sha256 -days "$DAYS" \
    -extfile "$crt.ext" -out "$crt"
  rm -f "$crt.csr" "$crt.ext"
  chmod 644 "$crt"; chmod 640 "$key"
  echo "Émis : $crt ($*)"
}

issue api/server api
# 127.0.0.1 : la commande « bao » dans le conteneur passe par https://127.0.0.1:8200.
issue openbao/server openbao IP:127.0.0.1
issue postgres/server db db-replica
issue tls-proxy/embeddings embeddings
issue tls-proxy/reranker reranker
issue tls-proxy/searxng searxng
issue tls-proxy/clamav clamav
rm -f "$OUT/ca.srl"
