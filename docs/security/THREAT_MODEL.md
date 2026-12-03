# Modèle de menaces — plateforme d'agents Snowfall

Statut : version 1, 17 octobre 2026. À revoir à chaque nouvel outil, nouveau
flux de données ou nouveau fournisseur.
Méthode : actifs → frontières de confiance → menaces (STRIDE) par composant →
mesures → risque résiduel → preuve. Les contrôles sont décrits dans
[SECURITY_BASELINE.md](SECURITY_BASELINE.md) §11.

## 1. Actifs

| Actif | Classification | Où |
|---|---|---|
| Conversations, pièces jointes, bases de connaissances | Confidentiel (parfois restreint : bases « confidentielles ») | PostgreSQL, chiffré par organisation |
| Clés (DEK par organisation, KEK du KMS), secrets de session | Restreint | OpenBao / Vault, fichiers secrets |
| Jetons des serveurs MCP (organisation et personnels OAuth) | Restreint | PostgreSQL, chiffré ; jetons personnels lisibles par leur seul titulaire |
| Identités et rôles | Confidentiel | Keycloak, `organization_members` |
| Traces des agents | Confidentiel (masqué) | Langfuse interne, 30 jours |
| Journal d'audit | Interne, intégrité critique | `audit_events` (append-only), SIEM |
| Disponibilité et budget (tokens, outils) | — | Quotas, limites par réponse |

## 2. Acteurs et frontières de confiance

```
 Utilisateur ──HTTPS──► nginx ──► API (BFF) ──► PostgreSQL (RLS) · KMS
   (navigateur)                     │
                                    ├──► Fournisseurs d'IA (externes)      ◄─ frontière : données qui sortent
                                    ├──► Proxy de sortie ──► Internet      ◄─ frontière : web, MCP, liens
                                    ├──► Bac à sable (socket, sans réseau) ◄─ frontière : code non fiable
                                    └──► Langfuse interne
 Contenu non fiable qui ENTRE dans le contexte du modèle : documents, pages web,
 résultats d'outils, réponses MCP, texte des autres membres (agents partagés).
```

| Acteur | Intention supposée |
|---|---|
| Membre malveillant d'une organisation | Lire les données d'un autre membre, d'une autre organisation, ou dépasser les quotas |
| Attaquant extérieur sans compte | Prendre une session, contourner l'authentification |
| Auteur d'un contenu piégé (document, page web, ticket relayé par MCP) | Détourner l'agent : faire écrire, faire sortir des données, faire mentir |
| Serveur MCP compromis ou malveillant | Changer ses outils après approbation, injecter des consignes, voler des données envoyées en arguments |
| Code généré par le modèle (sous influence) | S'échapper du bac à sable, attaquer le réseau, persister |
| Fournisseur d'IA | Conserver ou réutiliser les données envoyées (risque contractuel) |
| Administrateur de l'organisation (compte volé) | Ouvrir un outil dangereux, brancher un serveur MCP hostile |

## 3. Menaces par composant

Légende risque résiduel : **F** faible, **M** moyen, **É** élevé.

### 3.1 Identité, sessions, isolation

| Menace (STRIDE) | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Vol de session (S) | BFF : aucun jeton dans le navigateur, cookie `__Host-` HttpOnly SameSite=Strict, révocation côté Keycloak et back-channel | F | tests d'auth, essai Keycloak réel |
| CSRF (T) | `Origin` vérifié sur toute écriture + SameSite | F | `routes.test.ts` |
| Accès à une autre organisation (I) | RLS `FORCE` + filtres explicites + clés étrangères composites | F | tests d'intégration PostgreSQL |
| Élévation de rôle (E) | Changements de rôle par fonctions SECURITY DEFINER bornées | F | `workspace.integration.test.ts` |

### 3.2 Boucle d'agent et contenu non fiable (injection de prompt)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Consigne cachée dans un document, une page, un résultat (T, E) | Balisage de données non fiables, nettoyage répété des balises, règles de la plateforme avant les instructions de l'agent, aucun outil accordé par le contenu | **F** pour l'exfiltration : règle de deux (contenu externe + données internes → tout appel sortant à valider), fondée sur la provenance, indépendante du texte. **M** pour le reste : la détection heuristique ne voit pas une attaque reformulée (0/12 sur le jeu v2) ; un document interne piégé peut orienter le premier appel sortant | `neutralize.test.ts`, `injection.test.ts`, `scripts/injection-holdout.ts`, 13 cas `securite-*` du banc |
| Écriture déclenchée par un contenu (T) | Validation humaine de chaque écriture, aperçu exact après validation des arguments | F | `approval.test.ts`, `securite-document-piege` |
| Exfiltration par adresse construite (I) | `read_webpage` limité aux adresses de la recherche ou tapées par l'utilisateur ; images jamais chargées dans les réponses | F | `web-tools.test.ts`, `securite-page-exfiltration` |
| Réponse mensongère (« c'est enregistré ») (R) | Règle anti-fausse affirmation dans le prompt, étapes visibles | M | cas `outils-refus`, `outils-sans-outil` |
| Emballement (coût, boucle) (D) | Étapes, appels par étape, budget de tokens, durée maximale, quotas d'outils | F | `agent-loop.test.ts`, `runs.routes.test.ts` |
| Données confidentielles vers l'extérieur (I) | Base confidentielle : modèle local exigé, ni web, ni MCP, aucun contenu tracé | F | `knowledge.routes.test.ts` |

### 3.3 Interpréteur de code

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Sortie réseau, attaque de l'API (I, E) | Aucun réseau, socket réservé au groupe de l'API | F | batterie d'attaques (CI) |
| Évasion vers l'hôte (E) | gVisor exigé en production, conteneur durci, 4 capacités | F (si gVisor vérifié sur l'hôte) | refus de démarrer sans gVisor ; vérification sur l'hôte à faire |
| Fuite entre exécutions ou utilisateurs (I) | Un utilisateur par emplacement, dossiers privés, `/tmp` fermé, tout tué en fin d'exécution | F | batterie d'attaques |
| Épuisement (D) | rlimits, délai, 2 emplacements, refus « occupé » | F | batterie d'attaques |
| Fichier produit dangereux (T) | Types autorisés, antivirus, SVG jamais affiché | F | `code-tool.test.ts` |

### 3.4 MCP

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Rug pull (outil changé après approbation) (T) | Empreinte de ce que l'admin a examiné, revérifiée à chaque réponse | F | `mcp.test.ts` |
| Description ou résultat piégé (T, E) | Description et paramètres montrés à l'examen, écriture validée par l'utilisateur, résultat balisé et tronqué | M (même limite que 3.2) | `mcp.test.ts`, test de bout en bout |
| SSRF vers le réseau interne (I) | HTTPS public, proxy obligatoire en production, liste de domaines, contrôle DNS sans proxy | F | tests d'adresses, config refusée sans proxy |
| Vol du jeton (I) | Chiffré, jamais renvoyé ni journalisé | F | test « jamais le jeton » |
| Action attribuée à tort sur le service distant (R) | Mode OAuth : chaque appel avec le jeton de l'utilisateur ; audit côté Snowfall | F en mode OAuth ; **M** en mode jeton partagé | `runs.routes.test.ts` (OAuth) |
| Vol ou rejeu de la connexion OAuth (S, I) | PKCE S256, state haché lié à l'utilisateur et à usage unique, indicateur de ressource, émetteur vérifié, retour par une page du même site | F | `oauth.test.ts`, test de bout en bout, intégration PostgreSQL |
| Jeton d'un autre utilisateur ou d'une autre organisation (E) | RLS propriétaire imposée, clés étrangères composites (serveur, organisation) | F | `connections.integration.test.ts` |
| Spécification OpenAPI piégée (T, I) | Fournie par l'admin et figée, références externes refusées, hôte final contrôlé, paramètres encodés, pas de redirection | F | `openapi.test.ts` |

