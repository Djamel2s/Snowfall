# 43 — Prouver que ça tient : traces infalsifiables, reprise, réseau interne, charge

Une certification ne demande pas « avez-vous des sauvegardes ? » mais « montrez-moi
la dernière restauration réussie, et combien de temps elle a pris ». Ce lot ajoute
des protections ET l'exercice qui prouve que chacune fonctionne. Les exercices ont
trouvé quatre défauts que la relecture du code n'avait pas vus.

## 1. Un journal d'audit qu'on ne peut pas réécrire en silence

Le journal était déjà en **ajout seul** : l'application ne peut qu'insérer. Mais
quelqu'un qui obtient les droits du propriétaire de la base (ou désactive les
déclencheurs) peut modifier ou supprimer une ligne, et rien ne le montre.

La parade est la même idée que dans une blockchain, sans blockchain. Chaque
événement porte :
- un **numéro** (`seq`) sans trou ;
- l'**empreinte du précédent** (`prev_hash`) ;
- **sa propre empreinte** (`hash`), le SHA-256 de son contenu ET de `prev_hash`.

Modifier un événement change son empreinte (« tampered »). En supprimer un casse le
lien du suivant (« broken »). Il faudrait tout recalculer jusqu'au bout.

Trois choix comptent :
- **C'est la base qui calcule**, dans un déclencheur, pas l'application : un
  attaquant qui contrôle l'API ne peut ni choisir un numéro ni fabriquer une
  empreinte (le test lui fait fournir `seq = 1` et une fausse empreinte, elles
  sont remplacées).
- **Un verrou sur une ligne unique** (`audit_chain_head`) sérialise les écritures :
  sans lui, deux événements simultanés liraient le même « précédent » et la chaîne
  bifurquerait. Le test lance 25 écritures en parallèle.
- **Une ancre hors de la base** : un superutilisateur peut tout recalculer. Chaque
  nuit, l'empreinte de tête part dans Loki/SIEM ; si la base raconte plus tard une
  autre histoire, la comparaison le montre. C'est la limite honnête de l'approche,
  écrite dans le modèle de menaces.

## 2. Reprise : RPO et RTO, deux nombres à ne pas confondre

- **RPO** (*Recovery Point Objective*) : combien de données on accepte de perdre.
  Avec une sauvegarde par nuit, jusqu'à 24 h. Désormais PostgreSQL archive son
  **journal de transactions** (WAL) au plus toutes les 60 s, copié hors site toutes
  les 5 min : on peut rejouer la base **jusqu'à une minute précise** (PITR,
  *Point-In-Time Recovery*). Utile aussi contre l'erreur humaine : « restaurer à
  14 h 02, juste avant le `DELETE` malheureux ».
- **RTO** (*Recovery Time Objective*) : combien de temps pour revenir. Il se
  **mesure**, il ne se devine pas : `scripts/dr-drill.sh` détruit le KMS, le
  reconstruit, restaure la base, rejoue les journaux jusqu'à un instant T et
  vérifie que A est là et que B (écrit après T) n'y est pas. 40 s cumulées sur des
  données d'exercice. Sur une vraie base, ce sera plus long : on le note au lieu
  d'afficher 40 s comme une promesse.

Deux détails de sécurité :
- les journaux sont **chiffrés sur la base elle-même** (age) avant de sortir du
  conteneur : le stockage hors site ne voit jamais de clair ;
- **le KMS est sauvegardé aussi**. Sans lui, la sauvegarde la plus parfaite est un
  bloc illisible, puisque toutes les données sont chiffrées par des clés qu'il garde.
  Le compte de sauvegarde ne peut QUE lire l'instantané. Le test vérifie qu'il ne
  sait pas déchiffrer (403).

## 3. Chiffrer aussi l'intérieur (TLS interne)

