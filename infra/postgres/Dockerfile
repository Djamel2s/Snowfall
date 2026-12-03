# Snowfall — PostgreSQL de production : l'image officielle (même version et même
# empreinte que le développement) plus age, pour chiffrer chaque journal (WAL)
# DÈS sa sortie de la base : aucun journal n'est archivé en clair.
FROM postgres:17-alpine@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24

# Dossier créé AVANT la copie : « COPY --chmod » donnerait son mode (0444, non
# traversable) au dossier qu'il crée, et postgres ne lirait plus pg_hba.conf.
RUN apk upgrade --no-cache && apk add --no-cache age && install -d -m 0755 /etc/postgresql

COPY --chmod=0555 archive-wal.sh replica-entrypoint.sh /usr/local/bin/
COPY --chmod=0444 pg_hba.conf /etc/postgresql/pg_hba.conf
# Archive des journaux : un volume neuf hérite de ce propriétaire (postgres).
RUN mkdir -p /wal-archive && chown postgres:postgres /wal-archive && chmod 0700 /wal-archive