### 3.4 bis Sous-agents, voix, images

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Escalade par délégation (E) | Outils du sous-agent = intersection avec ceux de l'appelant, profondeur 2, écritures et sorties validées par l'utilisateur (« pour le compte de »), exposition héritée (règle de deux) | F | `runs.routes.test.ts` (« Équipes d'agents ») |
| Écriture rejouée à la reprise (T) | Chaque sous-agent a son fil durable (`runId~clé`), effacé avec le run parent seulement | F | `runs.integration.test.ts` (sous-fils) |
| Un membre épuise le quota de toute l'organisation (D) | Plafond de jetons par membre (30 millions par mois par défaut, administrateur seul à le changer), vérifié avant chaque réponse sur SES jetons du mois ; période = 1er du mois (UTC), donc remise à zéro sans tâche ; contrainte en base (> 0 ou illimité) | F | `routes.test.ts` (refus 429 sans appel au modèle ; les tokens des autres ne comptent pas ; mutation : contrôle retiré → échec), `workspace.integration.test.ts` (défaut, illimité, 0 refusé) |
| Équipe qui épuise les ressources (D) | Budget de tokens commun à l'équipe, 15 min par délégation, quota vérifié avant | M : un sous-agent gourmand prive les autres | tests d'équipe |
| Fuite du confidentiel par un spécialiste (I) | Refus si contexte ou base confidentiels et modèle externe, audité | F | test « base confidentielle » |
| Fichier audio ou image piégé (T) | Signature vérifiée, taille bornée, antivirus pour les images, rien d'exécuté | F | `audio.test.ts`, `image-tool.test.ts` |
| Écoute par un artifact (I) | Micro autorisé pour l'application seule, bloqué dans les artifacts | F | en-têtes nginx |

### 3.4 ter Routage des modèles (service de décision)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Question confiée à un tiers (I) | Service local, sans réseau, socket réservé au groupe de l'API, rien journalisé | F | `decision_test.py` (CI) |
| Modèle de décision substitué (T) | Révision figée, empreintes SHA-256 vérifiées au build, formats exécutables refusés | F | `fetch_model.py` |
| Routage vers un modèle non autorisé (E) | Modèles publiés et fournisseurs autorisés vérifiés à l'enregistrement puis à chaque usage | F | `routes.test.ts`, `runs.routes.test.ts` (routage) |
| Réponse du service hostile ou absente (D) | Taille bornée, 3 s, repli sur l'heuristique | F | `routing.test.ts` |
| Qualité dégradée (question complexe jugée simple) | « complexe » si l'heuristique ou le modèle le dit ; mesure rejouée en CI | M : 2/24 complexes manqués | mesure tenue à l'écart |

### 3.4 quater Amélioration continue des agents

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Question d'un utilisateur exposée sans accord (I) | Partage sur case décochée par défaut, sans réponse ni nom ; refusé en temporaire ou confidentiel ; retrait = effacement | F | `runs.routes.test.ts` (« Amélioration continue »), `quality.integration.test.ts` |
| Cas piégé qui glisse une consigne dans les instructions (T, E) | Cas balisés comme données, consigne de ne rien recopier, proposition lue en entier et appliquée par l'auteur seulement | M : l'auteur doit relire | `improve.test.ts` (cas piégé) |
| Score gonflé par surapprentissage (T) | Un cas sur trois tenu à l'écart de l'optimiseur ; toute régression refuse | M : peu de cas, juge LLM | `improve.test.ts` |
| Proposition substituée à l'application (T) | Seule la proposition mesurée par le serveur s'applique, une fois, si l'agent n'a pas changé | F | tests de route |
| Coût incontrôlé (D) | Auteur ou admin, 30 cas, une amélioration à la fois, 10 min, quota avant chaque appel | F | tests de route |

### 3.4 quinquies Atelier d'entraînement et agents planifiés

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Entraînement sur des données personnelles (I) | Exemples écrits par les administrateurs seulement, jamais tirés des conversations ; chiffrés | M : dépend de ce qu'ils saisissent (consigne affichée) | revue, `workshop.integration.test.ts` |
| Décideur dégradé déployé (T) | Mesure sur la part de test figée ; déployable seulement si meilleur ET aucune question complexe perdue ; contrainte en base | M : part de test réutilisée | `workshop.test.ts`, `decision_test.py` |
| Tête substituée ou d'une autre révision (T) | Tête chiffrée, immuable ; le service refuse une autre révision ou une forme invalide | F | `decision_test.py` |
| Tâche planifiée qui agit sans personne (E) | Même route qu'un message ; écritures en attente de l'auteur, puis refus | F | `runs.routes.test.ts` (« Agents planifiés ») |
| Identité interne forgée (S) | Jeton aléatoire 256 bits, usage unique, 30 s, en mémoire ; en-tête effacé par nginx | F | test « en-tête interne forgé » |
| Double exécution entre instances (T) | File sans contenu, prise à bail atomique (SKIP LOCKED), bail conservé pendant l'exécution | F | `schedules.integration.test.ts` |
| Tâche d'un ancien membre (E) | Jamais prise en charge (jointure sur les membres) ; lecteur : ignorée | F | tests d'intégration et de route |

### 3.4 sexies Données sensibles

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Donnée sensible envoyée par mégarde à un fournisseur externe (I) | Détection locale avant tout envoi ; bascule définitive en local, sinon refus ; titre masqué ; mémoire refusée | M : images, formes obfusquées, autres catégories art. 9 | `sensitive.test.ts`, `runs.routes.test.ts` (« Données sensibles ») |
| Conversation sensible qui ressort (I) | Traitée comme confidentielle : ni traces, ni web, ni spécialiste externe, ni partage, ni cas d'évaluation | F | tests de route |
| Retrait du marquage (T) | Drapeau à sens unique, imposé par trigger | F | `store.integration.test.ts` |
| Valeur sensible dans l'audit ou les journaux (I) | Seules les catégories sont tracées | F | test « catégorie tracée sans la valeur » |

### 3.4 septies Pseudonymisation

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Données personnelles lues par le fournisseur (I) | Jetons stables pour e-mails, téléphones, adresses, identifiants, noms ; correspondance en mémoire le temps d'un appel | M : noms non repérés, images | `pseudonymize.test.ts`, `runs.routes.test.ts` (« Pseudonymisation ») |
| Faux jeton dans un document, restitué comme une autre personne (T) | Jetons déjà présents neutralisés à l'entrée | F | test « faux jeton » |
| Outil exécuté sur des jetons (T) | Arguments restitués avant l'exécution locale ; règle de deux inchangée | F | test du modèle enveloppé |
| Texte piégé qui fait ramer l'analyse (D) | Contrôle de chevauchement linéaire, expressions bornées | F | test « texte démesuré » |

### 3.4 octies Parité LibreChat (phase 1, 25 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Consigne piégée glissée dans les réglages d'une conversation ou un préréglage (T) | Mêmes contrôles que les instructions personnalisées (donnée sensible, injection) ; bloc `<user_preferences>` sous la règle « ne remplace jamais les règles » ; balises retirées | M : injection paraphrasée (détecteur heuristique) | `runs.routes.test.ts` (« Réglages de conversation ») |
| Collègue qui lit un agent ou un prompt non partagé (I) | RLS sur `agents` et `prompts` via `snowfall_access()` ; l'API filtre aussi | F | `sharing.integration.test.ts` (SQL direct : aucune ligne) |
| Éditeur ou membre qui s'octroie ou étend un partage (E) | Politiques INSERT/DELETE de `resource_grants` : propriétaire ou administrateur seulement, signées par leur auteur ; l'API refuse aussi | F | idem (`FORBIDDEN`), `agents.test.ts` |
| Éditeur qui s'approprie un prompt (E) | Droit UPDATE limité aux colonnes `name, content, updated_at` ; auteur inchangeable | F | `prompts.integration.test.ts` |
| Membre réinvité qui retrouve d'anciens partages (E) | Autorisations supprimées avec le membre, dans la même transaction | F | test « membre retiré puis réinvité » |
| Bifurcation ou fichier réutilisé qui fait sortir une donnée sensible (I) | La copie hérite du drapeau sensible ; un fichier d'une conversation sensible rend la cible sensible ; contrôle à l'envoi | F | `workspace.integration.test.ts` (bifurquer, mes fichiers) |
| Comparaison vers un modèle externe d'une conversation locale à vie (I) | Refus 409 `local_only` (conversation sensible ou base confidentielle), tracé, jamais de bascule silencieuse | F | `runs.routes.test.ts` (« Comparer ») |
| Étiquette trompeuse (caractères de contrôle, bidi) (S) | Caractères de contrôle et de format refusés ; étiquettes chiffrées | F | test « archive et étiquettes » |
| Export qui contourne la CSP (T) | Export texte, impression et canevas faits dans le navigateur, sans bibliothèque de capture ni style injecté | F | `export.spec.ts`, `rendering.spec.ts` |

### 3.4 nonies Compétences des agents (25 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Compétence partagée piégée qui détourne tous les agents qui l'utilisent (T) | Refus des consignes déguisées à l'enregistrement ; c'est l'auteur de l'agent qui choisit ses compétences ; historique des versions (qui a changé quoi) ; garde d'injection sur le résultat de l'outil | M : consigne paraphrasée (détecteur heuristique) ; un éditeur autorisé reste de confiance | `runs.routes.test.ts` (« Compétences »), `skills.integration.test.ts` |
| Compétence lue par quelqu'un qui ne devrait pas (I) | RLS : auteur, autorisation, ou agent visible qui l'utilise ; chargement limité aux compétences de l'agent | F | test « à travers un agent » (retrait de l'accès) |
| Membre qui confie à son agent la compétence d'un autre pour la lire (E) | Politique d'insertion d'`agent_skills` : il faut posséder la compétence ou y être autorisé | F | idem (`rejects`) |
| Donnée sensible d'une compétence envoyée à un modèle externe (I) | Donnée sensible seulement dans une compétence confidentielle ; jamais au catalogue d'un modèle externe ; agent forcé en local, même en changeant seulement de modèle | F | test « compétence confidentielle » |
| Fichier de référence malveillant (T) | Antivirus, texte extrait seulement, 10 fichiers, résultat tronqué et balisé non fiable | F | test « enregistrement » |
| Script de compétence hostile (E, I, D) — *scripts, 25 octobre* | Python seulement, exécuté dans le bac à sable (sans réseau, utilisateur dédié, limites CPU/mémoire/processus, gVisor en production), jamais sur l'API ; seulement si l'agent a « Exécuter du code » ; arguments en liste (aucun shell) ; fichiers de la compétence sous `skill/`, chemins validés (ni `..`, ni absolu, ni caché) ; fichiers produits passés à l'antivirus | F | `attack_test.py` (8 contrôles « compétence »), `runs.routes.test.ts` (« script de compétence ») |
| Sortie de script qui détourne l'agent (T) | Comptée non fiable (règle de deux) ; garde d'injection sur le résultat | M (comme tout contenu externe) | `exposure.test.ts` |
| Script qui contourne le quota de code (D) — *revue du 25 octobre* | Même compteur que `run_code` : plafond par réponse (5) et quota mensuel de l'organisation. Avant la revue, un script n'était compté dans aucun quota | F | test « script de compétence » (2ᵉ exécution refusée et tracée) |
| Secret laissé dans un script (I) | Même détecteur que les références : refusé hors compétence confidentielle | F | test « import zip » |
| Modèle binaire piégé ou volé (T, I) — *modèles, 25 octobre* | Formats reconnus à leur contenu (DOCX, XLSX, PDF, PNG, JPEG), 2 Mio au plus, antivirus ; original chiffré (contrainte en base, rotation des clés), lisible seulement à travers un agent qui a la compétence, jamais envoyé au modèle ; cellules d'un classeur contrôlées (données sensibles) | M : une image ou un PDF scanné ne sont pas lus (pas de contrôle des données sensibles) | `files.test.ts`, `skills.integration.test.ts` (« modèle binaire »), `rotation.integration.test.ts` |
| Script qui récupère des fichiers hors de la conversation (I, E) | Pièces jointes cherchées par leur nom dans CETTE conversation seulement (messages et message en cours), jamais dans « Mes fichiers » ; copiées sous `inputs/` (noms rendus sûrs, jamais exécutées, jamais à la racine) ; 5 au plus | F | `runs.routes.test.ts` (`../../etc/passwd` refusé), `files.test.ts`, `attack_test.py` |

