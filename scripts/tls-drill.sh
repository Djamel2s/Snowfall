#!/usr/bin/env bash
# Exercice TLS interne (preuve), sur des conteneurs JETABLES :
#   1. autorité et certificats internes (scripts/internal-tls.sh) ;
#   2. SearXNG (vraie image) n'écoutant que sur 127.0.0.1, son mandataire TLS
#      (infra/tls-proxy) dans la même interface réseau ;
#   3. depuis un autre conteneur : le port en clair est fermé ; TLS 1.3 avec
#      l'autorité interne répond ; sans elle, ou en TLS 1.2, c'est refusé.
#
#   scripts/tls-drill.sh   → « tls_drill_ok »
set -euo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DOCKER="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"
ID="tls-drill$$"
WORK="$(mktemp -d)"
WORK_DOCKER="$(cd "$WORK" && (pwd -W 2>/dev/null || pwd))"
SEARXNG="searxng/searxng:2026.10.2-19ffbcd30@sha256:c642712fcedcdaa78fac44f71eada86aff510745826ba1bd1a368211fea2ce7f"
NGINX="nginx:1.30.5-alpine@sha256:0985e772fb9f729e6fa0980da05fca5d9c468e870eed43071545afa9d2e27d94"
NODE="node:24.21.0-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
cleanup() {
  docker rm -f "$ID-searxng" "$ID-proxy" >/dev/null 2>&1 || true
  docker network rm "$ID" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

bash "$ROOT/scripts/internal-tls.sh" "$WORK_DOCKER/tls" >/dev/null
chmod -R a+rX "$WORK/tls"
docker network create "$ID" >/dev/null

log "SearXNG sur 127.0.0.1 seulement, mandataire TLS dans la même interface"
docker run -d --name "$ID-searxng" --network "$ID" --network-alias searxng \
  -e GRANIAN_HOST=127.0.0.1 -e SEARXNG_SECRET="$(head -c 24 /dev/urandom | base64)" "$SEARXNG" >/dev/null
docker run -d --name "$ID-proxy" --network "container:$ID-searxng" \
  --read-only --cap-drop ALL --security-opt no-new-privileges:true --user 101:101 --tmpfs /tmp \
  -v "$WORK_DOCKER/tls/tls-proxy:/etc/tls:ro" -v "$ROOT_DOCKER/infra/tls-proxy:/etc/tls-proxy:ro" \
  --entrypoint nginx "$NGINX" -c /etc/tls-proxy/searxng.conf -g "daemon off;" >/dev/null

cat > "$WORK/client.mjs" <<'EOF'
import https from 'node:https'
import net from 'node:net'
import { readFileSync } from 'node:fs'
const ca = readFileSync('/tls/ca.crt')
const get = (options) => new Promise((resolve) => {
  const request = https.get({ host: 'searxng', port: 8443, path: '/healthz', timeout: 5000, ...options }, (response) => { response.resume(); resolve(`http ${response.statusCode}`) })
  request.on('error', (error) => resolve(`erreur ${error.code ?? error.message}`))
  request.on('timeout', () => request.destroy(new Error('délai')))
})
const plain = () => new Promise((resolve) => {
  const socket = net.connect({ host: 'searxng', port: 8080, timeout: 3000 }, () => { socket.destroy(); resolve('ouvert') })
  socket.on('error', (error) => resolve(`fermé (${error.code})`))
  socket.on('timeout', () => { socket.destroy(); resolve('fermé (délai)') })
})
let ok = false
for (let attempt = 0; attempt < 30 && !ok; attempt++) {
  ok = (await get({ ca })) === 'http 200'
  if (!ok) await new Promise((r) => setTimeout(r, 1000))
}
const results = {
  tls13_avec_autorite: await get({ ca }),
  sans_autorite: await get({}),
  tls12_force: await get({ ca, maxVersion: 'TLSv1.2' }),
  port_en_clair: await plain(),
}
console.log(JSON.stringify(results))
const pass = results.tls13_avec_autorite === 'http 200' && results.sans_autorite.startsWith('erreur') && results.tls12_force.startsWith('erreur') && results.port_en_clair.startsWith('fermé')
process.exit(pass ? 0 : 1)
EOF
log "Vérifications depuis un autre conteneur"
docker run --rm --network "$ID" -v "$WORK_DOCKER:/w:ro" -v "$WORK_DOCKER/tls:/tls:ro" "$NODE" node /w/client.mjs
log "tls_drill_ok"
