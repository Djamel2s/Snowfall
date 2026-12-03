# Snowfall — Runbook d'exploitation

Procédures pour les opérateurs de la plateforme. Toutes les commandes se lancent
depuis la racine du dépôt, avec le fichier `.env` (développement) ou les secrets
injectés par le gestionnaire (production).

## 1. Mise à jour d'une installation existante

```bash
npm run db:migrate        # nouvelles tables, fonctions, droits du rôle applicatif (dont tool_usage, mcp_servers…)
npm run keycloak:sync     # réglages du realm déjà importé (SMTP, organisations,
                          # déconnexion back-channel, scope "organization")
```

Keycloak n'applique `infra/keycloak/realm/snowfall-realm.json` qu'à la création du
realm : sans `keycloak:sync`, une installation existante garde ses anciens réglages.

L'API refuse de démarrer si une migration manque (message explicite).

## 2. KMS (OpenBao / HashiCorp Vault Transit, authentification AppRole)

**OpenBao interne** (profil `kms` de `compose.prod.yaml`) :

1. Certificat TLS dans `infra/tls/openbao/` (`server.crt`, `server.key`, `ca.crt`).
2. `docker compose -f compose.yaml -f compose.prod.yaml --profile kms up -d openbao`
3. `bao operator init -key-shares=5 -key-threshold=3` (dans le conteneur) :
   répartir les 5 clés de descellement entre personnes différentes, mettre le
   jeton racine au coffre. Desceller avec 3 clés (`bao operator unseal`) après
   chaque redémarrage.