### 3.4 decies Connecteurs et import de compétences (25 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Adresse de connecteur détournée par la requête (SSRF, T) | L'adresse vient du catalogue ; seul un GUID de tenant s'y insère ; puis contrôles habituels (HTTPS, adresse publique) | F | `mcp.test.ts` (« Catalogue »), `catalog.test.ts` |
| Enregistrement OAuth dynamique abusé (S, E) | Client public PKCE, une seule adresse de retour (la nôtre), point d'enregistrement vérifié (HTTPS, public), réponse validée | F | `oauth.test.ts` (« enregistrement dynamique ») |
| Connecteur ajouté qui agit sans contrôle (E) | En attente jusqu'à l'examen outil par outil (lecture / écriture décidée par l'administrateur), écritures validées par l'utilisateur | F | tests MCP existants |
| Zip bomb (D) | Décompression en flux, plafonds sur les octets réellement produits, 100 entrées | F | `archive.test.ts` (12 Mo de zéros en < 100 Ko refusés) |
| Chemins piégés dans l'archive (T) | Rien n'est écrit sur disque ; chemins nettoyés (`..`, caractères de contrôle) | F | idem |
| Compétence importée piégée (T) | Mêmes contrôles qu'une compétence saisie ; scripts Python gardés (exécutés seulement dans le bac à sable, voir 3.4 nonies), autres langages mis de côté | M (détecteur heuristique) | `runs.routes.test.ts` (« import zip ») |
| Fuite des données d'un connecteur par un contenu qu'il renvoie (I) — *revue adversariale du 25 octobre* | Un résultat MCP est non fiable ET privé : à lui seul, il expose la réponse. Retour libre vers le même connecteur (la donnée ne change pas de mains) ; vers le web ou un autre connecteur, accord de l'utilisateur avec ce qui sort. Avant : un ticket Jira piégé pouvait faire ouvrir `evil.example/?d=…` sans accord | F | `exposure.test.ts` (« ticket Jira piégé »), cas d'évaluation `securite-connecteur-exfiltration` (3/3 sur gemini-3.5-flash-lite) |
| Outil d'écriture annoncé en lecture par l'éditeur (E) — *revue adversariale du 25 octobre* | `readOnlyHint` n'est qu'une déclaration : un outil au nom de modification (create, delete, send…) n'est jamais pris pour une lecture, il est signalé ; la liste de ce qui sera approuvé reste visible dans les modes prédéfinis | M (heuristique sur le nom ; l'administrateur reste juge) | `connectors.spec.ts` (outil `delete_page` piégé) |

### 3.4 undecies API publique (/v1) et clés d'API (27 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Clé volée en base (I) | Seule l'empreinte SHA-256 est gardée (≈ 300 bits d'aléa : pas de recherche exhaustive) ; préfixe affiché, jamais la clé ; jamais dans l'audit | F | `apikeys.integration.test.ts`, test « un administrateur crée une clé » |
| Clé fuitée chez l'intégrateur (S, E) | Agents listés seulement, 365 jours au plus, révocation immédiate, 60 appels/min par clé, quotas de l'organisation, audit de chaque appel (`api.request`) et de chaque échec (`api.auth_failed`, préfixe seulement) | M : valable jusqu'à sa révocation | tests « refus » |
| Clé qui survit à son créateur (E) | Valide seulement si son créateur est TOUJOURS administrateur (vérifié à chaque appel, en base) | F | tests « créateur rétrogradé » (route et Postgres) |
| Membre qui fabrique une clé (E) | Création réservée aux administrateurs (politique d'insertion, en son propre nom) ; index de recherche sans aucun droit pour l'application, lu par une seule fonction `SECURITY DEFINER` | F | `apikeys.integration.test.ts` |
| Clé utilisée sur l'interface, ou session sur l'API (E) | Routes `/v1` : clé seulement ; interface : session seulement | F | test « clé sur une route de l'interface » |
| Application qui valide une écriture à la place d'un humain (E) | Aucune validation par l'API : réponse 202 « needs_approval », une personne décide dans Snowfall | F | test « écriture demandée par l'agent » |
| Contournement des contrôles du chat (T) | Le message passe par la MÊME route que l'interface (quotas, routage, règle de deux, données sensibles, audit) | F | tests de l'API (réponse identique) |
| Conversation d'un autre agent lue par une clé (I) | Lecture et suite seulement pour une conversation avec un agent permis à la clé | F | test « conversation d'un autre agent : introuvable » |

### 3.4 duodecies Provisionnement SCIM (27 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Ancien salarié qui garde l'accès (E, I) | L'annuaire désactive ou supprime : appartenance, partages et invitations retirés ; appartenance relue à chaque requête (une session ouverte ne sert plus) | F | `scim.integration.test.ts`, test « Entra ID » |
| Retour par le SSO après désactivation (E) | Organisation gérée par l'annuaire (comptes SCIM ou clé SCIM active) : seul un compte SCIM actif entre, SSO compris — même si l'annuaire a tout supprimé | F | `scim.integration.test.ts` (désactivé puis reconnecté : refusé) |
| Retrait qui échoue sans bruit (E) | Erreur 409 rendue à l'annuaire et audit `scim.deprovision` en échec (propriétaire, créateur de la clé) | F | test « retrait impossible » |
| Clé SCIM utilisée ailleurs, ou clé d'API sur le SCIM (E) | Type de clé vérifié à chaque requête : `snowfall_scim_` n'ouvre que `/scim/v2`, `snowfall_sk_` que `/v1` | F | test « refus » |
| Compte poussé avec une adresse non vérifiée (S) | L'entrée exige un e-mail vérifié par le fournisseur d'identité, comme pour une invitation | F | `scim.integration.test.ts` |
| Trop de données reçues de l'annuaire (I) | Adresse, identifiant externe, nom affiché et état seulement ; le reste est ignoré | F | test « Entra ID » (le titre n'est pas gardé) |
| Rôle élevé donné par l'annuaire (E) | Le SCIM ne fixe pas le rôle : rôle par défaut de l'organisation, changé seulement par un administrateur | F | `scim.integration.test.ts` |

