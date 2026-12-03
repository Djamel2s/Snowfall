# Sauvegarde du KMS : lire un instantané du stockage (chiffré par OpenBao,
# restaurable seulement avec les clés de descellement). Rien d'autre :
# ni chiffrer, ni déchiffrer, ni lire une clé.
path "sys/storage/raft/snapshot" {
  capabilities = ["read"]
}