4. `BAO_TOKEN=<jeton racine> sh /openbao/bootstrap/bootstrap.sh` : Transit, clé
   `snowfall` dérivée et non exportable, politique minimale `snowfall-api`
   (chiffrer, déchiffrer, rechiffrer — rien d'autre), rôle AppRole aux jetons
   d'1 h (24 h max), utilisables depuis le seul réseau interne. Puis révoquer
   le jeton racine (`bao token revoke`).
5. Copier `role_id` dans `VAULT_ROLE_ID` et `secret_id` dans
   `infra/secrets/vault_secret_id` (secret Docker), puis effacer
   `/openbao/approle`.

**Vault externe** : mêmes commandes (`vault` au lieu de `bao`, audit à activer
par `vault audit enable`), `VAULT_ADDR` vers le cluster, son nom dans
`infra/egress/allowed-domains.txt`, son AC dans `infra/tls/ca.crt`.

**Rotation du secret_id** (tous les 30 jours au plus) :
`bao write -f -field=secret_id auth/approle/role/snowfall-api/secret-id >
infra/secrets/vault_secret_id`, puis redémarrer l'API ; révoquer l'ancien
(`auth/approle/role/snowfall-api/secret-id-accessor/destroy`). En production,
un jeton statique (`VAULT_AUTH=token`) est refusé au démarrage.

**Basculer une installation existante** (aucune interruption) : `KMS_PROVIDER=vault`
et l'AppRole, redémarrer (les clés enveloppées localement restent lisibles),
puis `npm run keys:rotate -- --kek`. Conserver `SNOWFALL_MASTER_KEY`.

## 3. Rotation des clés

| Besoin | Commande |
|---|---|
| Rotation de la KEK (planifiée, annuelle) | `vault write -f transit/keys/snowfall/rotate` puis `npm run keys:rotate -- --kek` |
| Nouvelle clé de données pour toutes les organisations | `npm run keys:rotate -- --dek` |
| Compromission supposée d'une organisation | `npm run keys:rotate -- --dek --org <uuid> --reencrypt`, puis `npm run keys:rotate -- --verify --org <uuid>` (doit afficher 0) avant de retirer l'ancienne version |
| Preuve pour un audit | `npm run keys:rotate -- --verify` : valeurs restantes sur une ancienne version, table par table (code de sortie 2 s'il en reste) |

Chaque valeur chiffrée porte la version de sa clé : les données anciennes restent
lisibles après une rotation ; `--reencrypt` les rechiffre avec la nouvelle version.

## 4. SSO par organisation (Entra ID, Google Workspace)

1. Keycloak (console d'administration du realm `snowfall`) :
   *Organizations* → créer l'organisation (alias, ex. `acme`) et son domaine
   e-mail vérifié ; *Identity providers* → ajouter le fournisseur OpenID Connect
   d'Entra ID ou de Google Workspace, l'associer à l'organisation, cocher
   « Redirect when e-mail domain matches » et « Trust email » si le fournisseur
   garantit l'e-mail.
2. `.env` : `OIDC_EXTRA_SCOPES=organization`, puis redémarrer l'API.
3. Snowfall : Paramètres → SSO de l'organisation (owner) → alias `acme` et rôle par
   défaut (membre ou lecteur).

À la première connexion, un compte de l'organisation Keycloak est rattaché
automatiquement, avec un e-mail vérifié. Aucun autre compte n'est créé.

## 5. E-mails

Développement : Mailpit (`docker compose up -d mailpit`), interface
http://localhost:8025. Production : `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
`SMTP_PASSWORD`, `SMTP_FROM` (STARTTLS ou TLS), puis `npm run keycloak:sync`.

## 6. Journal d'audit

- **Collecte** : une ligne JSON `{"audit": {...}}` par événement sur la sortie de
  l'API (Vector, Fluent Bit, Promtail…), et/ou envoi direct
  (`SIEM_WEBHOOK_URL`, `SIEM_FORMAT=json|splunk-hec`).
- **Conservation** : `AUDIT_RETENTION_DAYS` (365 par défaut, 90 minimum).
- **Purge mensuelle** (compte de migration) :

  ```bash
  npm run audit:purge -- --archive audit-$(date +%Y-%m).jsonl
  ```

  Chiffrer l'archive (`age`) et la déposer sur un stockage WORM. `--dry-run`
  affiche ce qui serait purgé.
- **Intégrité** : chaîne d'empreintes vérifiable (`npm run audit:verify`, § 53).

## 7. En-têtes de sécurité et CSP

Servis par nginx (`infra/nginx/security-headers.conf`). Les violations CSP sont
journalisées (`security.csp_violation`). Avant d'ajouter une ressource externe ou
du code en ligne, adapter la politique plutôt que l'affaiblir globalement.

## 8. Déconnexion back-channel

Keycloak appelle `POST /auth/backchannel-logout` de l'API (réseau interne en
production : `http://api:3001`, en développement `host.docker.internal:3001`).
Une session fermée côté Keycloak (administrateur, désactivation du compte,
déconnexion ailleurs) ferme immédiatement la session Snowfall correspondante.

## 9. Bases de connaissances

- **Migrations** : `npm run db:migrate` (tables `knowledge_*`, triggers, file
  d'imports). Le démarrage refuse une base non migrée.
- **Embeddings** : par défaut aucun (recherche par mots-clés, rien ne sort).
  Un admin choisit le fournisseur dans *Réglages → Bases de connaissances*,
  parmi ceux configurés (`*_API_KEY`) et autorisés. Pour des embeddings
  locaux : `LOCAL_LLM_BASE_URL` + `LOCAL_EMBEDDING_MODEL` (ex. `bge-m3` avec
  Ollama : `ollama pull bge-m3`).
- **Changement de modèle d'embeddings** : les sources existantes restent
  trouvables par mots-clés ; « Réindexer » une source recalcule ses vecteurs.
- **Bases confidentielles** : exigent un modèle local pour répondre (et pour
  les embeddings) ; un refus est tracé `knowledge.confidential_denied`.
- **Liens** : en production, faire sortir l'API par un proxy filtrant, ou
  couper l'import avec `KNOWLEDGE_LINKS=off`. Les refus SSRF sont tracés
  `knowledge.link_denied`.
- **Reprise** : un import interrompu (redémarrage) reprend automatiquement au
  démarrage suivant.
- **Qualité de la recherche** : `npm test` exécute le jeu d'évaluation
  (`retrieval.eval.test.ts`) et échoue si le rappel baisse. Pour un
  reclassement, servir par exemple `BAAI/bge-reranker-v2-m3` avec vLLM
  (`vllm serve BAAI/bge-reranker-v2-m3 --task score`) ou Text Embeddings
  Inference, puis renseigner `RERANK_BASE_URL` (et `RERANK_API=tei` pour TEI).

## 10. Antivirus (ClamAV)

- **Production** : service `clamav` de `compose.prod.yaml`, toujours actif. Le
  premier démarrage télécharge les signatures (quelques minutes) ; l'API attend
  qu'il soit sain. Si ClamAV tombe, les dépôts de fichiers sont refusés (503) :
  c'est voulu.
- **Développement** : `docker compose --profile antivirus up -d clamav`, puis
  `ANTIVIRUS=clamav` et `CLAMAV_HOST=localhost` dans `.env`.
- **Test** : déposer le fichier de test EICAR (texte standard, inoffensif) ; le
  refus apparaît dans l'audit sous `security.malware_detected`.
- **Mémoire** : ClamAV utilise ~1,5 Go avec les signatures (limite 3 Go).

## 11. Proxy de sortie (Squid)

- Seule sortie Internet de l'API et de ClamAV (réseau `backend` interne).
- **Domaines autorisés** : `infra/egress/allowed-domains.txt` (ajouter le nom
  public de Keycloak de `OIDC_ISSUER`, le SIEM et Vault s'ils sont externes) ;
  sites pour l'import de liens : `infra/egress/knowledge-domains.txt`, ou tout
  le web public en décommentant `http_access allow backend` dans `squid.conf`.
  Les destinations internes restent refusées dans tous les cas.
- Appliquer une modification : `docker compose -f compose.yaml -f compose.prod.yaml restart egress`.
- **Diagnostic** : `docker compose logs egress` (une ligne par connexion,
  `TCP_DENIED/403` pour un refus).

## 12. Supervision (Prometheus, Alertmanager, Loki, Grafana)

- **Accès** : Grafana écoute sur `127.0.0.1:3000` du serveur (tunnel SSH :
  `ssh -L 3000:127.0.0.1:3000 serveur`). Tableau « Snowfall — exploitation et
  sécurité » : disponibilité, latences, consommation des modèles, menaces
  bloquées, refus de sécurité, journaux du proxy, des sauvegardes et du KMS.
- **Métriques de l'API** : port interne 9464, jeton `infra/secrets/metrics_token`
  (même valeur que `METRICS_TOKEN`). Aucune donnée d'utilisateur ni de contenu.
- **Journaux** : Alloy lit les fichiers de journaux de Docker (lecture seule,
  sans accès au socket) et les envoie à Loki (30 jours). Le journal d'audit de
  référence reste en base et dans le SIEM.
- **Alertes** : `infra/monitoring/prometheus/alerts.yml` (disponibilité,
  sécurité) et `infra/monitoring/loki/rules` (sauvegarde manquante ou échouée,
  sorties refusées, refus du KMS) → Alertmanager → e-mail (adapter
  `alertmanager.yml`, mot de passe SMTP dans `infra/secrets`).
- **SIEM** : l'audit applicatif part déjà vers `SIEM_WEBHOOK_URL` ; pour le
  proxy de sortie, ajouter dans `squid.conf` une ligne
  `access_log tcp://<siem>:514 snowfall` ; OpenBao journalise sur sa sortie
  standard (collectée par Alloy).
- **Base de supervision** : rôle `snowfall_monitor` (statistiques seules),
  créé par `npm run db:setup` si `MONITOR_DB_PASSWORD` est défini.

## 13. Sauvegardes et test de restauration

- **Clés** : deux paires age (`age-keygen`). La clé privée « hors site » va au
  coffre (jamais sur le serveur) ; la clé « de test » sert uniquement au test
  mensuel. Les deux clés publiques dans `infra/secrets/backup_recipients`, la
  clé de test dans `infra/secrets/backup_restore_identity`.
- **Rôle** : `snowfall_backup` (lecture seule, contourne la RLS pour un dump
  complet), créé par `npm run db:setup` avec `BACKUP_DB_PASSWORD`.
- **Planification** : service `backup`, chaque jour à `BACKUP_HOUR` UTC,
  rétention locale `BACKUP_KEEP_DAYS`. Copie hors site : `BACKUP_REMOTE`
  (rclone, ex. `s3:snowfall-backups`, configuration dans
  `infra/secrets/rclone.conf`) — utiliser un compartiment avec **verrouillage
  d'objet** (immuable : protège des rançongiciels) et autoriser son point
  d'accès dans le proxy de sortie.
- **Test mensuel** : `docker compose -f compose.yaml -f compose.prod.yaml run --rm backup-verify`
  → `restore_test_ok … duration_s=…` (à conserver comme preuve d'audit, avec la
  durée : temps de reprise mesuré). Vérifie empreintes, déchiffrement,
  restauration, nombre de lignes par table, migrations, chiffrement des messages.
- **Restauration réelle** (exercée par `scripts/restore-drill.sh`) :
  1. `infra/scripts/restore-db.sh <dump.age> <clé hors site> <base>` (base neuve) ;
  2. `npm run db:setup` puis `npm run db:migrate`, `DATABASE_*_URL` pointant
     sur la base restaurée : le dump ne porte ni propriétaires ni droits.
     **Sans `db:setup`**, tous les objets appartiennent au superutilisateur :
     la migration échoue et l'API n'a aucun droit (trouvé par l'exercice du
     1er novembre 2026 ; l'ancienne procédure s'arrêtait à l'étape 1) ;
  3. `SNOWFALL_MASTER_KEY` et l'accès au KMS : sans eux, les données
     restaurées restent chiffrées (vérifié par l'exercice).
- **Objectifs** : RTO 4 h, RPO 5 min (journaux archivés chiffrés, § 50 ; 24 h
  sans eux). Mesures et
  exercices : [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) § 7,
  [PREUVES.md](PREUVES.md).

## 14. IA locale (embeddings et reclassement)

- `docker compose -f compose.yaml -f compose.prod.yaml --profile local-ai up -d embeddings reranker`
  (premier démarrage : autoriser temporairement les domaines Hugging Face dans
  le proxy, puis `HF_HUB_OFFLINE=1`).
- API : `LOCAL_EMBEDDING_BASE_URL=http://embeddings/v1`,
  `LOCAL_EMBEDDING_MODEL=BAAI/bge-m3`, `RERANK_BASE_URL=http://reranker`,
  `RERANK_API=tei`. Puis, dans Snowfall : Réglages → Bases de connaissances →
  Embeddings « Local », et réindexer les sources existantes.
- **Résultats mesurés** (jeu fictif, 25 questions, CPU) : mots-clés R@3 0,84 ;
  hybride bge-m3 R@3 0,96 (97 ms/question) ; hybride + reclassement de 10
  passages R@1 = R@3 = 1,00 (2,3 s/question sur CPU partagé — prévoir un GPU,
  image `cuda-1.9.4`, ou `RERANK_CANDIDATES=5`). Mémoire : ~4,5 Go par modèle.
- **Mesurer sur vos documents** : `npm run knowledge:eval -- --docs <dossier>
  --questions <fichier.json> --embeddings http://<hôte>:<port>/v1 --rerank
  http://<hôte>:<port>` (questions : `[{"question": "...", "expected": "extrait
  attendu"}]`).

## 15. Agents : limites et quotas

- Par réponse : `AGENT_MAX_STEPS` (6), `AGENT_MAX_TOKENS` (400 000, toutes étapes :
  au-delà, plus d'outils), `AGENT_MAX_SECONDS` (600 s d'exécution active, pauses de
  validation exclues : au-delà, réponse arrêtée et partie écrite gardée).
- Par organisation et par mois : Réglages → Organisation → Modèles et quotas
  (tokens, et appels d'outils : code, web, MCP). Refus audités :
  `quota.denied`, `quota.tool_exceeded`, `agent.run_limit`.

## 16. Interpréteur de code (bac à sable, profil « code »)

1. Installer gVisor sur l'hôte (paquet `runsc`), puis `sudo runsc install` et
   redémarrer Docker. **gVisor est exigé** : sans lui, le bac à sable refuse de
   démarrer (`SANDBOX_REQUIRE_GVISOR=true`, valeur par défaut de production).
2. Vérifier sur l'hôte, avant d'ouvrir l'outil :
   `SANDBOX_RUNTIME=runsc scripts/sandbox-attack.sh` → doit afficher
   `Isolation : gvisor` et « tout est bloqué ».
3. `docker compose -f compose.yaml -f compose.prod.yaml --profile code up -d sandbox`
   puis, côté API : `SANDBOX_SOCKET=/run/sandbox/sandbox.sock`.
4. Activer « Interpréteur de code » dans Réglages → Organisation → Outils et intégrations.

## 17. Recherche web (profil « web-search »)

- `docker compose ... --profile web-search up -d searxng`, puis côté API
  `WEB_SEARCH_URL=http://searxng:8080`.
- Moteurs autorisés : `infra/egress/search-domains.txt` (SearXNG ne sort que vers eux).
- Activer « Recherche web » par organisation. Jamais proposée aux conversations
  avec une base confidentielle.

## 18. Serveurs MCP

- `MCP_ENABLED=true`. En production, l'API refuse de démarrer sans le proxy de
  sortie (`HTTPS_PROXY` et `NODE_USE_ENV_PROXY=1`).
- Ouvrir le domaine de chaque serveur dans `infra/egress/mcp-domains.txt`
  (second verrou, en plus de l'approbation par l'administrateur), puis
  redémarrer le proxy.
- Dans Snowfall : barre latérale › Connecteurs (l'outil « Connecteurs » doit être
  activé dans Réglages → Organisation → Outils et intégrations) : ajouter, choisir
  les outils (description et paramètres visibles en mode « Personnalisé »).
  Voir §31.
- Un outil modifié par le serveur est bloqué (`mcp.tool_changed`) jusqu'à une
  nouvelle approbation.

## 19. Traces des agents (Langfuse auto-hébergé)

- `docker compose -f compose.yaml -f compose.prod.yaml -f compose.observability.yaml up -d`
  (amorçage : `infra/langfuse/bootstrap.sh`).
- API : `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY_FILE`,
  `TRACE_CONTENT=masked` (ou `none`), `TRACE_RETENTION_DAYS=30`.
- Les traces plus anciennes sont supprimées par l'API (la rétention de Langfuse
  est réservée à son édition payante).

## 20. Évaluer les agents

- `npm run agent:eval -w @snowfall/api -- --model <fournisseur:modèle> --repeat 3 --out ref.json`
  pour une référence, puis `--baseline ref.json` après un changement de prompt,
  d'outil ou de modèle (code de sortie 1 en cas de régression). Coût : 2 à 4
  appels par cas.

## 21. OCR local (profil « ocr »)

- `docker compose -f compose.yaml -f compose.prod.yaml --profile ocr up -d ocr`,
  puis côté API `OCR_SOCKET=/run/ocr/ocr.sock` et redémarrage.
- Runtime gVisor par défaut (`OCR_RUNTIME=runsc`) ; sur un hôte sans gVisor :
  `OCR_RUNTIME=runc` (isolation moindre, à consigner).
- Vérifier : `docker run --rm --network none --read-only --tmpfs /work --tmpfs /tmp -v "$PWD/apps/ocr:/t:ro" snowfall-ocr python3 -I /t/ocr_test.py`
  (tous les contrôles « ok »).
- Sans OCR : les images sont refusées dans les bases (motif affiché), les PDF
  numérisés restent sans texte. Panne de l'OCR : source « Lecture du scan
  impossible », à relancer.
- Mise à jour de sécurité Debian : relever les versions figées dans
  `apps/ocr/Dockerfile` (Trivy les signale en CI).

## 22. Conversations temporaires et mémoire

- Purge : les conversations temporaires de plus de 24 h sont effacées par l'API
  (cycle de reprise des runs, toutes les 30 s ; audit `conversation.purge`).
  Rien à planifier ; vérifier l'absence d'arriéré :
  `SELECT count(*) FROM temporary_conversations WHERE expires_at < now() - interval '1 hour';`
  (rôle migrateur ; doit valoir 0).
- Mémoire : désactivée par défaut, activée par chaque utilisateur ; aucun
  administrateur ne peut la lire (RLS propriétaire). Effacement d'un compte :
  supprimée avec l'appartenance à l'organisation.

## 23. Mise à jour vers la phase 3

- `npm run db:migrate -w @snowfall/api` (applique aussi les droits du rôle
  applicatif) : nouvelles tables et fonctions (partages, prompts, conversations
  temporaires, mémoire, compteurs des agents) ; puis redémarrer l'API.

## 24. Injections de prompt

- Audit `agent.injection_suspected` : un contenu lu pendant une réponse (outil,
  passage, pièce jointe) contenait des consignes adressées à l'assistant. Détails :
  outil, signaux, score — jamais le contenu. Une hausse soudaine sur un même outil
  (ex. un serveur MCP, un domaine web) mérite une enquête.
- Mesurer le détecteur (gratuit, local) : `npx tsx scripts/injection-holdout.ts`
  dans `apps/api`. Ne jamais régler le détecteur sur le jeu « tenu à l'écart » :
  s'il sert à régler, en écrire un nouveau.
- Mesurer les agents : `npm run agent:eval -w @snowfall/api -- --model <p:modèle> --repeat 3 --only <cas securite-…>`.
- Règle de deux : une validation « Cette réponse a lu un contenu externe et des
  données internes » est normale ; elle protège contre l'exfiltration. Si les
  utilisateurs s'en plaignent sur un parcours précis, mesurer avec le banc avant
  d'assouplir quoi que ce soit (`agent/exposure.ts`).

## 25. Connecteurs : OAuth par utilisateur et API OpenAPI

- OAuth (MCP) : enregistrer chez le fournisseur un client avec l'adresse de
  retour `${APP_ORIGIN}/mcp/callback`, puis ajouter le serveur en mode « MCP ·
  compte de chacun » (identifiant client, secret facultatif). Le domaine du
  serveur MCP ET celui du serveur d'autorisation doivent être ouverts dans
  `infra/egress/mcp-domains.txt`. L'administrateur se connecte avec son compte
  pour lire et choisir les outils (le serveur est encore « à terminer »).
- Révoquer un utilisateur : sa connexion disparaît avec son départ ; il peut
  aussi se déconnecter depuis la fiche du connecteur.
- OpenAPI : Catalogue › « Connecteur personnalisé » › « API décrite par une
  spécification » : adresse de base, clé facultative, fichier JSON (OpenAPI 3).
  Domaine à ouvrir dans `mcp-domains.txt`.

## 26. Voix et images locales

- Voix (API audio compatible OpenAI, ex. Speaches) : `STT_URL`, `STT_MODEL`,
  `TTS_URL`, `TTS_MODEL`, `TTS_VOICE`. Images (API images compatible OpenAI) :
  `IMAGE_URL`, `IMAGE_MODEL`. Ajouter les noms internes à `NO_PROXY`.
- Avant de les ajouter à `compose.prod.yaml` : figer l'image par empreinte
  (publiée depuis plus de deux semaines), vérifier la licence du modèle choisi,
  réseau `backend` sans sortie, lecture seule, utilisateur non root, GPU réservé.
- Le micro n'est autorisé que pour l'application (`Permissions-Policy`), jamais
  dans les artifacts.

## 27. Routage des modèles (service de décision)

- Démarrer : `docker compose -f compose.yaml -f compose.prod.yaml --profile decision up -d decision`,
  puis côté API `DECISION_SOCKET=/run/decision/decision.sock` et redémarrer l'API.
  Sans service : le routage marche quand même, à l'heuristique seule.
- Activer : Administration › Modèles et quotas › Routage automatique,
  choisir le modèle rapide et le puissant (fournisseurs autorisés seulement).
- Vérifier : les journaux de l'API montrent `model routed` avec `source: engine`
  (le service a répondu) ou `heuristic` (repli). Jamais le texte de la question.
- Changer de révision du modèle : nouvelle révision et empreintes dans le
  `Dockerfile` et `fetch_model.py`, puis la CI rejoue le jeu tenu à l'écart
  (`decision_test.py`) ; en dessous de 21/24, ne pas déployer. Changer la
  formulation de la question (`ROUTING_QUESTION`) oblige à remesurer le seuil.
- Atelier (Administration › Modèles et quotas › Entraîner le décideur) : il faut au
  moins 5 exemples de chaque sorte en entraînement ET en test. « Revenir à la
  base » désactive la tête entraînée (les autres instances suivent sous 60 s).
  Une nouvelle révision du modèle Laya rend les têtes existantes inutilisables :
  le routage repasse à l'heuristique ; réentraîner.

## 31. Connecteurs et import de compétences

- Barre latérale › Connecteurs. Membres : les connecteurs prêts ; une fiche par
  connecteur avec « Se connecter à … » / « Déconnecter … ». Administrateurs :
  onglets « Ajoutés » et « Catalogue » ; la fiche montre les étapes (Ajouté →
  Connexion si OAuth → Outils → Prêt) et une seule action à la fois :
  - OAuth : « Ajouter et se connecter » enchaîne l'ajout et la connexion ; au
    retour, la fiche s'ouvre sur le choix des outils ;
  - choix des outils : « Lecture seule (recommandé) » (outils que l'éditeur
    annonce en lecture), « Lecture et écriture », ou « Personnalisé » (outil par
    outil, droit lecture/écriture, détail des paramètres). L'annonce « lecture »
    de l'éditeur est un conseil : vérifier en mode personnalisé en cas de doute ;
  - ensuite : « Modifier les outils », interrupteur « Activé pour
    l'organisation », « Supprimer » (deux clics).
- Puce « À terminer » : outils pas encore choisis ; « À connecter » : connexion
  OAuth manquante pour l'utilisateur courant.
- Avertissement « annoncé en lecture mais au nom de modification » : l'éditeur
  déclare l'outil en lecture alors que son nom dit le contraire. Il est laissé
  hors du mode « Lecture seule » ; ne l'approuver qu'en écriture, après lecture
  de sa description.
- Accord demandé sur un appel web après la lecture d'un connecteur : normal
  (règle de deux). Les données lues dans un connecteur peuvent y retourner
  librement ; vers l'extérieur, l'utilisateur voit ce qui sort et décide.
- « Le service ne répond pas » (`http_error`, `timeout`, `network`,
  `protocol_error`) : adresse fausse ou domaine absent de `mcp-domains.txt`.
- Ajout depuis le catalogue : si l'éditeur ne permet pas l'enregistrement
  automatique (`oauth_registration_required`), créer une application OAuth chez
  lui avec pour adresse de retour celle de Snowfall (`…/mcp/callback`), puis
  saisir son identifiant. Google Workspace : programme de préversion et
  application « AI-powered agent » dans Google Cloud. Microsoft 365 : identifiant
  du tenant Entra, Agent 365.
- Une adresse marquée « à vérifier » vient d'un annuaire : la lecture des outils
  confirme qu'elle répond avant toute activation.
- Compétences › Importer (.zip) : format Anthropic ; scripts Python gardés,
  autres langages (sh, js…) mis de côté.
- Dépendances : zod 4.6.6 et ip-address 10.7.4 appliqués ; fastify 5.12.6 et
  mermaid 12.2.0 (katex 0.18.10) appliqués le 27 octobre, versions désormais
  épinglées exactement. Reste (règle des 14 jours) : fast-uri 3.1.9 / 4.2.3 le
  2 novembre (vient de fastify : par `overrides`). Ne pas lancer
  `npm audit fix --force` (versions trop récentes, majeures possibles).
- Après une mise à jour de Mermaid : `artifact-csp.spec.ts` rend un diagramme
  sous la CSP de production du cadre (aucune violation, aucune requête).

## 32. API publique (/v1) et clés d'API

- Migrations `api_keys` et `api_keys_enforcement` : `npm run db:migrate` (droits
  réappliqués, dont `snowfall_api_key_lookup`), puis redémarrer l'API. Référence
  pour les intégrateurs : `docs/api/README.md`.
- Création : Administration › Outils et intégrations › Clés d'API
  (administrateurs). La clé n'est montrée qu'une fois.
- Rotation : créer une nouvelle clé, la déployer chez l'intégrateur, puis
  révoquer l'ancienne.
- Clé fuitée : la révoquer (effet immédiat), puis relire l'audit `api.request`
  (`target_id` = identifiant de la clé) pour voir ce qui a été demandé.
- Surveillance : une rafale d'`api.auth_failed` signale un essai de clés ; le
  préfixe dans l'événement permet de reconnaître une vraie clé mal configurée.
- Un administrateur rétrogradé ou parti : ses clés cessent de fonctionner. Il
  faut en recréer au nom d'un administrateur actuel.

## 33. Provisionnement SCIM

- Migrations `scim` et `scim_enforcement` (comptes SCIM, type de clé, nouvelle
  règle d'entrée à la connexion) : `npm run db:migrate`, puis redémarrer l'API.
  Guide de mise en place (Entra ID, Okta) : `docs/api/SCIM.md`.
- Attention : dès qu'une clé SCIM existe, l'entrée par le seul SSO est fermée.
  Faire pousser les comptes par l'annuaire AVANT de compter sur le SCIM, sinon
  les nouveaux arrivants ne pourront pas entrer.
- Retrait en échec (`scim.deprovision`, outcome failure) : un propriétaire ou le
  créateur de la clé ne se retire pas par le SCIM. Le traiter à la main
  (Administration › Membres et accès), puis relancer la synchronisation de l'annuaire.
- Rotation de la clé SCIM : créer une nouvelle clé, la mettre dans l'annuaire,
  tester la connexion, puis révoquer l'ancienne.

## 34. Catalogue d'agents

- Aucune migration. Le catalogue est un dossier de données (`apps/api/catalog/`,
  voir son README) copié dans l'image de l'API ; il est validé au démarrage.
- Mesurer après toute modification d'un modèle :
  `npm run agent:eval -w @snowfall/api -- --model <fournisseur:modèle> --template <id|all> --repeat 3`.
  Lire les transcriptions des échecs avant de corriger : un échec peut venir du test.
  Une mesure complète (≈ 60 cas × 3) dépasse le quota journalier d'une clé gratuite :
  mesurer un agent à la fois (`--template <id>`), jamais deux mesures en parallèle sur
  la même clé. Le rapport nomme le quota dépassé (Gemini : `…PerMinute…` ou `…PerDay…`) ;
  quota du jour, ou trois cas de suite bloqués : le banc s'arrête (code de sortie 3,
  pour arrêter une boucle de mesures : `… || break`).
- Agents qui exécutent du code (Analyste de données) : ajouter `--sandbox`. Le banc
  construit l'image du bac à sable et la lance durcie dans des conteneurs jetables
  (`snowfall-eval-sandbox-*`), supprimés à la fin. Sans `--sandbox`, ces cas sont
  des erreurs techniques, jamais des échecs.
- Un agent installé est une copie : modifier le modèle ne change pas les agents
  déjà installés (réinstaller, ou modifier dans le studio).
- Contenu juridique (RH, contrats, RGPD) : à relire par l'organisation avant
  usage ; dater la relecture.

## 35. Administration et pilotage

- Migration `admin_overview` (`npm run db:migrate`) : table de comptage
  `member_activity`, trigger sur `messages`, fonction `snowfall_admin_overview`
  (droits appliqués par `db-grants`). L'historique des 400 derniers jours est
  repris à la migration (les anciens imports y sont comptés).
- Accès : barre latérale › Administration (propriétaires et administrateurs).
  Les Paramètres ne gardent que « Mon compte ».
- Pilotage vide alors que l'organisation travaille : vérifier que le trigger
  existe (`\dS messages` côté propriétaire) et que la migration est passée.
- Refus : audit `admin.overview` (outcome `denied`) — rôle périmé dans le
  jeton ou tentative d'un membre.
- Données : totaux seulement ; ne jamais ajouter de vue par personne sans
  analyse d'impact et information du CSE (surveillance des salariés).

## 36. Titres et conversations vides

- Aucune migration. Le titre vient du modèle de la conversation pendant la
  réponse (8 s au plus) ; en cas d'échec (quota, panne), le début de la demande
  reste comme titre, sans erreur pour l'utilisateur (log « Titre de la
  conversation impossible »).
- Une conversation ouverte sans message n'apparaît pas dans l'historique et
  s'efface après 24 h (`EMPTY_CONVERSATION_HOURS`), à l'affichage suivant de
  l'historique de son auteur.

## 37. Identité de l'organisation (logo, couleur)

- Migrations `branding` et `branding_enforcement` (`npm run db:migrate`).
- Administration › Identité (administrateurs) : importer un logo (PNG/JPEG,
  redimensionné dans le navigateur), revenir au logo Snowfall, couleur de
  l'interface (le logo par défaut la suit).
- Après toute modification d'une feuille de style : `npm run theme -w
  @snowfall/web` régénère le thème clair ET `theme-accent.css` (la couleur de
  l'interface) ; `npm test` échoue si l'un des deux est périmé. Audit : `branding.logo_update`, `branding.logo_delete`,
  `branding.color_update` (refus : outcome `denied`).
- Logo refusé : 415 (pas PNG/JPEG, ou dimensions hors 16–1 024 px), 413 (plus de
  512 Ko), 422 (antivirus).
- La page de connexion Keycloak garde le logo Snowfall (affichée avant que
  l'organisation soit connue) : thème `infra/keycloak/themes/snowfall`.

## 38. Administration › Sécurité (journal, conservation)

- Migrations `security_center` et `security_center_enforcement`
  (`npm run db:migrate`) : table `organization_retention`, file
  `conversation_activity` (reprise de l'existant à la migration), fonctions
  `snowfall_retention_expired()` et `snowfall_audit_log(…)`.
- Journal : Administration › Sécurité. Export CSV de 5 000 lignes au plus ;
  pour davantage (contrôle, enquête), interroger `audit_events` avec le compte
  de migration, ou utiliser la copie SIEM.
- Conservation : la purge tourne avec la reprise des runs ; 200 conversations
  par passage. Audit : `security.retention_update`, puis `conversation.purge`
  (raison `retention`) pour chaque conversation effacée. Effacement définitif
  (messages, fichiers, partages) : prévenir les membres avant d'activer une
  durée courte.

## 39. Correctifs du 31 octobre (conservation, pilotage)

- Migration `schedules_retention` (`npm run db:migrate`) : la file
  `agent_schedule_queue` porte la conversation de chaque tâche ;
  `snowfall_retention_expired()` épargne ces conversations tant que la tâche
  existe (supprimer la tâche les remet sous la règle commune).
- Pilotage : les messages des tâches planifiées et de l'API publique ne
  comptent plus comme activité (pas de reprise de l'historique : les jours
  passés gardent leur compte).

## 40. Activité des réponses et icônes des sites

- Migration `message_activity` (`npm run db:migrate`) : colonne chiffrée
  `messages.activity`. Les réponses d'avant n'ont pas d'activité (normal).
- Icônes : `GET /api/favicons/<domaine>`, récupérées par le proxy de sortie
  comme les liens de la base (domaines autorisés de l'organisation compris).
  Un site sans icône affiche son initiale ; 404 gardé une journée en cache.
- Rotation des clés : la colonne est couverte ; le test de couverture échoue
  si une future colonne chiffrée est oubliée.

## 56. Contrôle avant mise en production

- Sur le serveur, depuis le dépôt : `npm run prod:preflight -w apps/api`
  (ou `-- chemin/.env`). Lecture seule ; affiche le nom des problèmes, jamais
  la valeur d'un secret. Code de sortie 1 tant qu'une ligne `BLOQUE` reste.
- Bloquant : `NODE_ENV`, secrets faibles / copiés de `.env.example` /
  réutilisés, clé maîtresse, base sans `sslmode=verify-full`, KMS hors AppRole,
  adresses publiques non HTTPS ou locales, garde-fous désactivés
  (`ANTIVIRUS=off`, `SANDBOX_REQUIRE_GVISOR=false`, `RATE_LIMIT_MAX`), fichiers
  de `infra/secrets` absents, sauvegarde sans copie hors site ou sans ses deux
  clés age, `infra/tls/ca.key` restée sur le serveur, certificat expiré, gVisor
  absent.
- Avertissement seulement : certificat qui expire dans moins de 30 jours,
  Docker injoignable (gVisor non vérifié), pas de SIEM (journal non ancré).
- Complète les refus de démarrage de l'API (`config.ts`) : elle ne voit ni les
  fichiers, ni l'hôte, ni `.env.example`.
- À relancer après chaque changement de configuration, et à garder comme
  preuve (sortie « Prêt pour la production »).

## 55. Banc de charge (capacité d'une instance)

- `scripts/load-test.sh` : base jetable migrée, faux modèle compatible OpenAI
  (`scripts/load/fake-llm.mjs`, 200 ms par défaut), la VRAIE API (environnement
  propre au banc, jamais le `.env` du poste), 150 membres avec chacun son agent
  et sa clé d'API, puis k6 (`scripts/load/scenario.js`) par l'API publique.
  Réglages : `LOAD_PEAK` (questions/s au pic, 40), `LOAD_CLIENTS` (150),
  `LLM_DELAY_MS`, `DATABASE_POOL_MAX` ; `LOAD_PROFILE_OUT=<fichier.cpuprofile>`
  enregistre un profil CPU de l'API (`node scripts/load/analyse-profile.mjs`).
- Seuils : moins de 1 % d'erreurs, p95 sous 2 s. Le banc échoue sinon.
- `RATE_LIMIT_MAX` (limite globale par IP) n'existe que pour le banc : l'API
  refuse de démarrer en production si elle est définie.
- Mesure du 20 novembre 2026 (poste Windows de développement, UNE instance,
  `tsx`, journaux dans un fichier) : **15 questions/s tenues** (p95 499 ms, dont
  200 ms de faux modèle, 0 erreur) ; à 16/s le fil d'exécution de Node sature
  (environ 60 ms de CPU par question) et l'attente s'allonge (p95 10,6 s à 40/s,
  toujours 0 erreur). La base reste presque oisive, aucune attente de verrou (la
  chaîne d'audit n'est pas le goulot). Un pool de 30 connexions n'aide pas : le
  défaut (10) suffit. Pour monter : plusieurs instances de l'API (Redis requis
  pour des limites de débit communes), à remesurer sur la cible Linux.
- Limite métier constatée : 20 messages par minute **par utilisateur**, y compris
  par l'API publique (toutes les clés d'une personne partagent ce plafond).

## 54. Exercice de reprise après sinistre complet

- `scripts/dr-drill.sh` enchaîne, dans l'ordre d'une vraie reprise : KMS
  (`kms-drill.sh`), base depuis la sauvegarde (`restore-drill.sh`), base à un
  instant précis et réplique (`pitr-drill.sh`), TLS interne (`tls-drill.sh`).
  Rapport Markdown (`DR_REPORT`) : résultat, temps de reprise de chaque étape et
  leur somme. Tourne en CI (job `operations`, rapport en artefact 90 jours).
- Ordre en cas de sinistre réel : 1. machines et réseau ; 2. KMS (§ 52) ;
  3. base (§ 50 pour un instant précis, sinon § 13) ; 4. `npm run db:setup` puis
  `npm run db:migrate` ; 5. certificats internes (§ 51, depuis le coffre) ;
  6. `docker compose up -d` ; 7. `npm run audit:verify` (§ 53) et comparer
  l'empreinte de tête aux dernières lignes `audit_chain_ok` reçues par Loki.
- Mesure du 20 novembre 2026 : **40 s** de restauration cumulée (KMS 26 s, base
  10 s, instant précis 4 s) sur des données d'exercice ; hors provisionnement, et
  la restauration de la base croît avec sa taille.

## 53. Chaîne d'intégrité du journal d'audit

- Chaque événement reçoit, **dans la base** (déclencheur, pas l'application), un
  numéro (`seq`), l'empreinte du précédent (`prev_hash`) et la sienne (`hash`,
  SHA-256 du contenu canonique). Le rôle applicatif ne peut ni choisir ces
  valeurs, ni relire le contenu, ni modifier quoi que ce soit.
- Vérification : `npm run audit:verify` (compte de migration) → `ok`, ou la liste
  des événements modifiés (`tampered`), de la chaîne rompue (`broken`) ou de la
  fin tronquée (`truncated`). Le service `backup` la refait chaque nuit et écrit
  `audit_chain_ok seq=… head=…` dans les journaux : cette empreinte, conservée
  hors de la base (Loki, SIEM), prouve plus tard que l'historique n'a pas été
  réécrit en entier. Alerte `ChaineAuditRompue` sinon.
- Purge (§ 6) : par numéro, jamais au milieu de la chaîne ; le premier événement
  conservé garde l'empreinte de son prédécesseur purgé (vérifiable avec l'archive).
- Migration `audit_chain` : calcule la chaîne des événements existants.

## 52. Sauvegarde du KMS (OpenBao interne)

- Sans le KMS, toutes les données (et les sauvegardes) sont illisibles : il est
  sauvegardé chaque nuit par le service `backup` (`infra/backup/kms-snapshot.sh`).
- Préparation : `infra/openbao/bootstrap.sh` crée la politique
  `snowfall-snapshot` (lecture de l'instantané seulement) et l'AppRole
  `snowfall-backup` (jeton de 15 min, limité au réseau interne), et écrit
  `backup_role_id` et `backup_secret_id` : les copier dans
  `infra/secrets/kms_backup_role_id` et `kms_backup_secret_id`, puis les effacer
  du dossier de sortie. Définir `KMS_SNAPSHOT_ADDR=https://openbao:8200`.
  KMS externe (Vault d'entreprise) : laisser `KMS_SNAPSHOT_ADDR` vide et les deux
  fichiers vides ; sa sauvegarde relève de son exploitant.
- **Volume d'OpenBao** : le stockage raft est maintenant dans `/openbao/file`
  (`/openbao/data` n'existe pas dans l'image : le volume appartenait à root et
  OpenBao ne pouvait pas écrire, trouvé par l'exercice). Installation existante :
  arrêter OpenBao, copier le contenu de l'ancien volume dans le nouveau chemin.
- Restauration (exercée par `scripts/kms-drill.sh`) : OpenBao neuf, initialisé,
  puis `bao operator raft snapshot restore -force <instantané>` et descellement
  avec les **clés de descellement d'origine** (au coffre). Une rotation de la clé
  Transit postérieure au dernier instantané serait perdue : lancer une sauvegarde
  complète (KMS compris) juste après chaque rotation :
  `docker compose -f compose.yaml -f compose.prod.yaml run --rm -e BACKUP_RUN_ONCE=true backup`.
- Le certificat d'OpenBao porte `IP:127.0.0.1` (commandes `bao` lancées dans le
  conteneur).

## 51. TLS entre les services internes

- `scripts/internal-tls.sh` crée l'autorité interne (`infra/tls/ca.crt`, EC P-256)
  et un certificat par service : `api`, `openbao`, `postgres` (`db`, `db-replica`),
  et les mandataires `searxng`, `embeddings`, `reranker`, `clamav`. Il ne remplace
  jamais un fichier existant (supprimer pour renouveler, 825 jours).
- **`infra/tls/ca.key` va au coffre** dès la fin du script : elle ne sert qu'à
  émettre. Clés privées en `0600`, lisibles par l'utilisateur du service.
- TLS 1.3 seulement. nginx → API (`proxy_ssl_verify`), Prometheus → API,
  Keycloak → API (déconnexion back-channel), API → PostgreSQL (`hostssl` seulement
  dans `infra/postgres/pg_hba.conf`), réplique → base, API → ClamAV, SearXNG,
  TEI. Les services sans TLS natif écoutent sur `127.0.0.1` et un mandataire nginx
  (`infra/tls-proxy`, même interface réseau) publie le port 8443.
- Exercice : `scripts/tls-drill.sh` (port en clair fermé, TLS 1.2 et autorité
  inconnue refusés).

## 50. Restauration à un instant précis (PITR) et réplique

- Image `infra/postgres` (à construire : `docker compose -f compose.yaml -f compose.prod.yaml build db`) :
  chaque journal (WAL) est chiffré par age **sur la base elle-même** avant d'être
  archivé (`archive-wal.sh`, au plus toutes les 60 s) ; le service `backup` les
  copie hors site toutes les 5 min (`WAL_SHIP_SECONDS`) et fait chaque nuit une
  sauvegarde physique chiffrée (`base.tar.age`, désactivable par
  `BACKUP_PHYSICAL=false`) en plus du dump logique. RPO : 5 min.
- Réplique en lecture seule (`db-replica`) : `REPLICA_DB_PASSWORD` dans `.env`,
  `npm run db:setup` (crée le rôle `snowfall_replica` et le slot), puis le secret
  `infra/secrets/replica_pgpass` : `db:5432:replication:snowfall_replica:<mot de passe>`.
  Le rôle `snowfall_backup` reçoit `REPLICATION` (sauvegarde physique).
- **Promotion** (base principale perdue) : `docker compose exec -u postgres db-replica pg_ctl promote -D /var/lib/postgresql/data`,
  puis pointer `DATABASE_*_URL` sur `db-replica` et reconstruire une réplique.
- **Restauration à l'instant T** (exercée par `scripts/pitr-drill.sh`) : volume
  vide ; `age --decrypt … base.tar.age | tar -x` ; ajouter à `postgresql.auto.conf`
  `restore_command = 'age --decrypt --identity <clé> --output %p /wal/%f.age'`,
  `recovery_target_time = '<T>'`, `recovery_target_action = 'promote'` ;
  `touch recovery.signal` ; démarrer et attendre `pg_is_in_recovery() = false`.

## 49. Clés d'API des fournisseurs (panneau Modèles)

- Migration `model_keys` (`npm run db:migrate`) : tables `organization_model_keys`
  et `user_model_keys` (chiffrées, RLS forcée), colonne `personal_key_providers`
  des réglages. Droits de l'application posés par `db:migrate` (script des droits).
- Les clés du fichier `.env` restent la base (plateforme). Une clé saisie par un
  administrateur les remplace pour son organisation ; rien à redémarrer.
- Clés personnelles : désactivées par défaut ; un administrateur les autorise par
  fournisseur dans la fiche du fournisseur (panneau Modèles). Audit :
  `security.personal_keys_policy`, `model_key.organization_set|_remove`,
  `model_key.personal_set|_remove` (jamais la clé ni ses derniers caractères).
- Une clé changée sert au plus 5 s après sur les autres instances de l'API (cache).
- Clé compromise : la retirer dans le panneau (effet immédiat), puis la révoquer
  chez le fournisseur. Rotation des clés de chiffrement : les deux tables sont couvertes.
- Limite : les embeddings des bases de connaissances utilisent toujours les clés
  de la plateforme.
- Aperçu des documents produits : il faut les profils `code` (bac à sable) ET
  `ocr` (en développement, `code`), et **reconstruire l'image OCR** (nouveau
  point `/render`) : `docker compose --profile code up -d --build ocr`. Sans
  eux, le panneau affiche « Aperçu indisponible » ; le téléchargement reste.
- Recherche web en développement : Brave et Wikipédia limitent vite un poste
  (« too many requests ») ; Bing, roue de secours de `settings.dev.yml`, renvoie
  parfois n'importe quoi pour un nom rare. Les résultats sans aucun terme de la
  recherche sont désormais écartés. Un moteur qui refuse est réessayé une fois
  (`retries: 1`) ; si rien ne revient parce que des moteurs n'ont pas répondu,
  Snowfall réessaie une fois puis dit à l'agent « recherche indisponible » (jamais
  « aucun résultat », qui lui ferait conclure que l'information n'existe pas).
- Contrôle de fidélité : migration `generated_file_review` (colonne `review` de
  `generated_files`, chiffrée, couverte par la rotation). Les nombres à vérifier
  s'affichent sous la carte du fichier ; les fichiers produits avant la migration
  n'en ont pas.
- Limite d'envoi de nginx : 26 Mo (`client_max_body_size`) ; chaque route garde
  sa limite côté API (25 Mo bases et import, 10 Mo pièces jointes, 1 Mo par défaut).
- Fournisseurs personnalisés (« Nouveau fournisseur », administrateurs) : migration
  `custom_providers` (table `organization_model_providers`, chiffrée, RLS forcée ;
  « custom » ajouté à la liste blanche des organisations). En production, ouvrir le
  domaine du serveur dans le proxy de sortie (`infra/egress/allowed-domains.txt`),
  sinon l'ajout répond « Le serveur n'a pas répondu ». Audit :
  `model_provider.create` (nom, hôte, nombre de modèles ; jamais la clé),
  `model_provider.remove`. Retirer « Personnalisé » de la liste blanche coupe tous
  les fournisseurs personnalisés de l'organisation.

## 48. Maquettes et contrôle de fidélité

- Maquettes : `/artifact/prototype.html` (généré au build, kit intégré) est servi
  par la règle nginx existante `location /artifact/` (mêmes en-têtes, même CSP).
  Rien à configurer. Pendant la génération, la carte affiche « Création en
  cours » et ne s'ouvre pas ; le panneau s'ouvre à la fin. Icônes du kit et
  liste de la consigne (`system-prompt.ts`) : gardées d'accord par un test.
- Contrôle de fidélité : automatique sur les documents Office produits par le
  code ; « chiffres à vérifier » dans l'activité de la réponse. Mesure :
  `npm run agent:eval -- --model … --only studio-presentation,studio-rapport,studio-classeur --sandbox`
  (contrôle « document fidèle »).
- Gemini : une réponse coupée par le fournisseur apparaît maintenant comme
  « fournisseur indisponible » (métrique `rate_limited`/`error` du run) au lieu
  d'une réponse incomplète.

## 47. Photos des bases et des connecteurs

- Migration `icons` (`npm run db:migrate`) : colonne `icon` chiffrée sur
  `knowledge_bases` et `mcp_servers`, contrainte de format chiffré.
- Rien à configurer. Rotation des clés : les deux colonnes sont couvertes.
- Une photo refusée (format, poids) : erreur 400 sans détail ; l'audit garde
  `knowledge.base_update` ou `mcp.server_icon` avec `icon: set|removed`.

## 46. Studio de documents

- Image du bac à sable reconstruite (LibreOffice sans interface, polices,
  bibliothèques Office : environ 1,3 Go) : `docker compose up -d --build sandbox`
  en dev ; en production, nouvelle image signée. **Nouveau tmpfs** du service
  `sandbox` : `/var/tmp` (mode 1733), déjà dans `compose.yaml` et
  `compose.prod.yaml`.
- Migration `generated_office_files` (`npm run db:migrate`) : .docx et .pptx
  admis parmi les fichiers produits.
- Vérifier : `scripts/sandbox-docs.sh` (chaque format, conversion en PDF,
  modèles, modèle corrompu) puis `scripts/sandbox-attack.sh` (28 contrôles).
  Avec gVisor : `SANDBOX_RUNTIME=runsc scripts/sandbox-docs.sh`.
- Délai d'une exécution de code : 60 s (conversion en PDF comprise).
- Mesurer avec un vrai modèle : `npm run agent:eval -- --model google:<modèle>
  --only studio-presentation,studio-rapport,studio-classeur --sandbox --keep-files <dossier>`
  (documents et leur rendu PDF gardés pour être regardés ; une mesure à la fois).
- Un fichier Office refusé (macro, lien sortant…) est signalé au modèle
  (« Fichiers refusés ») ; rien n'est stocké.

## 45. Exploitation prouvée (lot 3)

- **Tests des alertes** : `scripts/monitoring-test.sh` (CI) — syntaxe et tests
  unitaires des alertes Prometheus (`alerts.test.yml` : chaque alerte se
  déclenche au bon moment, pas avant, et se tait sous son seuil),
  configuration d'Alertmanager et de Loki. `loki -verify-config` ne lit pas
  les règles : elles sont prouvées par l'exercice d'alerte.
- **Exercice d'alerte** : `scripts/alert-drill.sh` (CI) — réseau jetable, vraies
  règles et vraie configuration ; panne de l'API et sauvegarde échouée
  simulées → e-mail reçu ; délai mesuré par alerte.
- **Exercice de restauration** : `scripts/restore-drill.sh` (CI) — données
  chiffrées de référence, sauvegarde par le vrai service, test de restauration,
  restauration réelle selon le § 13, relecture par l'application (RLS active,
  contenu déchiffré identique), illisible avec une autre clé maître ; RTO mesuré.
- **Nouvelles alertes** : `SnowfallBudgetAtteint`, `SnowfallOutilsPlafonnes`,
  `SnowfallReponsesInterrompues`, `SnowfallInjectionsSuspectees` ;
  journaux : `RestaurationEchouee`, `TestRestaurationManquant` (30 jours :
  durée de conservation des journaux).
- **Incident** : [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) (rôles, gravité,
  fiches réflexes, notification CNIL sous 72 h, exercices) ; preuves datées :
  [PREUVES.md](PREUVES.md).

## 44. Coûts et limites (lot 4)

- Migration `cost_controls` (`npm run db:migrate`) : jetons comptés **par
  modèle** (la consommation d'avant reste comptée, modèle « non précisé », au
  tarif par défaut du fournisseur), tarifs, budgets, plafonds par membre et
  par réponse.
- **Administration › Coûts** : dépenses du mois par modèle et par outil ;
  tarifs en € par million de jetons (par modèle, ou par défaut d'un
  fournisseur) et € par appel d'outil ; aucun tarif intégré (ils changent
  souvent) ; un modèle externe sans tarif est signalé, jamais compté au hasard ;
  modèles locaux gratuits. Tarifs appliqués à tout le mois (calcul à la
  lecture).
- **Budgets** mensuels en euros (organisation, chaque membre), jetons et outils
  compris : vérifiés avant chaque réponse ET avant chaque appel d'outil compté.
  Refus : 429 `budget_exceeded` / `member_budget_exceeded`, audit `quota.denied`
  ou `quota.tool_exceeded` (`scope`), alerte `SnowfallBudgetAtteint`.
- **Plafonds par membre** des appels d'outils, en plus de ceux de l'organisation.
- **Par réponse** : jetons et durée au plus, jamais au-delà de
  `AGENT_MAX_TOKENS` et `AGENT_MAX_SECONDS` de la plateforme.
- Un membre voit ses dépenses et son budget (Paramètres › Consommation),
  jamais les euros de l'organisation.

## 43. Documents composés par l'agent, recherche web en dev

- Bac à sable : fpdf2 ajouté, image à reconstruire (`docker compose up -d --build sandbox`
  en dev ; en production, nouvelle image signée puis redéploiement). Vérifier :
  `scripts/sandbox-attack.sh` (27 contrôles bloqués).
- Une image créée s'appelle `image-1.png`, `image-2.png`… ; `run_code` la reprend
  par ce nom (« files »). Les images des réponses d'avant le 1er novembre
  s'appellent toutes `image.png` : la plus récente l'emporte.
- Recherche web vide en dev : SearXNG **suspend** un moteur qui refuse (par
  défaut 1 h, 24 h pour un CAPTCHA). Symptôme : recherches de 0,1 s, « Aucun
  résultat ». Diagnostic :
  `curl "http://127.0.0.1:8888/search?q=test&format=json"` → `unresponsive_engines`.
  En dev, suspensions courtes et moteurs supplémentaires (Bing, Mojeek,
  Startpage) dans `infra/searxng/settings.dev.yml` ; `docker restart snowfall-searxng`
  lève une suspension. En production (`settings.yml`, sortie par Squid), un
  moteur ajouté doit aussi être autorisé dans la liste du proxy.

## 42. Bibliothèque de connaissances

- Migrations `knowledge_library`, `knowledge_library_backfill`,
  `knowledge_library_final`, `knowledge_library_enforcement`
  (`npm run db:migrate`, droits réappliqués). Chaque base d'agent ou de projet
  devient une base de la bibliothèque, avec son auteur (celui de l'agent, ou le
  propriétaire du projet), rattachée à son agent ou projet. Nom affiché :
  « Documents de … » tant qu'on ne la renomme pas.
- Changements visibles :
  - les documents d'un agent **privé** ne sont plus lisibles des autres membres ;
  - supprimer un agent garde ses bases (dans la bibliothèque de leur auteur) ;
  - rattacher une base à un agent demande de pouvoir modifier la base.
- Essai de migration : base jetable migrée jusqu'au 31 octobre, données à
  l'ancien format (base d'agent partagé, base de projet), puis les quatre
  migrations : bases, auteurs, rattachements, documents et passages intacts ;
  lecture vérifiée sous le rôle applicatif.
- Audit : `knowledge.base_create|update|delete`, `knowledge.folder_create|update|delete`,
  `knowledge.link_update` (refus compris), `access.update` (type `knowledge_base`).

## 41. Poste de développement : toutes les fonctions en local

- Recherche web : `docker compose --profile web-search up -d searxng`
  (`127.0.0.1:8888`, `infra/searxng/settings.dev.yml`, sortie directe), puis
  `WEB_SEARCH_URL=http://127.0.0.1:8888` et `SEARXNG_SECRET` dans `.env`.
- Interpréteur de code et OCR : `docker compose --profile code up -d --build`.
  Les services restent sans réseau ; le conteneur `socket-bridge` (socat)
  expose leurs sockets sur `127.0.0.1:7811` (code) et `7812` (OCR), car
  Docker Desktop ne partage pas les sockets Unix avec Windows. Dans `.env` :
  `SANDBOX_SOCKET=tcp://127.0.0.1:7811`, `OCR_SOCKET=tcp://127.0.0.1:7812`.
  L'API refuse `tcp://` en production, et toute adresse hors boucle locale.
  Sous Docker Desktop : runtime `runc` (pas de gVisor), isolation moindre,
  réservée au développement.
- Décision locale (~2,5 Go) : `docker compose --profile decision up -d --build`,
  puis `DECISION_SOCKET=tcp://127.0.0.1:7813`.
- Antivirus : `docker compose --profile antivirus up -d clamav`, puis
  `ANTIVIRUS=clamav`, `CLAMAV_HOST=localhost`.
- Modèle local et embeddings : Ollama natif (GPU), `ollama pull qwen3:8b` et
  `ollama pull bge-m3`, puis `LOCAL_LLM_BASE_URL=http://127.0.0.1:11434/v1`,
  `LOCAL_LLM_TOOLS=true`, `LOCAL_EMBEDDING_MODEL=bge-m3`. Production : vLLM
  (débit multi-utilisateurs), même variable.
- Voix : `docker compose --profile voice up -d speaches` (GPU, ~9 Go), puis
  télécharger les modèles une fois : `POST /v1/models/deepdml/faster-whisper-large-v3-turbo-ct2`
  et `POST /v1/models/speaches-ai/Kokoro-82M-v1.0-ONNX` ; `.env` : `STT_URL`,
  `TTS_URL` (`http://127.0.0.1:8000`), `STT_MODEL`, `TTS_MODEL`,
  `TTS_VOICE=ff_siwis` (voix française).
- Images : `docker compose --profile images up -d localai` (GPU), puis une
  fois `POST http://127.0.0.1:8090/models/apply {"id":"localai@sd-3.5-medium-ggml"}`
  (~5 Go ; licence Stability Community : gratuite sous 1 M$ de CA annuel) ;
  `.env` : `IMAGE_URL=http://127.0.0.1:8090`, `IMAGE_MODEL=sd-3.5-medium-ggml`.
  Sur une RTX 3060 : ~20 s en 512×512, ~55 s en 1024×1024 (format demandé par
  Snowfall) ; l'outil a son propre délai (185 s), le délai commun des outils
  (30 s) le coupait.
- Place disque : prévoir ~35 Go pour l'ensemble.

## 30. Compétences des agents

- Migrations : `skills`, `skills_enforcement` (`npm run db:migrate`, droits
  réappliqués), puis redémarrer l'API.
- Barre latérale › Compétences : créer, ajouter des fichiers, partager ; studio
  de l'agent › Compétences : les confier (10 au plus).
- Une compétence confidentielle impose un modèle local à l'agent ; elle n'est
  jamais proposée à un modèle externe.
- Suivi : `skill.create|update|delete|file_add|file_remove` (version,
  confidentialité ; jamais de contenu), étapes `use_skill` / `read_skill_file`
  dans les traces. Après une modification de compétence partagée, relire
  l'historique des versions si un agent change de comportement.
- Après ajout ou changement d'outils : relancer l'éval des agents
  (`npm run agent:eval`).
- Migrations `skill_originals` et `skill_originals_enforcement` (colonne chiffrée
  des modèles binaires) : `npm run db:migrate` (droits réappliqués), puis
  reconstruire l'image du bac à sable et redémarrer l'API.
- Modèles (DOCX, XLSX, PDF, PNG, JPEG, 2 Mio au plus) : marqués « modèle » dans la
  bibliothèque ; copiés à côté des scripts, jamais envoyés au modèle.
- Pièces jointes d'une conversation : un script les reçoit par leur nom, dans
  `inputs/` (5 au plus), seulement celles de la conversation en cours.
- Scripts (`.py`) : exécutés par l'outil `run_skill_script`, dans le bac à
  sable, seulement si l'agent a « Exécuter du code » (sinon le studio le
  signale). Ils comptent dans le quota « code » de l'organisation. Après une
  modification du bac à sable : `scripts/sandbox-attack.sh` (27 contrôles,
  dont 12 sur les scripts de compétence) ; en production, gVisor exigé.