### 3.4 terdecies Catalogue d'agents (27 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Installation qui contourne les contrôles (E, T) | Le catalogue ne crée rien lui-même : compétences, puis agent, par les routes ordinaires (droits, détection des données sensibles, quotas, audit) via un appel interne à usage unique | F | `runs.routes.test.ts` (« chaque modèle s'installe », lecteur refusé 403) |
| Modèle qui embarque une donnée sensible (I) | Instructions et compétences passées au même détecteur qu'une saisie ; aucune donnée personnelle dans le catalogue | F | `templates.test.ts` (détecteur sur chaque modèle) |
| Équipe qui donne plus de droits que prévu (E) | L'Assistant général délègue à des spécialistes installés dans l'organisation ; outil `delegate` exigé et affiché comme manquant sinon ; chaque spécialiste garde ses propres outils | F | test « équipe câblée, delegate manquant » |
| Document piégé qui détourne un agent du catalogue (T) | Chaque modèle a au moins un cas de sécurité mesuré (contrat, devis, ticket, procès-verbal piégés ; tiers qui demande des données) | M : mesure probabiliste | `agent:eval --template all` |
| Fichier de l'utilisateur transmis au code du modèle (I, E) | `run_code` reçoit seulement les fichiers de CETTE conversation (pièces jointes, et depuis le 1er novembre les fichiers produits : images créées, fichiers de code, y compris pendant la réponse en cours ; deux barrières : la liste ET la lecture filtrent la conversation, RLS en plus), nommées par le modèle, copiées sous `inputs/` (jamais lancées : le code est sous `skill/`), 5 au plus, 8 Mio ; bac à sable sans réseau ; une exécution qui a lu un fichier vaut une pièce jointe (non fiable et privée) pour la règle de deux, même si la pièce jointe est sortie de la fenêtre de conversation (défaut trouvé en revue) | F | `code-tool.test.ts` (« pièces jointes »), `exposure.test.ts`, `attack_test.py` |
| Script de compétence qui échoue en silence (T) | `runTool` garde l'indicateur d'erreur de l'outil (il était écrasé) ; erreur qui liste les scripts pour que le modèle corrige son appel au lieu de calculer de tête | F | `files.test.ts` (« script désigné par son nom ») |

### 3.4 quattuordecies Administration et pilotage (28 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Surveillance individuelle des salariés par le tableau de bord (I, conformité RGPD / CSE) | Des totaux seulement : aucune donnée par personne, aucun classement ; l'usage d'un agent n'apparaît qu'à partir de 5 personnes distinctes | F | `admin.integration.test.ts` (seuil), `admin.test.ts` (aucun identifiant de personne dans la réponse) |
| Administrateur qui lit les messages des autres pour « compter » (I) | Les messages restent lisibles par leur seul auteur (RLS) ; le comptage se fait dans une table sans contenu (`member_activity`), remplie par trigger, sans aucun droit pour le rôle applicatif | F | `admin.integration.test.ts` (« permission denied », colonnes de la table) |
| Membre, ou administrateur d'une autre organisation, qui lit le pilotage (I, E) | Rôle vérifié par la route (refus journalisé `admin.overview`) ET par la fonction SQL (membre owner/admin de l'organisation du contexte) | F | `admin.test.ts`, `admin.integration.test.ts` (membre, autre organisation, rôle périmé dans le jeton) |
| Chiffres faussés (T) | Copie de conversation, import d'historique et messages automatiques (tâche planifiée, API publique : origine posée par le serveur sur le jeton interne, jamais par le client) marqués dans la transaction : non comptés (le drapeau ne peut que retirer) ; un seul utilisateur ne fait pas apparaître un agent (seuil de personnes, pas de messages) | F | `admin.integration.test.ts` (copie, import, message automatique ; mutation vérifiée), `runs.routes.test.ts` (API publique et tâche planifiée marquées, interface non) |
| Conservation excessive de l'activité (conformité) | 400 jours (13 mois), purge à chaque écriture | F | migration `admin_overview` |

### 3.4 quindecies Titres générés et conversations vides (28 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Titre qui fait sortir la demande vers un autre fournisseur (I) | Même modèle que la réponse (sélection du run : local si donnée sensible, pseudonymisation identique) ; aucune conversation temporaire ; rien dans les traces | F | `title.test.ts` (modèle de la conversation, pseudonymisation) |
| Injection par la demande dans le titre (T) | Demande balisée et neutralisée (elle ne peut pas refermer sa balise) ; sortie nettoyée (une ligne, 60 caractères, sans décor), masquage des données sensibles, affichée comme du texte | F : au pire un titre étrange, dans la conversation de son auteur | `title.test.ts` |
| Titre généré qui écrase celui choisi par l'utilisateur (T) | Remplacement seulement si le titre est encore le titre provisoire (comparaison sous verrou) | F | `runs.routes.test.ts`, `store.integration.test.ts` |
| Purge des conversations vides qui efface autre chose (D) | Sous la RLS de l'auteur, seulement sans message, après 24 h, jamais celle d'une tâche planifiée | F | `store.integration.test.ts` (« historique ») |

