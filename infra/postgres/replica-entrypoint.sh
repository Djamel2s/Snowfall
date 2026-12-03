#!/bin/sh
# Réplique en lecture (hot standby) : au premier démarrage, copie complète de la
# base principale (pg_basebackup, TLS vérifié), puis réplication en continu par
# un emplacement dédié (le principal garde les journaux tant que la réplique
# ne les a pas reçus). Promotion en cas de panne du principal : RUNBOOK § 50.
set -eu

PGDATA="${PGDATA:-/var/lib/postgresql/data}"
PRIMARY="${PRIMARY_HOST:-db}"
SLOT="${REPLICA_SLOT:-snowfall_replica}"
SSL="sslmode=${REPLICA_SSLMODE:-verify-full} sslrootcert=${REPLICA_SSLROOTCERT:-/etc/snowfall/ca.crt}"

# Mot de passe : fichier .pgpass privé (libpq refuse un fichier lisible par d'autres).
install -m 0600 -o postgres -g postgres /run/secrets/replica_pgpass /tmp/replica.pgpass

mkdir -p "$PGDATA"
chown postgres:postgres "$PGDATA"
chmod 0700 "$PGDATA"

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "Réplique : copie initiale depuis $PRIMARY"
  gosu postgres env PGPASSFILE=/tmp/replica.pgpass \
    pg_basebackup -h "$PRIMARY" -U snowfall_replica -D "$PGDATA" -X stream -S "$SLOT" --checkpoint=fast -d "$SSL"
  # Connexion au principal : le mot de passe reste dans le fichier privé, jamais dans la configuration.
  cat >> "$PGDATA/postgresql.auto.conf" <<EOF
primary_conninfo = 'host=$PRIMARY user=snowfall_replica passfile=/tmp/replica.pgpass application_name=replica $SSL'
primary_slot_name = '$SLOT'
EOF
  gosu postgres touch "$PGDATA/standby.signal"
fi

exec gosu postgres postgres -c hot_standby=on "$@"
