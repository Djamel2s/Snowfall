#!/usr/bin/env bash
# Exercice de reprise après sinistre COMPLET (preuve d'exploitation) : enchaîne,
# dans l'ordre d'une vraie reprise, les exercices unitaires, tous sur des
# conteneurs JETABLES :
#   1. KMS        (kms-drill.sh)     : instantané, KMS détruit, KMS neuf restauré ;
#   2. base       (restore-drill.sh) : sauvegarde logique restaurée, relue par l'application ;
#   3. instant T  (pitr-drill.sh)    : sauvegarde physique + journaux chiffrés, réplique ;
#   4. TLS        (tls-drill.sh)     : certificats internes réémis, refus du clair et de TLS 1.2.
# Écrit un rapport Markdown (DR_REPORT, défaut dr-report.md) : résultat de chaque
# étape, temps de reprise mesurés et leur somme, perte de données maximale (RPO) configurée.
#
#   scripts/dr-drill.sh   → « dr_drill_ok rto_total_s=… » (code 1 si une étape échoue)
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPORT="${DR_REPORT:-$ROOT/dr-report.md}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

steps=("kms:KMS (OpenBao)" "restore:Base (sauvegarde logique)" "pitr:Base à un instant précis + réplique" "tls:TLS interne")
failed=0
total=0
rows=""
for step in "${steps[@]}"; do
  name="${step%%:*}"; label="${step#*:}"
  log "Étape : $label"
  started=$(date +%s)
  bash "$ROOT/scripts/$name-drill.sh" > "$WORK/$name.log" 2>&1
  status=$?
  wall=$(( $(date +%s) - started ))
  proofs="$(grep -oE '[a-z_]+_ok( [a-z_]+=[^ ]+)*' "$WORK/$name.log" | sort -u | paste -sd ';' - | sed 's/;/ ; /g')"
  rto="$(grep -oE 'rto_s=[0-9]+' "$WORK/$name.log" | tail -1 | cut -d= -f2)"
  if [ "$status" = "0" ]; then
    result="réussi"
    [ -n "$rto" ] && total=$(( total + rto ))
  else
    result="ÉCHEC (code $status)"; failed=1
    tail -20 "$WORK/$name.log"
  fi
  log "$label : $result (rto_s=${rto:--}, durée de l'exercice ${wall}s)"
  rows="$rows| $label | $result | ${rto:--} | $wall | $proofs |"$'\n'
done

{
  echo "# Exercice de reprise après sinistre — $(date -u +%Y-%m-%d)"
  echo
  echo "Conteneurs jetables, images et configurations de production (scripts/dr-drill.sh)."
  echo
  echo "| Étape | Résultat | Reprise mesurée (s) | Durée de l'exercice (s) | Preuves |"
  echo "|---|---|---|---|---|"
  printf '%s' "$rows"
  echo
  echo "**Temps de reprise cumulé des restaurations : ${total} s**, sur des données d'exercice (quelques Mo) :"
  echo "hors provisionnement des machines et DNS ; la restauration de la base croît avec sa taille"
  echo "(à remesurer sur une copie de taille réelle avant tout engagement de RTO)."
  echo
  echo "Perte de données maximale (RPO), par configuration :"
  echo "- journaux PostgreSQL archivés et chiffrés au plus toutes les 60 s (archive_timeout) ;"
  echo "- copiés hors site toutes les 5 min (WAL_SHIP_SECONDS=300) : RPO ≤ 5 min si le serveur est perdu ;"
  echo "- KMS : instantané quotidien. Les clés d'organisation sont en base, enveloppées par la clé Transit :"
  echo "  seule une ROTATION de la clé Transit postérieure au dernier instantané serait perdue"
  echo "  (faire un instantané juste après chaque rotation, RUNBOOK § 52)."
} > "$REPORT"

if [ "$failed" = "0" ]; then
  log "dr_drill_ok rto_total_s=$total rapport=$REPORT"
else
  log "dr_drill_failed rapport=$REPORT"
fi
exit "$failed"