« Le réseau interne est privé » suppose qu'aucun conteneur n'est jamais compromis.
Si l'un l'est, il peut écouter ou se faire passer pour la base. Le **zero trust**
consiste à chiffrer et authentifier chaque lien, même interne :
- une **autorité interne** signe un certificat par service ; sa clé privée va au
  coffre (elle ne sert qu'à émettre) ;
- **TLS 1.3 seulement** ; la base n'accepte que `hostssl` ;
- pour les services qui ne parlent pas TLS (ClamAV, SearXNG, TEI), un petit nginx
  partage leur interface réseau : le service n'écoute que sur 127.0.0.1, invisible
  depuis les autres, et nginx publie le port chiffré. On parle de *sidecar*.

L'exercice vérifie les quatre cas : TLS 1.3 avec l'autorité (accepté), sans
l'autorité (refusé), TLS 1.2 (refusé), port en clair (fermé).

## 4. Le banc de charge : mesurer avant d'optimiser

On remplace le modèle par un **faux modèle** qui répond en 200 ms. On mesure ainsi
Snowfall lui-même, pas Google ou Mistral, et sans dépenser un centime. k6 envoie
des questions par l'API publique, avec un débit qui monte par paliers.

Ce que la mesure a appris, dans l'ordre :
1. **Le banc lui-même** : 80 clés d'un même administrateur → 60 réponses puis des
   429. La limite de 20 messages par minute s'applique **par personne**, pas par
   clé. C'est une vraie information produit : une intégration reste plafonnée par
   son propriétaire. Correction du banc : 150 membres distincts.
2. **Le plafond** : 0 erreur jusqu'au bout, mais l'attente explose au-delà
   d'environ 16 questions/s (p95 10 s). On ne regarde pas que le taux d'erreur :
   un système qui répond lentement à tout le monde est aussi en panne.
3. **Le goulot, prouvé et pas deviné** : la base était oisive (0 à 3 requêtes
   actives, aucune attente de verrou : la chaîne d'audit n'est pas en cause). Les
   connexions étaient « en transaction oisive » : elles attendaient l'API. Le
   pool porté de 10 à 30 n'a rien changé, voire empiré. Un **profil CPU** a montré
   le fil unique de Node saturé (environ 60 ms de calcul par question). Conclusion :
   pour aller plus loin, il faut **plusieurs instances**, pas une base plus grosse.

Leçon générale : sans mesure, on aurait sans doute grossi le pool de connexions,
le premier suspect, pour rien.

## 5. Les défauts trouvés par les exercices

| Défaut | Comment il s'est montré | Pourquoi les tests ne le voyaient pas |
|---|---|---|
| `/etc/postgresql` illisible : la base ne démarrait pas | Exercice PITR | `COPY --chmod` de BuildKit applique aussi le mode au dossier parent qu'il crée |
| KMS non inscriptible | Exercice KMS | Le volume visait `/openbao/data`, absent de l'image : créé par Docker, propriété de root |
| Commandes d'exploitation d'OpenBao refusées | Exercice KMS | Certificat sans `IP:127.0.0.1` |
| L'API refusait de démarrer après la migration | Banc de charge | `information_schema` masque les tables sur lesquelles le rôle n'a aucun droit ; le rôle applicatif n'en a volontairement aucun sur `audit_chain_head`. Corrigé avec `pg_attribute`, plus un test |

Tous ces défauts tiennent à l'**assemblage** (image, volume, certificat, droits),
pas à la logique. Les tests unitaires ne les voient pas : seul l'exercice sur les
vraies images les attrape. C'est pourquoi les exercices tournent en CI.

## 6. À retenir

- Une protection sans exercice est une hypothèse ; l'exercice est la preuve, et
  il trouve des défauts.
- Intégrité des traces : calcul **dans la base**, verrou pour l'ordre, ancre
  **hors de la base**.
- RPO = ce qu'on perd ; RTO = le temps pour revenir. Le second se mesure.
- Sauvegarder le KMS en même temps que les données chiffrées.
- Chiffrer aussi l'intérieur : un conteneur compromis ne doit rien lire.
- Banc de charge : isoler ce qu'on mesure (faux modèle), regarder la latence et
  pas seulement les erreurs, **prouver** le goulot avant de le corriger.