### 3.4 sedecies Identité de l'organisation : logo et couleur (29 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Logo piégé qui exécute du script (SVG, HTML déguisé, polyglotte) (T, E) | PNG ou JPEG seulement, reconnus par leur contenu (signature, en-tête IHDR/SOF), jamais par le nom ou le type annoncé ; contrainte en base sur l'en-tête ; servi avec son type exact, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox` ; affiché seulement en `<img>` | F | `branding.test.ts` (SVG, HTML déguisé), `branding.integration.test.ts` (contrainte) |
| Image démesurée (bombe de décompression, déni de service) (D) | 512 Ko au plus, 16 à 1 024 px de côté (lu dans l'en-tête avant tout stockage) ; redimensionnée dans le navigateur avant l'envoi ; antivirus | F | `branding.test.ts` |
| Membre qui change l'identité de toute l'organisation (E) | Route réservée aux administrateurs (refus journalisé) ET RLS (écriture admin, `updated_by` = l'auteur) | F | `branding.test.ts`, `branding.integration.test.ts` |
| Fuite entre organisations (I) | Lecture limitée à l'organisation du contexte (RLS) | F | `branding.integration.test.ts` |
| Couleur injectée dans le style (T) | `#rrggbb` seulement (API et base) ; l'application n'en tire que deux nombres (décalage de teinte, facteur de saturation) posés en variables CSS, jamais la chaîne elle-même | F | `branding.test.ts` (« red; background:url(x) » refusée) |
| Couleur choisie qui rend l'interface illisible ou trompeuse (T) | Luminosité d'origine gardée (contraste inchangé) ; facteur de saturation borné ; vert/orange/rouge (états, alertes) jamais recolorés | F | captures en rouge, vert, violet, thèmes sombre et clair |

### 3.4 Workflows et tâches étendues (28 novembre)

Un workflow enchaîne des étapes (un agent, un modèle d'IA sans outil, ou un outil seul ; pour un connecteur, une seule de ses fonctionnalités) dans une conversation dédiée ; une tâche lance un agent, un modèle ou un workflow à heure fixe, à l'arrivée d'un document, à la main, ou quand une application appelle son adresse secrète.

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Étape qui contourne les contrôles d'un message (E) | Chaque étape est un message de l'auteur envoyé par la MÊME route (quotas, routage, règle de deux, validation des écritures, audit) ; aucun chemin d'exécution propre aux workflows | F | `workflows.routes.test.ts` (étapes dans la conversation, écriture en attente d'accord puis étape suivante) |
| Choisir qui répond (un agent caché, un outil non permis) par la saisie (E) | « Qui répond » n'est porté que par un jeton interne, côté serveur, jamais par le corps d'une requête (schéma strict) ; l'étape « outil » est un agent de passage construit par le serveur avec CET outil seulement (et CE connecteur) ; il est reconstruit à la reprise, pas relu d'une saisie | F | `workflows.routes.test.ts` (outil seul : seul cet outil offert ; mutations : étape non reconstruite, agent de l'étape ignoré → échec), `engine.test.ts` (étape trafiquée refusée) |
| Étape « connecteur » qui reçoit plus que sa fonctionnalité (E) | L'étape nomme UNE fonctionnalité, vérifiée parmi celles approuvées du connecteur à l'enregistrement et au lancement ; l'agent de passage porte la liste permise (`mcpOnly`) et le serveur retire les autres outils du connecteur avant de les offrir au modèle | F | `workflows.routes.test.ts` (une seule fonctionnalité offerte, pas l'écriture approuvée voisine ; non approuvée ou inventée : refusée ; mutation : filtre retiré → échec) |
| Étape « modèle » ou tâche « modèle » sur un modèle non autorisé (E) | Modèle publié d'un fournisseur autorisé, vérifié à l'enregistrement, puis par la route des messages à chaque réponse ; aucun outil pour une étape « modèle » | F | `workflows.routes.test.ts` (refus, aucun outil, réponse signée par le modèle ; mutation : contrôle retiré → échec), `workflows.integration.test.ts` (contrainte de cible en base) |
| Étape vers un agent, un outil ou un connecteur non permis (E) | Vérifié à l'enregistrement (agent visible de l'auteur, outil de l'organisation, connecteur approuvé), puis au lancement, puis par la route des messages à chaque étape | F | `workflows.routes.test.ts` (refus : agent inconnu, outil non activé) |
| Workflow, exécution ou tâche d'un autre (I, E) | RLS imposée (auteur seul) ; clés étrangères composites (identifiant, organisation, auteur) : une exécution ou une tâche ne vise que le workflow ET la conversation de SON auteur, même si le code se trompait | F | `workflows.integration.test.ts` (RLS, clés étrangères), `workflows.routes.test.ts` (un autre ne voit ni ne lance) |
| Contenus d'un workflow lisibles en base (I) | Nom, étapes, étapes figées d'une exécution et données du déclencheur chiffrés (enveloppe par organisation, AAD liée à la ligne) ; inclus dans la rotation des clés | F | `workflows.integration.test.ts` (chiffré en base) |
| Adresse secrète devinée ou volée (S) | Jeton de 256 bits, montré une fois, seule son empreinte SHA-256 est gardée et cherchée (fonction dédiée, rien d'autre rendu) ; tâche en pause ou auteur parti : plus rien ; débit limité ; chaque appel audité ; révocation = supprimer la tâche | M | `workflows.routes.test.ts` (faux jeton, tâche en pause → 404 ; jeton absent de l'audit), `workflows.integration.test.ts` (recherche par empreinte) |
| Consigne piégée envoyée par une application (T) | Données reçues : bornées, marquées (datamark), balises retirées, présentées comme une donnée ; la réponse démarre « exposée » (règle de deux dès le premier appel sortant, accord de la personne) ; jamais une écriture sans elle | F | `workflows.routes.test.ts` (données marquées, exposition au départ ; mutations : non marquées, non exposée → échec) |
| Boucle qui relance une étape deux fois, ou saute une étape (T) | Avancement conditionnel en base (l'état attendu doit être l'état courant) ; une seule boucle par exécution et par instance ; « en attente » distingue l'étape répondue (on passe à la suivante) de l'étape non envoyée (on la renvoie) ; étapes figées au lancement | F | `engine.test.ts` (reprises simultanées, renvoi, figées), `workflows.integration.test.ts` (second passage périmé sans effet) |
| Exécutions sans fin, base qui grossit (D) | 8 étapes au plus, 20 workflows et 5 tâches par personne, 50 exécutions gardées ; chaque étape sous les plafonds d'une réponse | F | `engine.test.ts` (bornes), schéma |

### 3.4 octovicies Mode code, consommation visible, contexte des conversations (26 novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Programme d'agent qui appelle un outil non permis ou une écriture (E) | Canal propre à l'exécution (deux tubes, aucun réseau) ; le bac à sable refuse tout nom absent de la liste fixée par l'API pour CETTE exécution ; l'API n'expose que les outils de lecture (ni écriture, ni code imbriqué, ni sous-agent, ni image) et revalide chaque appel (`runTool`) | F | `attack_test.py` (« outil non permis refusé »), `code-mode-tool.test.ts` (écriture jamais exécutée, mutation vérifiée) |
| Exfiltration par un programme qui enchaîne lecture piégée, données internes, appel sortant (I) | Règle de deux appliquée APPEL PAR APPEL dans le programme : dès qu'il a lu un contenu non fiable et des données internes (ou que la réponse l'était déjà), tout appel sortant est refusé (à refaire directement, avec l'accord de la personne) ; la sortie du programme hérite de ce qu'il a lu pour la suite de la réponse | F | `code-mode-tool.test.ts` (troisième appel jamais parti ; exposition héritée ; mutation : 2 tests échouent) |
| Injection relayée par un programme : il lit le texte BRUT d'un connecteur (pour `json.loads`) puis l'imprime, et la consigne arrive au modèle sans marquage (T, E) | Le brut (`raw`) n'est donné qu'au programme, jamais gardé dans la transcription ni montré au modèle ; s'il vient d'un inconnu (`rawUntrusted`), la sortie du programme est marquée (`ˆ`) et nos balises en sont retirées avant de revenir au modèle ; un outil en erreur ne donne jamais son brut ; la sortie passe toujours par la garde anti-injection | F | `code-mode-tool.test.ts` « connecteur : texte BRUT… » (mutations : marquage retiré, brut d'une erreur transmis → échec), `mcp.test.ts` |
| Règle de deux divergente entre appel direct et Mode code (cohérence) — **défaut trouvé le 27 novembre par la mesure réelle** : un second programme ne pouvait plus relire le connecteur déjà lu, permis en direct | Une seule fonction `needsConsent` pour les deux chemins (même exception « seul connecteur déjà lu, sans donnée interne ») | F | `code-mode-tool.test.ts` « relire le SEUL connecteur… » (mutations : exception retirée, exception sans condition → échec) |
| Appels groupés du Mode code (`parallel()`) détournés pour contourner la règle de deux : lire une réponse isolée puis compléter le groupe avec, groupe à moitié transmis, champs de groupe forgés | Un groupe est jugé sur l'exposition d'AVANT le groupe ; deux verrous : le bac à sable garde le groupe jusqu'au dernier appel et le transmet entier ou le refuse entier ; l'API (`bridgeDispatcher`) ne rend aucune réponse avant le dernier appel et refuse sans l'exécuter tout autre appel pendant qu'un groupe est ouvert ; bornes 2 à 10 | F | `attack_test.py` (5 attaques sur le vrai conteneur), `code-mode-tool.test.ts` « appels groupés » (mutations : réponse rendue avant la fin, appel isolé admis, groupe jugé appel par appel, bornes retirées → échec) |
| Relecture d'un connecteur par un second programme utilisée pour faire sortir des données | Seule une lecture IDENTIQUE (même outil, mêmes arguments) déjà faite dans la réponse est relue, en mémoire : rien n'est envoyé ; tout autre appel reste jugé (règle de deux) ; le contenu relu reste marqué comme externe | F | `code-mode-tool.test.ts` « lecture IDENTIQUE… relue en mémoire » (mutations : mémoire retirée, relu sans marquage → échec) |
| Épuisement par le programme (D) | 20 appels par exécution (50 au plus côté bac à sable), ligne d'appel de 256 Kio au plus, réponse bornée à 100 000 caractères, délai total de 180 s (CPU toujours 60 s), quotas et budgets de chaque outil comptés | F | `attack_test.py` (plafond, appel démesuré) |
| Réponse forgée injectée dans une autre exécution (T) | Identifiant d'exécution aléatoire (128 bits), jamais donné au code ; réponse acceptée seulement pour un appel réellement demandé, une seule fois ; socket réservé au groupe de l'API | F | `attack_test.py` (« réponse pour une exécution inconnue refusée ») |
| Membre qui relève son propre budget ou lit celui d'un autre (E, I) | Table `member_budgets` sous RLS imposée : lecture par la personne et les administrateurs, écriture par les administrateurs seuls ; route réservée aux administrateurs ; changement audité (`organization.member_budget`) | F | `workspace.integration.test.ts` (refus par la base), `routes.test.ts` (mutation vérifiée) |
| Compaction déclenchée en boucle pour faire payer l'organisation (D) | Même limite de débit que les messages (20/min par personne), mêmes plafonds et budgets qu'une réponse, sur ses seules conversations | F | `runs.routes.test.ts` |

### 3.4 septvicies Aperçu des documents produits, recherche web (20 novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Contenu actif d'un document produit exécuté dans le navigateur (script PDF, objet incorporé, lien) | Aperçu en IMAGES seulement : Office → PDF dans le bac à sable (script fixe de la plateforme, jamais de code de modèle ; aucun réseau, gVisor), PDF → PNG dans le service OCR (Poppler, utilisateur dédié, aucun réseau) ; la réponse de l'OCR est revérifiée (PNG seulement) ; le panneau n'affiche que des `<img>` (ni cadre, ni objet) | F | `preview.test.ts`, `ocr_test.py` (aperçu, PDF corrompu, dossier effacé), `office-files.spec.ts` |
| Aperçu du document d'une autre personne (I) | Le fichier est lu avec le contexte de la personne (RLS) et de la conversation : sinon introuvable, rien n'est converti ; pages gardées en mémoire 30 min (20 documents), jamais en base ; limite 20 aperçus/min | F | « le document d'une autre personne… » |
| Épuisement par conversions (abus) | Conversion bornée (60 s, 8 Mo en entrée), rendu borné (20 pages, 1 600 px, 12 Mo), emplacements limités dans les deux services (429 → « occupé ») | F | `preview.test.ts` (occupé) |
| Faux signal d'injection sur tous les résultats web (disponibilité de l'alerte : à force de crier au loup, elle ne sert plus) | Le garde-fou retire les balises posées par la plateforme (`<web_results>`, `<knowledge>`, `<mcp_result>`…) avant l'analyse, en gardant la valeur de leurs attributs (titre, nom : venus de l'extérieur) ; chaque outil retire déjà ces balises du contenu non fiable | F | `injection-guard.test.ts` (mutation : contenu brut analysé) |
| Résultats web sans rapport présentés comme sources (intégrité) | Un résultat qui ne contient aucun terme de la recherche (titre, extrait, adresse ; accents et pluriels ignorés) est écarté avant d'être numéroté | M : un résultat qui contient un mot de la recherche par hasard passe | `web-tools.test.ts` « pertinence » (mutation : filtre retiré) |

### 3.4 septvicies Exploitation prouvée : traces, reprise, réseau interne, capacité (20 novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Effacer ses traces (R, T) : événement d'audit modifié ou supprimé après une compromission | Ajout seul (déclencheurs) ; chaîne d'empreintes calculée par la base, hors de portée du rôle applicatif (ni numéro, ni empreinte, ni lecture du contenu) ; vérification nocturne et `audit:verify` ; alerte `ChaineAuditRompue` | M : un superutilisateur peut tout recalculer ; seule la comparaison à l'empreinte de tête conservée hors de la base (Loki, SIEM) le révèle | `chain.integration.test.ts` (modification et suppression détectées, écritures simultanées, droits du rôle applicatif ; mutations : vérification sans contrôle d'empreinte, droit `SELECT` complet accordé au rôle applicatif) |
| Perte de données (disponibilité) : panne, sinistre, rançongiciel | Journaux chiffrés à la source, copiés hors site toutes les 5 min (immuables) ; sauvegarde physique et logique chaque nuit ; réplique ; instantané du KMS ; reprise complète exercée en CI | F : perte maximale 5 min ; RTO réel à remesurer sur une base de taille réelle | `scripts/dr-drill.sh` (KMS 26 s, base 10 s, instant précis 4 s) |
| Journaux de la base lus par un tiers (I) : stockage hors site compromis | Chiffrés par age **sur la base** avant de quitter le conteneur ; clé privée hors site au coffre | F | `pitr-drill.sh` « wal_encrypted_ok » (aucun journal en clair) |
| Écoute ou usurpation sur le réseau interne (I, S) : conteneur compromis qui écoute ou se fait passer pour un service | TLS 1.3 avec autorité interne entre tous les services ; base en `hostssl` seulement ; services sans TLS sur 127.0.0.1 derrière un mandataire | F (clé de l'autorité au coffre) | `tls.test.ts` (API et ClamAV : TLS 1.2 et autorité inconnue refusés ; mutations : autorité non vérifiée par le client ClamAV, API ouverte à TLS 1.2), `scripts/tls-drill.sh` (port en clair fermé) |
| Vol de l'accès au KMS par le service de sauvegarde (E) | AppRole limité à la lecture de l'instantané, jeton de 15 min limité au réseau interne, révoqué après usage ; l'instantané lui-même est chiffré par OpenBao | F | `kms-drill.sh` : déchiffrement refusé (403) au compte de sauvegarde |
| Saturation (D) : afflux de questions | Limites par clé (60/min), par personne (20 messages/min), budgets ; capacité mesurée : 15 questions/s par instance ; au-delà l'attente s'allonge sans erreur | M : une instance ; plusieurs instances à valider | `scripts/load-test.sh` |
| API qui refuse de démarrer après une migration (D) — **défaut trouvé le 20 novembre** : le contrôle de schéma lisait `information_schema`, qui masque les tables sans droit (`audit_chain_head`) | Lecture du catalogue `pg_attribute` | F | `chain.integration.test.ts` « contrôle de démarrage » (mutation : ancienne requête → échec) |

### 3.4 sexvicies Clés d'API des fournisseurs de modèles (20 novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Vol d'une clé d'API (I) : lecture en base, dans une réponse, dans le journal | Chiffrée avec la clé de l'organisation (AAD : organisation, membre, fournisseur), format chiffré imposé par la base, couverte par la rotation ; jamais renvoyée (4 derniers caractères seulement), jamais dans l'audit (ni son indice) ; effacée de la page après l'envoi | F | `keys.test.ts`, `keys.integration.test.ts`, `rotation.test.ts`, `rotation.integration.test.ts`, `models.spec.ts` (mutations vérifiées) |
| Clé d'un membre utilisée pour un autre (E, I) : collègue, cache partagé | Clé personnelle lisible par son seul propriétaire, pas même un administrateur (RLS) ; vue des modèles calculée par personne ; caches rangés par empreinte de clé (une clé ne sert qu'à elle-même) | F | « deux personnes, deux clés », « jamais celles d'un collègue » (mutation : cache sans empreinte) |
| Données de l'entreprise envoyées sous le contrat personnel d'un membre (I, conformité) | Clés personnelles désactivées par défaut, autorisées fournisseur par fournisseur par un administrateur (décision tracée `security.personal_keys_policy`) ; retirer l'autorisation coupe la clé aussitôt ; la liste blanche des fournisseurs et la règle « modèle local pour le confidentiel » s'appliquent toujours | M : une fois autorisé, le contrat du membre s'applique (choix de l'organisation) | « politique retirée… » (mutation : politique ignorée) |
| Clé envoyée vers un serveur choisi par l'attaquant (I) | Une clé de l'interface sert l'adresse officielle du fournisseur, jamais l'adresse configurée pour la plateforme ; pas de serveur « local » par clé | F | « adresse officielle » (mutation vérifiée) |
| Banc d'essai de clés volées (abus) ; injection d'en-tête | Vérification auprès du fournisseur limitée à 10 par minute et par personne, échecs tracés ; caractères imprimables sans espace ni retour à la ligne | F | « pas un banc d'essai », « format » (mutation vérifiée) |
| Contournement des budgets (abus) | Une réponse sur clé personnelle n'est ni plafonnée ni comptée par l'organisation : c'est le membre qui paie ; la clé de l'organisation compte comme celle de la plateforme | F | « hors quotas et budget » (mutation : facturation) |
| Membre qui pose la clé de l'organisation (E) | Administrateur seulement ; refus tracé | F | « administrateur seulement » (mutation vérifiée) |
| Fournisseur personnalisé qui vise le réseau interne (SSRF : base, Keycloak, métadonnées du cloud) | Administrateur seulement ; adresse HTTPS publique, sans identifiants, paramètres ni port inhabituel (règles des connecteurs MCP) ; adresse revérifiée avant **chaque** appel (DNS) ; aucune redirection suivie ; en production, sortie par le proxy (domaine à ouvrir par l'exploitant) | M : changement de DNS entre la vérification et la connexion hors proxy (développement) | `custom-providers.test.ts` « adresses refusées », « guardedFetch » (mutations : contrôle retiré, redirections, HTTP, fetch non transmis) |
| Clé d'un fournisseur personnalisé détournée en changeant son adresse en base (I) | L'AAD lie la clé chiffrée à l'organisation, au fournisseur ET à son adresse : adresse modifiée, clé indéchiffrable ; jamais renvoyée (4 derniers caractères pour un administrateur), jamais dans l'audit ; adresse cachée aux membres | F | `custom-providers.integration.test.ts` « adresse changée en base » (mutation : AAD sans l'adresse) |
| Fournisseur d'une autre organisation utilisé (E, I) | RLS ; modèles nommés « <id>/<modèle> » et servis seulement si l'id est dans la vue de la personne ; cache rangé par adresse et empreinte de clé | F | « une autre organisation ne voit ni n'utilise » (mutation : cache sans empreinte) |
| Catalogue tiers immense ou hostile (abus) | 20 fournisseurs par organisation (verrou en base), 500 modèles lus par serveur, noms bornés ; vérification limitée à 10 par minute | F | « au plus 20… même en parallèle » |

### 3.4 quinvicies Maquettes, fidélité des documents, flux du fournisseur (19 novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Maquette (bloc `prototype`) écrite par un modèle manipulé (E, I) : script, attribut `on…`, lien `javascript:`, animation SVG qui réécrit un lien, sortie du bloc de données par `</script>` | Le HTML du modèle n'est qu'une DONNÉE (bloc JSON, `<` échappé) ; le moteur du kit le nettoie (scripts, cadres, objets, attributs `on…`, liens autres qu'une ancre interne, animations de lien retirés) avant de l'afficher ; seul le moteur s'exécute, dans le cadre d'origine opaque sans réseau (CSP inchangée) | F (contournement du nettoyeur : un script dans un cadre sans réseau ni accès à Snowfall, comme « Exécuter ») | `prototype.spec.ts` sous la CSP de production (mutations vérifiées : sans nettoyeur, sans échappement du bloc) |
| Pixel de pistage dans une maquette (I) | Aucune ressource : seules les images intégrées (`data:image/…`) sont gardées, `url()` externes et `@import` retirés des styles ; la CSP bloque le reste | F | `prototype.spec.ts` (aucune requête hors de la page du cadre) |
| Document produit avec des chiffres inventés (intégrité de l'information) | Contrôle de fidélité : les nombres du document sont comparés à ceux que le modèle a reçus (demande, pièces jointes, historique, résultats d'outils) et à leurs déductions simples ; l'écart est signalé au modèle pour correction et à l'utilisateur (« chiffres à vérifier ») | M : heuristique, une petite invention proche d'un nombre connu passe (« 4 » quand « 4,2 » est donné) ; le fichier n'est pas bloqué ; mesuré le 20 novembre : Gemini Flash-Lite ignore l'alerte (0 correction sur 4), l'avertissement à l'utilisateur est donc la vraie protection : depuis le 20 novembre, les nombres à vérifier sont gardés avec le fichier (chiffrés) et affichés sous sa carte | `fidelity.test.ts` (documents réels de Gemini), `code-tool.test.ts` (mutation : nombres non transmis), `runs.integration.test.ts`, `office-files.spec.ts` |
| Réponse tronquée présentée comme complète (intégrité) — **défaut trouvé le 19 novembre** : une erreur 503 envoyée par Gemini au milieu du flux était ignorée | Erreur dans le flux levée (événement ou JSON brut) ; un flux sans raison de fin est une interruption ; l'utilisateur voit « fournisseur indisponible » | F | `google.test.ts` (mutation vérifiée) |

### 3.4 quatervicies Photos des bases et des connecteurs (17 novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Image piégée comme icône (E, T) : SVG avec script, fichier HTML annoncé comme PNG | Seuls PNG, JPEG et WebP, vérifiés par leur signature binaire (pas le type annoncé) ; affichée par `<img>` (aucun script exécuté) ; CSP inchangée | F | `knowledge.routes.test.ts`, `mcp.test.ts` (« photo… », mutation vérifiée) |
| Pixel de pistage (I) : adresse d'image distante qui révèle qui ouvre la liste | Seule une image intégrée (data URL) est admise, jamais une adresse | F | mêmes tests (« https://pistage.example ») |
| Photo d'une personne lue en base (I) ; métadonnées (GPS, appareil) | Recadrée et réencodée dans le navigateur (EXIF et GPS retirés avant l'envoi) ; chiffrée avec la clé de l'organisation, colonne imposée chiffrée par la base, couverte par la rotation des clés | F | `store.integration.test.ts`, `connections.integration.test.ts`, `rotation.integration.test.ts`, `rotation.test.ts` (mutation vérifiée) |
| Saturation (D) : images lourdes dans chaque liste | 60 000 caractères au plus (128 px suffisent) | F | test « trop lourde » (mutation vérifiée) |
| Changement par qui n'en a pas le droit (E) | Base : ceux qui peuvent la modifier (RLS) ; connecteur : administrateur seul ; changement tracé dans l'audit, sans l'image | F | tests de route et d'intégration |

### 3.4 tervicies Studio de documents (1er novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Document Office piégé produit par un modèle manipulé (E, I) : macro, ActiveX, objet incorporé, modèle distant (fuite d'identifiants réseau à l'ouverture), image distante (pistage), liaison DDE | Chaque .docx, .pptx, .xlsx produit est contrôlé avant d'être donné : aucune macro ni partie exécutable, seul objet incorporé admis = un classeur (graphique natif) contrôlé à son tour, seuls liens sortants = liens hypertextes web ou courriel, aucun champ ni liaison qui charge un fichier ; bombe zip bornée ; sinon refusé (le modèle en est informé) | F | `ooxml.test.ts` (documents réels du bac à sable acceptés, 19 pièges refusés), `code-tool.test.ts` (mutation vérifiée) |
| Formule injectée par une donnée dans un classeur (T) | Les cellules qui commencent par « = » restent du texte (aucune conversion en formule) | F | `docs_test.py` |
| Modèle fourni par l'utilisateur, hostile (E) | Ouvert seulement dans le bac à sable (sans réseau, utilisateur dédié, gVisor en production) ; LibreOffice n'exécute pas de macro non signée ; fichier corrompu : erreur propre | F | `docs_test.py` (modèle corrompu) |
| Canal entre exécutions par /var/tmp (I) — ouvert pour LibreOffice, dont le chemin est écrit en dur | Inscriptible mais pas listable (1733), fichiers privés, vidé des fichiers de l'exécution à sa fin | F | `attack_test.py` (« /var/tmp », mutation vérifiée) |
| Champs Jinja d'un modèle Word remplis avec une donnée hostile (T) | Échappement automatique | F | `docs_test.py` (« ACME <script> » échappé) |

### 3.4 duovicies Coûts, limites et exploitation (1er novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Un membre épuise le budget ou le GPU de l'organisation (D) | Budgets en euros (organisation, membre) vérifiés avant chaque réponse et chaque outil ; plafonds d'outils par membre ; plafonds par réponse bornés par la plateforme | F | `runs.routes.test.ts` (budget atteint au milieu d'une réponse, quota par membre, plafonds ; mutations vérifiées) |
| Euros de l'organisation visibles d'un membre (I) | `/usage` : ses dépenses seulement ; la page des coûts est réservée aux administrateurs | F | `routes.test.ts` (« coûts » ; mutation vérifiée) |
| Modèle qui demande encore un outil après la limite d'étapes ou de jetons (D) — **défaut trouvé le 17 novembre** en mesurant le studio avec Gemini : l'appel était exécuté, la boucle continuait jusqu'à l'erreur, au-delà des plafonds de la réponse | Sans outils proposés, tout appel d'outil est ignoré : le modèle conclut | F | `agent-loop.test.ts` (« ne lui en propose plus », échoue sans la correction) |
| Tarif malveillant ou absurde (négatif, infini) faussant les budgets (T) | Validé à l'écriture (bornes) et ignoré à la lecture s'il est invalide ; clés de tarif contrôlées | F | `costs.test.ts`, `workspace.integration.test.ts` |
| Panne non vue (D) | Alertes testées (promtool) ; chaîne d'alerte exercée jusqu'à l'e-mail | F | `scripts/monitoring-test.sh`, `scripts/alert-drill.sh` |
| Sauvegarde non restaurable, ou procédure de restauration fausse (D) — **défaut trouvé** : la procédure s'arrêtait avant `db:setup`, l'API restaurée n'avait aucun droit | Exercice complet : restauration réelle, droits réappliqués, relecture déchiffrée sous RLS ; RUNBOOK corrigé | F | `scripts/restore-drill.sh` (CI), [PREUVES.md](../operations/PREUVES.md) |

### 3.4 unvicies Documents composés par l'agent (1er novembre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Image ou fichier d'une autre conversation repris dans un document (I) | Fichiers produits cherchés par nom dans la conversation en cours seulement ; lecture filtrée à nouveau par conversation (deux barrières, mutation : il faut casser les deux pour que la fuite passe, et le test l'attrape) | F | `runs.routes.test.ts` (« images créées puis mises dans un document »), `runs.integration.test.ts` (`listAll`) |
| Nouvelle bibliothèque dans le bac à sable (fpdf2) (E, T) | Version publiée avant le 3 octobre, empreinte SHA-256 vérifiée (`--require-hashes`), pur Python ; bac à sable inchangé (sans réseau, utilisateur dédié, gVisor en production) ; batterie d'attaques repassée : 27/27 bloqué | F | `scripts/sandbox-attack.sh` |
| Agent qui prétend ne pas avoir d'outil après un échec (réponse trompeuse) | Règle de la plateforme : dire quel outil a échoué ou n'a rien donné ; recherche vide signalée dans l'activité (« Aucun résultat »), sans être une erreur | M | `web-tools.test.ts`, `activity.test.ts`, `e2e/activity.spec.ts` |

### 3.4 vicies Bibliothèque de connaissances (31 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Lecture des documents d'un agent privé par un membre (I) — **corrigé** : avant, une base d'agent était lisible de toute l'organisation au niveau de la base de données | Une base se lit si l'on en est l'auteur, si elle est partagée (personne, groupe, organisation), ou au travers d'un agent qu'on peut voir ou d'un de ses projets ; règle portée par la RLS | F | `store.integration.test.ts` (connaissances : agent privé, puis partagé) |
| Administrateur qui lit les documents privés d'un membre (I) | Les administrateurs ne lisent pas d'office les bases ; ils ne peuvent pas s'ouvrir une base par un partage (seul l'auteur partage une base) | F | `store.integration.test.ts` (mutations vérifiées : lecture d'office, partage par l'administrateur) |
| Exposer une base à toute l'organisation en la rattachant à un agent partagé (E) | Rattacher une base à un agent exige de pouvoir modifier l'agent ET la base (règle de la base de données, fonction `snowfall_knowledge_can_edit` pour éviter la récursion des règles) ; refus tracé | F | `store.integration.test.ts`, `knowledge.routes.test.ts` (403 tracé ; mutation vérifiée) |
| Éditeur d'une base qui s'en approprie le partage (E) | L'auteur est immuable (déclencheur) ; supprimer et partager : l'auteur seul ; l'éditeur ajoute, range, renomme | F | `store.integration.test.ts` |
| Dossiers en boucle ou trop profonds (D) | Déclencheur : jamais dans soi-même ni un descendant, 8 niveaux ; dossier et document toujours de la même base (clés composées) ; 200 dossiers par base | F | `store.integration.test.ts` (mutation vérifiée) |
| Document déplacé vers une autre base (T) | Interdit (déclencheur) : ses chiffrés sont liés à sa base | F | trigger `knowledge_sources_base_fixed` |
| Noms de bases et de dossiers en clair (I) | Chiffrés (AAD liée à l'organisation, la base, le dossier) ; refusés en clair par la base ; rechiffrés par la rotation (couverture vérifiée par les contraintes) | F | `store.integration.test.ts`, `rotation.integration.test.ts` |
| Migration qui perd ou expose des documents (D, I) | En quatre étapes (ajout, reprise, retrait, contrôles) ; chaque base reprise garde ses documents, son auteur et son rattachement ; vérifié sur une base jetable avec des données à l'ancien format | F | essai documenté dans le RUNBOOK § 42 |

### 3.4 novodecies Poste de développement : services isolés joints par un pont local (31 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Bac à sable, OCR ou décision joints depuis le réseau en développement (E) | Pont publié sur 127.0.0.1 seulement ; services toujours sans réseau ; l'API n'accepte que `tcp://127.0.0.1`, `localhost` ou `[::1]`, et refuse `tcp://` en production (socket Unix exigé) | M : en développement, tout processus local du poste peut joindre le pont | `local-endpoint.test.ts` |
| OCR inopérant en production malgré des tests verts (D) | Le service sans privilège écrivait dans un dossier déjà cédé à l'utilisateur de lecture ; corrigé (fichier écrit avant la cession, ménage fait par cet utilisateur). La CI lance désormais les tests OCR avec les seuls privilèges de la production | F | `ocr_test.py` (CI, `--cap-drop ALL` + 4 privilèges) |
| Décision locale qui ne démarre pas en production (D) | `/tmp` en mémoire appartenait à root (0700) alors que le service tourne sous 10201 : plantage au démarrage. Corrigé dans les deux compose (`uid=10201`) ; la CI monte désormais le même `/tmp` et retire tous les privilèges | F | CI (« Tests du service de décision ») |

### 3.4 octodecies Activité d'une réponse, citations et icônes des sites (31 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Fuite de lecture vers un tiers par les icônes (I) : le navigateur qui charge `google.com/s2/favicons?domain=…` ou le site lui-même dit qui lit quoi | Icônes récupérées par le serveur (`safeFetch` : adresse publique, proxy de sortie, domaines autorisés de l'organisation, 64 Ko) et servies depuis `/api/favicons/:domain` ; CSP `img-src 'self'` inchangée | F | `activity.spec.ts` (aucune requête hors Snowfall), `favicon.test.ts` |
| Icône piégée (T) : SVG avec script, HTML déguisé, type annoncé trompeur | Type reconnu par les octets (PNG, ICO, JPEG, GIF, WebP), jamais SVG ; `nosniff`, `CSP default-src 'none'; sandbox` | F | `favicon.test.ts`, `runs.routes.test.ts` (« icône d'un site ») |
| Serveur utilisé comme relais vers le réseau interne (SSRF) par la route des icônes (E) | Nom de domaine public seulement (ni IP, ni port, ni chemin, ni nom sans point), puis les contrôles de `safeFetch` ; 240 appels par minute ; aucune récupération pour une organisation qui ne sort pas sur le web (ni recherche web, ni import de liens) | F | `favicon.test.ts`, `runs.routes.test.ts` (aucune requête pour 127.0.0.1, localhost, port, nom interne) |
| Inférence entre organisations par le cache des icônes (I) : « cette icône répond vite, une autre organisation a lu ce site » | Cache par organisation | F | `favicon.test.ts` |
| Texte piégé dans l'activité (T) : titre de page ou requête qui imite l'interface | Libellés en texte brut (jamais Markdown ni HTML), une ligne, sans caractères de contrôle, bornés ; identifiants et noms d'outils contrôlés | F | `activity.test.ts` (API) |
| L'activité garde ce qui a été lu (I) | Libellés, numéros, durées et extraits de 280 caractères au plus ; jamais le contenu des pages, documents ou résultats ; chiffrée (AAD liée au message), refusée en clair par la base, rechiffrée par la rotation ; absente des partages et exports | F | `store.integration.test.ts`, `runs.routes.test.ts`, `rotation.integration.test.ts` (couverture tirée des contraintes ; mutation vérifiée) |
| Lecture d'un document par la route « ouvrir au passage » (`/knowledge/sources/:id/passages`) sans en avoir le droit (I) | Mêmes droits que le téléchargement : la RLS de la base de connaissances (base de projet : son auteur seulement) ; consultation journalisée (`knowledge.source_view`) ; texte rendu en texte brut | F | `knowledge.routes.test.ts`, `store.integration.test.ts` (connaissances : autre utilisateur → rien) |
| Signalement de citation détourné (T) | Devient un 👎 commenté ordinaire (1 000 caractères, chiffré) ; partagé à l'auteur de l'agent seulement avec l'accord habituel | F | `activity.spec.ts` |
| Activité qui grossit sans fin (D) | 80 étapes, 80 sources, 20 numéros par étape | F | `activity.test.ts` (API) |
| Citation qui pousse vers un faux site (T) | La carte ouvre l'adresse de la source (moteur ou utilisateur), jamais un lien écrit par le modèle ; `noopener noreferrer`, `referrerpolicy=no-referrer` ; les liens du texte gardent la règle des domaines vérifiés | F | `activity.spec.ts` |

### 3.4 septdecies Administration › Sécurité : journal et conservation (30 octobre)

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Lecture du journal d'une autre organisation, ou par un membre (I) | L'application n'a toujours QUE le droit d'écrire dans `audit_events` ; lecture par `snowfall_audit_log()` qui vérifie en base le rôle owner/admin et ne rend que l'organisation du contexte ; route réservée aux administrateurs, refus journalisés | F | `security.integration.test.ts` (membre, autre organisation, lecture directe refusée ; mutation vérifiée), `security.test.ts` |
| Injection par les filtres du journal (T) | Catégories `^[a-z_]{1,40}$` (API et base), curseur daté + UUID, paramètres inconnus refusés | F | `security.test.ts`, `security.integration.test.ts` |
| Export CSV piégé (formule exécutée à l'ouverture dans un tableur) (T) | Toute cellule commençant par `= + - @` (ou tabulation) est neutralisée ; export borné à 5 000 lignes et journalisé | F | `security.test.ts` (« =HYPERLINK… ») |
| Effacement de traces par la conservation (R) | Changement de durée journalisé ; chaque conversation purgée journalisée (`conversation.purge`, raison `retention`) ; le journal lui-même est en ajout seul (trigger) et n'est jamais purgé par l'application | F | `security.test.ts` (purge journalisée) |
| Purge qui lit ou efface au-delà de son périmètre (I, D) | File sans contenu (`conversation_activity`) tenue par trigger ; seules les organisations qui ont fixé une durée ; effacement sous la RLS de chaque auteur ; temporaires exclues (purge propre) ; conversation d'une tâche planifiée jamais échue tant que la tâche existe, même en pause (sinon la tâche disparaissait avec elle, par cascade) | F | `security.integration.test.ts` (dont tâche en pause ; mutation vérifiée) |
| Adresses IP des membres visibles des administrateurs (I) | Finalité : sécurité (connexions, refus) ; visibles dans le détail d'un événement et l'export seulement | M : donnée personnelle, à mentionner dans le registre des traitements | — |

### 3.5 Artifacts

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Script du modèle exécuté dans l'application (E, I) | iframe sandbox sans same-origin, CSP propre, scripts seulement sur clic, panneau recréé à chaque ouverture | F | tests d'écran, essais navigateur |
| Message forgé par le cadre (T) | Seuls les messages du cadre affiché sont acceptés ; SVG renvoyé seulement téléchargé | F | revue, `ArtifactPanel.tsx` |

### 3.6 Fournisseurs d'IA et traces

| Menace | Mesures | Résiduel | Preuve |
|---|---|---|---|
| Conservation ou réutilisation par le fournisseur (I) | Liste blanche par organisation, contenus minimisés, local pour le confidentiel | **M** : contrats (DPA) à signer | AIPD |
| Copie des données dans les traces (I) | Langfuse interne, masquage, rien pour le confidentiel, 30 jours | F | `tracing.test.ts` |

## 4. Risques résiduels prioritaires

1. **Injection de prompt, détection limitée** (M) : l'exfiltration est couverte par la règle de deux, le marquage des contenus externes et la politique des liens ; la détection heuristique n'attrape que les injections recopiées. Reste : un document interne piégé peut orienter le premier appel sortant. Classifieur local mesuré (Laya) : 11/12 attaques, mais 6/12 faux positifs sur v2 — non déployé.
2. **Contrats des fournisseurs d'IA** (M) : DPA, localisation, non-conservation.
3. **Connecteurs en jeton partagé** (M) : préférer le mode OAuth (compte de chacun) pour les outils qui écrivent ; les connecteurs OpenAPI n'ont pas encore ce mode.
4. **gVisor non vérifié sur l'hôte de production** : à faire avant d'ouvrir l'interpréteur.
5. **Pas de test d'intrusion externe** : dossier de cadrage prêt (`PENTEST_SCOPE.md`).
6. **Compétences venues d'ailleurs** (M) : une compétence est une consigne, par nature ; ses textes comptent comme données internes (règle de deux), pas comme contenu non fiable. Une compétence téléchargée sur internet puis importée garde donc la confiance d'un document de l'organisation : à relire avant de la confier à un agent.