## 29. Parité LibreChat (phase 1)

- Migrations à appliquer (`npm run db:migrate`, qui réapplique aussi les droits
  du rôle applicatif) : `message_author`, `preferences_theme_instructions`,
  `conversation_settings`, `continue_answer`, `sharing`, `sharing_enforcement`,
  `sharing_policies`. Puis redémarrer l'API.
- Changement de comportement : un **nouvel agent est privé** (son auteur et les
  administrateurs) ; le partager depuis son studio (« Accès »). Les agents
  existants et les prompts déjà partagés restent visibles de toute
  l'organisation (autorisation créée par la migration) ; la colonne
  `prompts.shared` disparaît.
- Groupes : Administration › Membres et accès › Groupes (administrateurs).
- Un membre retiré perd ses partages ; réinvité, il repart de zéro.
- Thème clair : généré depuis les feuilles de style. Après une modification de
  CSS : `npm run theme -w @snowfall/web` (sinon `npm test` échoue) ; retouches à
  la main dans `apps/web/src/theme-light-fixes.css` uniquement.
- Suivi : `access.update` (forme du partage), `group.*`, `conversation.fork`,
  `attachment.copy`, `message.continue`, `conversation.compare_denied` — jamais
  de contenu, de nom ni de destinataire.

## 28 quater. Pseudonymisation

- Option d'organisation (Modèles et quotas), désactivée par défaut ; tracée
  (`security.pseudonymize_policy`). Sans effet sur un modèle local.
- Avant de l'activer pour tous : mesurer l'effet sur la qualité,
  `npm run agent:eval -- --model <fournisseur:modèle> --out avec.json --pseudonymize`
  puis la même commande sans l'option, et comparer (`--baseline`).

## 28 ter. Parcours sur la vraie pile

- `npm run e2e:real` : monte une pile jetable (projet compose `snowfall-e2e`,
  ports 55480, 58080, 3101, 55173), génère ses secrets, n'utilise jamais le
  `.env` du dépôt (fichier d'environnement dédié via `SNOWFALL_ENV_FILE`), joue
  le parcours, puis démonte tout. `--keep` laisse la pile en place pour regarder.
- Aucun fournisseur d'IA n'est appelé (modèle local de développement) : aucun
  quota consommé, aucune donnée ne sort.

## 28 bis. Données sensibles

- Activé par défaut (Administration › Modèles et quotas › Protéger les données
  sensibles). Désactiver est tracé (`security.sensitive_policy`).
- Sans modèle local publié (fournisseur « local » autorisé et configuré), une
  donnée sensible bloque l'envoi : installer un modèle local avant d'ouvrir la
  plateforme à des services qui en manipulent (RH, paie, santé au travail).
- Suivi : `security.sensitive_detected` (catégories et action : `rerouted_local`,
  `kept_local`, `blocked`), jamais les valeurs.

## 28. Agents planifiés

- Le planificateur tourne dans chaque instance de l'API (chaque minute) ; une
  seule exécute une tâche donnée (bail de 20 minutes en base). Rien à démarrer.
- Une tâche échoue trois fois de suite : elle se met en pause (l'auteur la
  réactive). Audit : `agent.schedule_run` (statut, jamais le texte).
- L'en-tête `X-Snowfall-Internal` ne doit jamais traverser le proxy : vérifier
  qu'il est bien effacé (`infra/nginx/snowfall.conf`) après toute modification.

