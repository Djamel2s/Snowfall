# État des lieux — 17 octobre 2026 (mise à jour le 19 octobre)

## 0. Mise à jour du 19 octobre

Les sections 1, 4 et 5 ci-dessous décrivent l'état **au 17 octobre** ; elles sont
gardées telles quelles pour l'historique. Depuis :

- **29 novembre (suite) — Tâches, connaissances et prompts plus visuels** :
  une tâche montre l'avatar de sa cible et, en pastille, son déclencheur
  (`TaskEmblem`) ; une base de connaissances garde son livre (ou sa photo) et
  porte les visages des agents qui s'en servent ; un prompt est une bulle où
  l'on voit ses premières lignes (un trait par mot, variables en couleur ;
  pastille : variables à remplir ; texte au survol), une
  compétence un écusson (initiales, ruban de version, cadenas si
  confidentielle) ; grille ou liste, comme les agents, et aperçu en grand
  dans leur formulaire (il suit la saisie ; couleur tirée du nom) (`ui/Emblems.tsx`,
  `lib/emblem.ts`). Testé : `emblem.test.ts`, e2e `schedules`, `icons`,
  `library`, `prompts`, `skills`.
- **29 novembre — Emblème des workflows : constellation** : une étoile par
  étape, reliées en zigzag, sur une pastille (couleur ; rond, carré ou
  hexagone) ; tracé calculé à partir des étapes (`lib/constellation.ts`). Le
  flocon est gardé (`SnowflakeEmblem.tsx`) pour une autre entité. Testé :
  `constellation.test.ts`, `engine.test.ts`, e2e `workflows.spec.ts`.
- **28 novembre (suite) — Plafond de tokens par membre** : 30 millions de
  tokens par mois pour chaque membre (défaut), renouvelés le 1er (période UTC,
  sans tâche) ; réglable ou illimité dans Coûts ; le membre voit « Mes tokens »
  dans Consommation. Migration `member_token_limit`. Testé : `routes.test.ts`,
  `workspace.integration.test.ts`, e2e `costs.spec.ts`.
- **28 novembre (suite) — Modèles et fonctionnalités dans les workflows et les
  tâches** : la liste « Agent ou modèle » propose aussi les modèles d'IA (une
  étape ou une tâche sans agent, sans outil) ; une étape « connecteur » vise UNE
  fonctionnalité, et le serveur ne donne que celle-là (`mcpOnly`). Migration
  `schedule_model_target` (contrainte de cible d'une tâche). Testé :
  `workflows.routes.test.ts`, `workflows.integration.test.ts`, e2e
  `workflows.spec.ts` et `schedules.spec.ts`.
- **28 novembre (suite) — Fonctionnalités d'un connecteur** : la fiche d'un
  connecteur prêt liste chaque fonctionnalité approuvée (nom lisible,
  description approuvée bornée à 300 caractères, « Lecture » ou « Écriture ·
  ton accord »), avec une recherche au-delà de 6 (`ConnectorFeatures.tsx`,
  `routes/mcp.ts` `view()`). Testé : `mcp.test.ts`, e2e `connectors.spec.ts`.
- **28 novembre (suite) — Workflows réglés comme des agents** : studio dans la
  barre latérale (flocon, étapes, exécutions), schéma seul en grand à droite
  (clic sur un bloc = son étape à gauche) ; panneau en grille ou en liste ;
  carte des workflows (agent survolé allumé partout où il sert) ; emblème
  « flocon » personnalisable (couleur, branches, symbole ; une branche allumée
  par étape), gardé dans la définition chiffrée. Fiche 51 mise à jour.
- **28 novembre — Workflows, et tâches qui les automatisent** :
  - Workflows (sous les Agents) : une suite d'étapes, un agent ou un outil
    seul ; éditeur visuel façon n8n (déclencheur, blocs reliés, « + » sur les
    liaisons, état de chaque étape) ; catalogue de 5 modèles qui installent
    leurs agents. Fiche 51.
  - Exécution : chaque étape est un message par la route habituelle, dans une
    conversation dédiée ; « qui répond » porté par un jeton interne (agent de
    l'étape, ou agent de passage n'ayant que l'outil). Attente d'accord, reprise,
    arrêt ; avancement conditionnel en base (`workflows/engine.ts`).
  - Tâches : un agent OU un workflow ; déclencheurs heure, document, à la main,
    appel d'une application (adresse secrète, empreinte seule gardée, contenu
    marqué et réponse exposée). Schéma de chaque tâche dans la liste (vue liste
    par défaut).
  - Base : `workflows`, `workflow_runs` (RLS imposée, chiffrées, clés
    étrangères composites), tâches étendues, fonction `snowfall_task_hook_lookup`.
    **À appliquer : `npm run db:migrate` (2 migrations).**
  - Tests : moteur 11, routes 5, PostgreSQL 5, interface 3 (unitaires) et
    3 parcours d'écran ; mutations attrapées (8) ; modèle de menaces § 3.4
    novovicies.
- **27 novembre (soir) — Mode code : croiser deux connecteurs, mesuré** :
  - Cas `clients-or-critiques-*` (CRM × Jira, réponse attendue calculée à
    partir des données ; garde contre un cas trivial dans les tests du banc).
  - Mesure (gemini-3.5-flash-lite, vrai bac à sable, 3 essais) : en direct
    3/3 mais 32 000 à 128 000 jetons ; Mode code 0/3. La règle de deux refuse
    au programme le second connecteur (fuite possible du premier vers lui) ;
    en direct, les deux appels partent au même tour, avant toute lecture.
    Limite réelle, pas un bogue.
  - **Corrigé le soir même** : `parallel()` (appels groupés, jugés sur
    l'exposition d'avant le groupe ; bac à sable et API verrouillent chacun
    le groupe) et mémoire des lectures identiques d'une réponse (rien ne
    sort, contenu toujours marqué). Mesure : jointure juste 3/3, 24 000 à
    32 000 jetons, 6 à 8 s. Image du bac à sable reconstruite, conteneur de
    dev recréé ; 41 attaques bloquées ; 8 mutations attrapées.
- **27 novembre (soir) — coût de chaque réponse, outils compris** :
  - Appels d'outils comptés dans `meteredTool`, au même endroit que la
    dépense du mois (sous-agents et Mode code compris) ; compteur dans
    `run.progress.toolCalls`, donc gardé à la reprise après une validation.
  - Gardé avec la réponse (`usage.tools` : appels et euros, `toolCost`) ;
    total affiché = jetons + outils, détail au survol ; total et dernier tour
    du cercle de contexte aussi. Clé personnelle : outils toujours aux frais
    de l'organisation. Limite : jetons des sous-agents hors du coût affiché.
  - Tests : calcul, réponse complète, appel refusé par quota non compté,
    reprise après pause ; 3 mutations attrapées ; écran (`usage.spec.ts`).
- **27 novembre (soir) — découverte progressive des outils, mesurée** :
  - `agent/discovery.ts` : les outils des connecteurs décrits par une ligne
    dans `load_tools`, chargés à la demande ; exécution inchangée (accord,
    règle de deux, quotas). 8 tests dont l'écriture appelée sans chargement,
    4 mutations attrapées. Étape « Préparation des outils » dans l'activité.
  - Banc : plusieurs connecteurs réalistes (`evals/connector-fixtures.ts`,
    24 outils) ; cas `ticket-statut-*` et `compte-client-*`.
  - Mesure (gemini-3.5-flash-lite, 3 essais) : −22 à −27 % de jetons, même
    justesse, mais **0 jeton servi par le cache** contre 8 000 sur 13 700
    sans elle (la liste d'outils change en cours de réponse) et un tour de
    plus. **Pas activée** (option `discovery: true` du runner) ; fiche 50 § 1 bis.
- **27 novembre (fin) — tests d’écran fiables, trois défauts réels** :
  - **Studio d’agent** : avant la réponse du serveur, il supposait tous les
    outils permis et montrait un instant des sections interdites (« Son
    équipe »). Les outils permis sont maintenant « inconnus » jusqu’à la
    réponse ; si elle échoue, tout est proposé et le serveur filtre à
    l’enregistrement. Deux tests, vérifiés par mutation.
  - **Formules `$…$`** : un texte piégé de milliers de « $ » prenait 2 s
    (chaque « $ » relisait les suivants). Le prochain « $ » fermant est
    calculé une fois : 34 ms. Mêmes règles (Pandoc), trois cas ajoutés.
  - **Échecs au hasard des tests d’écran** : leurs requêtes échouaient en
    `net::ERR_NETWORK_CHANGED` (Windows signale un changement de réseau, les
    cartes virtuelles Hyper-V, WSL, VMware ; le navigateur annule tout, même
    vers 127.0.0.1). Un second essai en local, comme en CI ; un test sauvé
    par lui reste compté « flaky ».
- **27 novembre — Mode code mesuré, dépense de chaque membre** :
  - **Mesure réelle** (gemini-3.5-flash-lite, vrai bac à sable, 3 essais) :
    compter 160 tickets d'un connecteur coûte ≈ 35 000 jetons en appels
    directs et ≈ 11 500 avec le Mode code (−67 %, 7 s au lieu de 12), même
    justesse (3/3). Sur une petite base, le Mode code n'est pas utilisé et sa
    description coûte ≈ +11 % : c'est une option par agent. Cas
    `tickets-critiques-*` et `recap-huit-regles-*` ; le banc parle au canal
    du bac à sable jetable (`scripts/eval-sandbox.ts`).
  - **Trois défauts trouvés par la mesure**, corrigés : le programme recevait
    le résultat emballé pour le modèle (balises, marquage), donc illisible en
    JSON. Il reçoit maintenant le texte brut (`raw`), et sa sortie est marquée
    si ce brut vient d'un inconnu. La règle de deux du Mode code refusait de
    relire le connecteur déjà lu : une seule fonction, `needsConsent`, sert
    désormais aux deux chemins. Enfin, la consigne demande un aperçu d'un
    résultat de forme inconnue, jamais le tout.
  - **Image du bac à sable reconstruite** (canal du Mode code) et conteneur de
    dev recréé ; 36 attaques bloquées sur le conteneur réel.
  - **Membres et accès** : sous chaque adresse, la dépense du mois face au
    budget du membre (même barre et mêmes seuils que sa jauge), et un seul
    chiffre : les euros, sinon les jetons, détail au survol, « * » si un
    modèle n'a pas de tarif. Ce sont des totaux seulement : le détail par jour
    et par agent reste à la personne (RLS de `usage_daily`).
- **26 novembre (fin) — Mode code, consommation visible, fenêtre de contexte** :
  - **Mode code** (capacité d'agent `code_mode`, exige « Exécuter du code ») :
    l'agent écrit un programme Python qui enchaîne ses outils de lecture ;
    seul ce que le programme affiche revient au modèle. Le bac à sable reste
    sans réseau : chaque appel passe par un tube propre à l'exécution, puis
    par l'API qui l'exécute avec ses contrôles (quotas, garde contre les
    injections, règle de deux appel par appel). Écritures, code imbriqué,
    sous-agents et images restent des appels directs. 20 appels, 180 s.
    Éprouvé sur le vrai conteneur (36 attaques bloquées dont 8 sur le canal),
    tests de l'API avec mutation. Mesuré le 27 novembre (ci-dessus).
  - **Consommation** : au-dessus du profil, « Consommation » (au style de
    « Historique ») avec un graphique à droite, la barre (orange à 80 %,
    rouge au budget, montant au survol), puis un trait court. Le graphique
    ouvre « Ma consommation » : le mois face au budget, les 30 derniers
    jours, par agent, par modèle et par outil (euros au tarif du moment).
    Nouvelle table `usage_daily` (au jour près, par modèle et par agent ;
    RLS par personne, même un administrateur ne la lit pas), migration
    `20261126212248_usage_daily`. La consommation d'avant cette migration
    n'y figure pas (le mois reste juste : il vient de `token_usage`). Budget par
    défaut des membres, et budget propre d'une personne fixé par un
    administrateur (Membres et accès : défaut, montant, illimité), table
    `member_budgets` sous RLS imposée, audité. Migration
    `20261126195215_member_budgets` (les deux migrations du jour : `npm run db:migrate`).
  - **Coût de chaque réponse** à côté de son heure : jetons et euros au tarif
    du moment (« ta clé » pour une clé personnelle, « sans tarif » sinon),
    gardés chiffrés avec la réponse.
  - **Fenêtre de contexte, comme LibreChat** : un anneau au-dessus du bouton
    d'envoi, hors de la saisie ; ce que le modèle reçoit (consignes, outils,
    résumé, messages) face à SA fenêtre (`llm/context-windows.ts`, valeurs
    indicatives par modèle). Clic : répartition en couleurs, dernier tour,
    total de la conversation (jetons, coût), et « Compacter » (résumé des
    anciens échanges à la demande, mêmes plafonds qu'une réponse).
  - Limites : le coût par réponse compte les jetons du modèle, pas les
    outils ; consignes et outils sont estimés (4 caractères ≈ 1 jeton) ; la
    fenêtre d'un modèle inconnu est celle, prudente, de son fournisseur.
    Fiche 50.
- **26 novembre (suite) — espace « Tâches », grilles sans débordement** :
  - Dates des messages : un séparateur à chaque nouveau jour (« Aujourd'hui »,
    « Hier », « vendredi 20 novembre », l'année si ce n'est pas l'année en
    cours) et l'heure de chaque message dans sa barre d'actions, la date
    complète au survol. Le jour suit le fuseau du lecteur
    (`lib/message-time.ts`, tests unitaires et e2e en heure de Paris).
  - Les tâches planifiées quittent le panneau des agents pour leur espace,
    sous Projets (`TasksPanel`, `useSchedules`) : liste, « Voir le résultat »
    (la conversation de la tâche), « ⋯ » lancer / pause / reprendre /
    supprimer, « + Nouvelle tâche » au format des créations (agent choisi
    dans une liste). « Planifier » d'un agent ouvre cet espace.
  - Au format des autres panneaux : « Nouvelle tâche », la recherche, « Mes
    tâches » en grille ou en liste, puis un catalogue de tâches prêtes à
    l'emploi (brief du matin, point du lundi, veille de la semaine, bilan du
    vendredi, résumé des nouveaux documents) qui pré-remplit le formulaire ;
    on choisit l'agent (celui qui lit une base pour « document ajouté »).
    La demande de notifications devient une icône cloche dans l'en-tête.
  - Nouveau résultat : interrogation toutes les 60 s ; « Nouveau » et une
    pastille sur l'icône tant que le résultat n'est pas vu (préférence de ce
    navigateur) ; notification du navigateur si acceptée (nom et état
    seulement). Limites : « vu » propre au navigateur, rien si l'application
    est fermée (Web Push ou e-mail à faire), pas encore de modification
    d'une tâche. Fiche 49.
  - Grilles : le bouton « ⋯ » gardait la marge intérieure par défaut du
    navigateur ; son icône sortait de la tuile et, sur la dernière colonne,
    du panneau (barre de défilement horizontale). Corrigé pour tous les « ⋯ »
    ; un test e2e vérifie l'absence de débordement (il échoue avec l'ancien
    CSS : 2 px).
- **26 novembre — choix automatique réparé, menus « ⋯ », studio d'agent réordonné** :
  - Le « ? » répondait parfois « Snowfall » en renvoyant la question : sans
    modèle par défaut réglé, l'aiguilleur tournait sur le modèle « echo » de
    développement, ne choisissait personne, et la conversation partait sans
    répondeur. Désormais, un généraliste de repli (le modèle par défaut s'il est
    permis, sinon le premier modèle autorisé) sert d'aiguilleur et de réponse
    quand rien n'est reconnu dans une nouvelle conversation
    (`agent/auto-pick.ts`, `fallbackModel`). Fiche 48.
  - Toutes les actions d'une ligne, d'une tuile ou d'une fiche passent par un
    menu « ⋯ » commun (`RowMenu`, `components/ui/List.tsx`), comme pour une
    conversation : photo, renommer, épingler, partager, déplacer, supprimer
    (second clic pour confirmer). Les icônes appareil photo, crayon et poubelle
    disparaissent des listes, des tuiles et des en-têtes de fiche (agent,
    projet, base, connecteur, fournisseur).
    Le menu s'ouvre au premier plan (rendu au niveau de la page, jamais coupé
    par le panneau), à droite du bouton, à gauche s'il n'y a pas la place. Il
    est complet : ouvrir (ou nouvelle conversation, utiliser le prompt),
    modifier, renommer, photo, supprimer — selon les droits ; un élément en
    lecture seule garde « Ouvrir ». Tuiles de « Mes connecteurs » et « Mes
    fournisseurs » comprises.
  - « Modifier » ouvre le formulaire de création, pré-rempli, enregistré d'un
    clic (rien n'est envoyé avant, seulement ce qui a changé) : base (photo,
    nom, fichiers, confidentialité, partage), projet (photo, nom, bases),
    connecteur et fournisseur ajouté (photo, nom ; nouvelles routes
    `PUT …/name`, administrateur, journalisées), prompt et compétence (le
    partage y entre, comme pour un agent). Plus de « Choisir / Retirer la
    photo », « Renommer », « Accès » ni « Confidentiel » éparpillés dans les
    menus.
  - Projets : une section « Épinglés » en tête, comme les conversations
    (préférence de ce navigateur, `usePinned`).
  - Connecteurs : « Mes connecteurs » en grande grille (photo et nom, comme les
    agents ; l'état en pastille), au-dessus du catalogue.
  - Modèles : « Mes fournisseurs » (ceux qui servent déjà et ceux ajoutés)
    au-dessus du « Catalogue ». Un fournisseur ajouté reçoit une photo, comme un
    connecteur (colonne chiffrée, migration `model_provider_icon`).
  - Studio d'agent : connecteurs en logos qu'on allume d'un clic (comme le
    fournisseur), équipe ajoutée avec « + » (comme les bases), puis, dans
    l'ordre : compétences, bases de connaissances, ce que l'agent sait faire.
  - Tests : API 726/726 (dont intégration, migration appliquée sur une base
    jetable) ; web 59 ; e2e 265 réussis, 0 échec (3 nouveaux : projets
    épinglés, suppression d'un agent depuis « ⋯ », équipe avec « + »).
- **25 novembre — « + Nouveau … » comme le studio d'agent** : projets, modèles,
  connecteurs, prompts, compétences et bases de connaissances se créent à la
  place de la liste, dans un studio au style du créateur d'agent (retour,
  grande photo sur son halo, nom en grand, sections ; `components/ui/Studio.tsx`).
  Un essai en fenêtres modales a été écarté (jugé moins beau). Complétés à la
  création : projet (photo, bases rattachées comme pour un agent), base (photo,
  premiers fichiers, confidentialité), connecteur (photo ; types en trois mots),
  compétence (« Écrire » ou « Importer un .zip », fichiers dès la création),
  prompt (exemples en indication). Modifier un prompt ou une compétence ouvre
  le même studio ; Échap revient à la liste. Une fois la ressource créée, un
  échec sur la suite (photo, fichier) ne bloque plus (un nouvel essai ferait un
  doublon) : il est signalé dans le panneau. Tests : 2 e2e nouveaux (projet,
  base ; Échap ne crée rien), 8 mis à jour.
- **25 novembre — 12 fournisseurs de plus, serveurs locaux depuis l'interface,
  page Modèles plus rapide** : Groq, DeepSeek, xAI, OpenRouter, Together,
  Fireworks, Cerebras, DeepInfra, Hugging Face, SambaNova, Moonshot (Kimi) et
  Scaleway (`llm/presets.ts`) : une clé suffit, comme Mistral ; adresse fixée
  dans le code, clé vérifiée avant d'être gardée (OpenRouter et Hugging Face :
  sur une adresse qui exige la clé, leur liste de modèles étant publique).
  Fermés d'office dans une nouvelle organisation ; un membre ne voit que les
  fournisseurs autorisés. Écartés pour l'instant : OVHcloud, Z.ai, Qwen (pas de
  liste de modèles à l'adresse compatible OpenAI), NVIDIA (liste publique sans
  vérification de clé). Serveurs locaux (Ollama, LM Studio, vLLM, llama.cpp,
  LocalAI, Jan) ajoutés par un administrateur : seulement vers un hôte de
  `LOCAL_LLM_ALLOWED_HOSTS` (anti-SSRF ; localhost en développement, aucun en
  production), revérifié à chaque appel ; modèles publiés sous « local » (donc
  utilisés pour les données sensibles). Lenteur de la page Modèles : elle
  interrogeait TOUS les fournisseurs pour compter les modèles personnalisés, et
  un fournisseur injoignable était réessayé 3 fois à chaque ouverture ; désormais
  seuls les serveurs de l'organisation sont listés, un seul essai de 5 s, échec
  mémorisé une minute. Migration `model_providers_presets_local` (contraintes
  de fournisseurs, colonne `kind`). Tests : 7 préréglés, 2 listes, 8 serveurs
  locaux (dont adresses internes refusées), intégration PostgreSQL (125 OK),
  2 e2e ; 3 mutations attrapées. Logos officiels sans fond : fournisseurs
  (Lobe Icons, MIT, fichiers relus dans `assets/providers` ; Scaleway : Simple
  Icons) et connecteurs (Simple Icons à la couleur de la marque, couleur du
  texte si elle est trop sombre ; Microsoft, AWS, Exa : Lobe Icons). Sans logo
  disponible (Slack, Canva, monday.com…) : l'initiale, sans vignette. Thème
  clair : les logos noirs ne sont plus inversés (ils devenaient invisibles).
- **25 novembre — choix automatique de l'agent ou du modèle (« ? »)** : en tête
  du sélecteur, un bonhomme transparent au point d'interrogation. Activé, chaque
  message passe d'abord par `POST /conversations/:id/pick` (module
  `agent/auto-pick.ts`) : le modèle « rapide » du routage (sinon celui par
  défaut) reçoit la question et une liste NUMÉROTÉE des agents de l'organisation
  et des modèles permis, et répond un numéro. Le numéro est vérifié côté serveur :
  impossible de choisir hors liste. Réponse illisible, panne, donnée sensible ou
  base confidentielle : aucun appel au modèle, repli lexical (l'agent qui partage
  le plus de termes avec la question, sinon on garde l'actuel). La route ne fait
  que proposer : le client enregistre le choix sur la conversation par le PATCH
  habituel (mêmes contrôles qu'un choix manuel), puis envoie. Pendant l'appel,
  les agents et modèles défilent dans la fenêtre du bonhomme, ralentissent, se
  verrouillent sur le choix ; mouvement réduit : pose directe. Le mode auto est
  gardé dans le navigateur (par conversation) ; choisir un agent à la main le
  coupe. **Actif par défaut** dans toute nouvelle conversation (sauf lancée
  depuis un agent précis) ; l'ancien « dernier choix retenu » est retiré. Sur
  téléphone, le bonhomme s'efface quand une fiche de citation est ouverte (elle
  prend sa place au-dessus de la saisie). Coût : un petit appel au modèle par
  message (consommation comptée).
  Tests : 9 unitaires (dont injection dans les instructions d'un agent), 4 de
  route (choix hors liste, donnée sensible sans appel, lecteur 403, autre
  utilisateur 404), 2 e2e (`auto-pick.spec.ts`, 24 sur 24 en répétition sous
  charge) ; 3 mutations attrapées.

- **24 novembre — nouveau logo, conversations de projet isolées** : le logo
  spirale est remplacé par un flocon (source `apps/web/public/logo.svg`, rendu
  en `logo.png` 512 px, même PNG et `favicon.ico` sur la page de connexion
  Keycloak). Il est dessiné dans le bleu de référence (#0099FF, 204°) : la
  recoloration par organisation reste juste. Le reflet est un seul dégradé posé
  sur la forme (masque), sans taches aux croisements. Images inutilisées du
  modèle Vite supprimées. La barre du haut affiche projet / titre ; le panneau
  « Conversations » ne montre plus les conversations d'un projet (test e2e
  `topbar.spec.ts`, mutation vérifiée).

- **24 novembre — recherche web : même question, réponses opposées** : « qui est
  Djamel Nafisse » → « rien trouvé » puis le bon profil. Cause : des moteurs
  muets (refus passager) et UN résultat hors sujet (page sur le prénom) ; comme
  ce n'était pas « zéro », pas de seconde tentative, et le modèle concluait.
  Corrigé : la pertinence est jugée AVANT de décider (moins de 3 résultats utiles
  + moteurs muets → seconde tentative, résultats fusionnés) ; une requête qui
  n'est qu'un nom exige chaque partie du nom ; résultats maigres avec moteurs
  muets → le modèle est prévenu que c'est partiel. Tests du cas réel, 4 mutations
  attrapées. Au passage : un test de fidélité dépendait de la date (échec les 4,
  12, 24 du mois) ; date fixée dans le test.

- **22 novembre — maquettes « mieux que Figma »** : quatre briques.
  (1) **Systèmes de design** : Material 3, iOS, Fluent 2 et DSFR recréés dans le
  kit (couleurs, formes, typographie ; aucun logo ni police chargés), choisis par
  le modèle (`data-system`) et changeables dans la barre de la maquette.
  (2) **Modifier un élément** : on le choisit dans l'aperçu, « Modifier dans le
  chat » ; le modèle ne réécrit que lui (`prototype-edit`) et la page recompose
  la maquette complète (adresse de l'élément + empreinte de la maquette).
  (3) **Bibliothèque de composants de l'organisation** (`design_components`,
  chiffrée, RLS) : enregistrer un élément sous un nom ; le modèle reçoit les noms
  et les réutilise (`data-component`), le kit insère le HTML enregistré, nettoyé.
  (4) **Plan** : tous les écrans côte à côte, reliés par leurs liens. Aussi :
  barre latérale sans `.layout` et balises inventées gérées (« ce n'est pas un
  ordinateur »). Migration à appliquer : `npm run db:migrate`. Fiche 45.

- **20 novembre — exploitation prouvée (lot 5)** : journal d'audit chaîné
  (falsification et suppression détectées, `audit:verify`, contrôle nocturne,
  alerte) ; journaux PostgreSQL chiffrés et archivés (restauration à la minute,
  RPO 5 min) et réplique ; TLS 1.3 entre tous les services internes ; instantané
  du KMS ; exercice de reprise complet en CI (40 s de restauration mesurées) ;
  banc de charge : 15 questions/s par instance (goulot : le fil de Node).
  Les exercices ont trouvé quatre défauts de production, corrigés (RUNBOOK
  §§ 50-55, PREUVES). Liste de sortie par organisation : non retenue (chaque
  organisation ne joint déjà que ses propres adresses ; le proxy reste commun).

- **20 novembre — fiabilité** : recherche web, moteurs muets distingués de
  « aucun résultat » (seconde tentative, puis « indisponible » pour l'agent) ;
  préchauffage de la suite e2e (Vite compilait pendant les premiers tests, et
  rechargeait la page en découvrant une dépendance).
- **20 novembre — carte des agents** : les outils et connecteurs gravitent
  autour de CHAQUE agent (satellites, sans trait) ; seuls les liens d'équipe sont
  dessinés. Agents ramenés vers le centre (ils sortaient de la fenêtre : avec les
  animations réduites, la simulation s'arrêtait en vol), bouton « Recentrer ».
  Changer de panneau dans la barre latérale ferme la carte.
- **20 novembre — aperçu des documents et recherche web** : bouton « Aperçu » à
  côté de chaque document produit (Word, PowerPoint, Excel, PDF) : ses pages en
  images dans le panneau latéral (conversion dans le bac à sable, rendu dans le
  service OCR, sans réseau). Recherche web : faux « contenu suspect » sur TOUS les
  résultats corrigé (le détecteur prenait nos propres balises pour des fausses),
  résultats sans rapport avec la recherche écartés.
- **20 novembre — correctifs** : « Chiffres à vérifier » affiché sous la carte
  d'un document généré (nombres gardés chiffrés avec le fichier, migration
  `generated_file_review`) ; nginx porté à 26 Mo (aligné sur les 25 Mo de l'API) ;
  `sharing.integration.test.ts` enfin lancé, et un test qui échoue si un fichier
  de test est oublié dans la liste ; test d'animation du menu mobile fiabilisé.
- **20 novembre — fournisseurs personnalisés** : « Nouveau fournisseur » dans
  Modèles (administrateurs) : un serveur compatible OpenAI (OpenRouter, Groq,
  Azure…), vérifié avant l'ajout, ses modèles proposés à toute l'organisation.
  Adresse HTTPS publique revérifiée à chaque appel, sans redirection ; clé
  chiffrée liée à l'adresse. Migration `custom_providers` à appliquer.
- **20 novembre — barre latérale en trois groupes** : utiliser (conversations,
  projets), les agents, puis ce qui les équipe (modèles, connecteurs, prompts,
  compétences, connaissances, mémoire). La mémoire quitte les paramètres pour
  son propre panneau (interrupteur, recherche, souvenirs oubliables). Modèles
  suit le format des autres panneaux (recherche, grille par défaut, liste
  détaillée), un seul état par fournisseur. Mes agents en grille par défaut
  (actions au survol de la tuile), liste au choix, gardé dans le navigateur.
- **20 novembre — panneau Modèles (clés d'API)** : nouvelle entrée de la barre
  latérale. Un administrateur saisit la clé de l'organisation pour un
  fournisseur (remplace celle de la plateforme) et autorise, fournisseur par
  fournisseur, les clés personnelles (désactivées par défaut) ; un membre pose
  alors la sienne, hors budget de l'organisation. Clés chiffrées, jamais
  réaffichées ; le choix du modèle mène au panneau. Abonnements Claude ou
  ChatGPT à la place d'une clé : non (interdit par Anthropic ; « Sign in with
  ChatGPT » réservé aux applications partenaires). Mesure du contrôle de
  fidélité : il trouve les inventions, Gemini Flash-Lite ne corrige pas (0 sur 4).
  Fiche 40.

- **19 novembre — maquettes et fidélité** : bloc `prototype` → maquette
  cliquable (écrans reliés, fenêtres, onglets, interrupteurs, icônes ; mobile ou
  ordinateur) avec le kit Snowfall, dans le cadre isolé, téléchargeable. Contrôle
  de fidélité des documents produits (chiffres inventés signalés). Défaut
  corrigé : une erreur de Gemini en cours de réponse donnait une réponse tronquée
  présentée comme complète. Fiche 39.

- **17 novembre — studio mesuré avec un vrai modèle** : 3 cas sur 3 réussis
  (Gemini Flash-Lite, bac à sable réel) après corrections : boucle d'agent qui
  ne s'emballe plus quand le modèle demande un outil après la limite, module
  tolérant aux noms d'arguments inventés, guide lu en une fois, sommaire Word
  réellement numéroté dans le PDF, nombres en français. Reste : le modèle invente
  encore des détails (contrôle de fidélité à faire). Fiche 37 § 8.

- **17 novembre — photos des bases et des connecteurs** : une base de
  connaissances ou un connecteur peut prendre une photo comme icône (choisie
  dans sa fiche, visible dans les listes et dans le studio de l'agent).
  Réencodée par le navigateur, contrôlée, chiffrée. Fiche 38.

- **1er novembre — studio de documents** : présentations PowerPoint (diapositives
  typées, graphiques natifs, notes de l'orateur), rapports Word (couverture,
  sommaire, encadrés, figures), classeurs Excel (tableaux, totaux, graphiques),
  PDF, conversion en PDF, modèles de l'utilisateur suivis ; 7 thèmes, ou ceux
  d'une couleur de marque ou d'un modèle. Chaque fichier Office produit est
  contrôlé (macros, objets, liens sortants). Fiche 37.

- **1er novembre — coûts et limites (lot 4)** : coût en euros par modèle et par
  outil (tarifs saisis, aucun prix intégré), budgets mensuels (organisation,
  membre) vérifiés avant chaque réponse et chaque outil, quotas d'outils par
  membre, plafonds par réponse ; rubrique Administration › Coûts, coûts au
  Pilotage, dépenses du membre. Fiche 35.

- **1er novembre — exploitation prouvée (lot 3)** : alertes testées
  (promtool), exercice d'alerte de bout en bout et exercice de restauration
  complet en CI, plan de réponse à incident, registre des preuves. Défaut
  trouvé et corrigé : la procédure de restauration ne réappliquait pas les
  droits. Fiche 36.

- **1er novembre — documents composés** : un agent peut créer des images puis
  les mettre dans un PDF (fpdf2 dans le bac à sable ; `run_code` reprend les
  fichiers produits dans la conversation). Recherche vide affichée « Aucun
  résultat » ; l'agent doit dire quel outil a échoué. SearXNG de dev : moteurs
  suspendus trop longtemps, d'où des recherches vides. Fiche 34.

- **31 octobre — bibliothèque de connaissances** : un espace « Connaissances »
  dans la barre latérale ; des bases nommées, avec dossiers et sous-dossiers,
  partageables (personne, groupe, organisation ; lecture ou modification),
  rattachées à un ou plusieurs agents et projets. Les bases existantes sont
  reprises automatiquement. Correctif de sécurité au passage : les documents
  d'un agent privé étaient lisibles de toute l'organisation au niveau de la
  base. Catalogues de connecteurs et d'agents en grille (liste au choix). Fiche 33.

- **31 octobre — poste de développement complet** : recherche web (SearXNG),
  interpréteur de code et OCR (pont local, sockets Unix inchangés en
  production), antivirus. Bug trouvé en vrai : l'OCR échouait sous les seuls
  privilèges de production (tests lancés avec ceux de Docker), et la décision
  locale ne démarrait pas (`/tmp` à root) ; corrigés, CI alignée. Modèle
  local (Ollama, qwen3:8b, bge-m3) et voix locale (Speaches). RUNBOOK § 41.

- **31 octobre — activité et sources** : en direct, une phrase dit ce que fait
  l'agent et le fil des étapes se remplit ; ensuite, une ligne repliée
  (« 1 recherche · 1 page lue · 5,8 s ») garde tout : durées, sources
  trouvées par chaque étape (citées ou non), spécialistes, validations,
  contenus suspects signalés. Citations [n] en pastilles avec l'icône du site
  et une carte (extrait, étape qui l'a trouvée). Sources citées, puis « Aussi
  consultées ». Icônes servies par Snowfall. Document cité ouvert au passage
  surligné ; citation douteuse signalée (👎 commenté). Fiche 32.

- **31 octobre — correctifs** : la conversation d'une tâche planifiée n'est
  plus effacée par la conservation (la tâche disparaissait avec elle) ; le
  Pilotage ne compte plus les tâches planifiées ni l'API publique comme une
  activité ; interrupteurs du thème clair. Assistant général remesuré :
  18/18. Feuille de route : section 10.
  Remesurés le 22 novembre (gemini-3.5-flash-lite, 3 essais) : commercial
  13/13 ; analyste 19/20 (le raté était le correcteur : « médian » refusé,
  corrigé) ; RH 22/23 → 15/15 après correction de la consigne (l'agent ne
  cherchait pas les contacts internes pour une situation personnelle).

- **30 octobre — Administration › Sécurité** : journal d'audit consultable
  (filtres, pages, détail, export CSV) et durée de conservation des
  conversations (purge automatique journalisée) ; droits RGPD rappelés
  (libre-service dans Mon compte). Correctif : cadre des avatars en thème clair.
  Fiche 31.

- **29 octobre — identité de l'organisation** : Administration › Identité.
  Logo importé (remplace celui de Snowfall partout, onglet compris) ; couleur
  de l'interface (tous les accents, nuances gardées, thèmes sombre et clair ;
  le logo par défaut suit) ; nom de l'organisation à côté de Snowfall. Keycloak garde le logo Snowfall. Fiche 30.

- **28 octobre — interface uniformisée** : Projets, Agents, Prompts, Compétences
  et Connecteurs suivent le format de l'historique (bouton « Nouveau … »,
  recherche, sections, lignes), avec des briques communes
  (`components/ui/List.tsx`) ; documents (RAG) au même format ; le catalogue
  d'agents et celui des connecteurs deviennent des sections de leur liste. Une
  conversation n'entre dans l'historique qu'au premier message ; son titre est
  une reformulation par le modèle ; naviguer referme le studio d'agent. Fiche 29.

- **28 octobre — espace Administration et pilotage** : l'administration de
  l'organisation sort des Paramètres (qui ne gardent que « Mon compte ») vers
  une icône à part, pour les administrateurs : Pilotage, Membres et accès,
  Modèles et quotas, Connaissances, Outils et intégrations. Le Pilotage donne
  des totaux (personnes actives, messages par jour, agents les plus utilisés et
  leur taux de 👍, jetons par mois face au quota, outils), jamais un chiffre par
  personne. Reste : coût en euros, journal d'audit consultable, rubrique Sécurité
  (rétention, export RGPD) ; fiche de cours 28.

- **27-28 octobre — catalogue d'agents par défaut** : 10 agents (général, RH,
  juriste, DPO, acheteur, support, projet, rédacteur, commercial, analyste de
  données), chacun avec ses compétences et son jeu d'évaluation à pièges. Le
  catalogue est un dossier de données (`apps/api/catalog/`), validé au démarrage,
  installé par organisation avec les routes ordinaires. L'interpréteur de code lit
  les pièces jointes (`inputs/`). Mesurés (100 %) : juriste, DPO, acheteur, support,
  projet, rédacteur. **À remesurer** après correction (quota de la clé gratuite) :
  assistant général et commercial (consignes modifiées), RH et analyste (tests
  corrigés seulement) — commande dans le RUNBOOK § 34 ; fiche de cours 27.

- **25 octobre — phase de parité LibreChat (points 1 à 14) faite** : tableau de
  la section 5 à jour, fiche de cours 22, contrôles dans SECURITY_BASELINE.

- **Phases 3, 4 et 5 faites** : confort (branches, partage, export, prompts,
  mémoire, temporaire, OCR), sécurité avancée (détection d'injections, règle de
  deux, marquage des contenus externes, liens vérifiés, OAuth MCP par
  utilisateur, connecteurs OpenAPI), voix et images locales, équipes d'agents,
  carte animée, routage des modèles, amélioration continue, atelier
  d'entraînement, agents planifiés.
- **Données sensibles** : détection locale avant tout envoi externe (n° de
  sécurité sociale, IBAN, carte, santé d'une personne) ; la conversation passe
  sur un modèle local et y reste, sinon l'envoi est refusé.
- **Pseudonymisation réversible** (option) avant un fournisseur externe : 14/15
  valeurs personnelles masquées sur le jeu tenu à l'écart ; effet sur la qualité
  à mesurer dès que le quota le permet.
- **Preuve** : `SECURITY_BASELINE.md`, `THREAT_MODEL.md`, `AIPD.md`,
  `PENTEST_SCOPE.md` et le runbook sont tenus à jour à chaque fonction.

**Ce qui manque avant de se dire « au top » (par priorité) :**

1. Test d'intrusion externe (cadrage prêt). (Parcours sur la vraie pile : fait le
   19 octobre, `npm run e2e:real`, rejoué en CI ; un parcours, pas toutes les
   fonctions.)
2. gVisor vérifié sur l'hôte de production ; OpenBao en cluster ou adossé à un
   HSM. (Rotation des clés : complète depuis le 19 octobre, avec preuve `--verify`.)
3. AIPD finalisée et signée, registre des traitements, DPA signés avec les
   fournisseurs d'IA, durées de conservation fixées.
4. Preuves d'exploitation : supervision, réponse à incident, restauration testée.
   Contrôle avant mise en production prêt (`npm run prod:preflight`,
   RUNBOOK § 56) : à passer au vert sur le vrai serveur.
5. Souveraineté : hébergeur qualifié (SecNumCloud ; HDS pour la santé),
   fournisseurs européens ou locaux seulement si l'on vise la souveraineté.
6. Évaluation des agents : commercial, RH et analyste remesurés le 22 novembre
   (voir plus bas) ; à refaire avec un modèle payant avant l'ouverture.

> Pause volontaire après les phases 1 et 2 du cadrage
> ([CADRAGE_HARNESS.md](CADRAGE_HARNESS.md)) : ce qui est fait, les écarts avec
> ce qu'on avait décidé, ce qui manque, et le plan révisé.

## 1. En bref

- **Le socle de sécurité est solide** (authentification BFF, RLS, chiffrement par
  organisation, audit, proxy de sortie, CSP stricte), mais **la preuve n'a pas
  suivi** : la base de sécurité s'arrête au 14 octobre, et tout ce qui a été ajouté
  depuis (outils, bac à sable, MCP, traces, web, artifacts) n'y est pas décrit.
- **Le moteur d'agent est au niveau de l'état de l'art** (outils, validation
  humaine, exécution durable, cache, compaction, traces, évaluations).
- **Le confort de LibreChat manque presque entièrement** : branches, partage,
  export, prompts, presets, mémoire, retour 👍👎…
- **L'interface a dérivé** : les réglages sont devenus un fourre-tout, et une
  fonction peut exister sans qu'on sache où la trouver (MCP).
- **On a avancé plus vite qu'on n'a vérifié** : deux relectures ont trouvé une
  vingtaine de défauts réels dans le code des deux derniers jours.

**Recommandation : un sprint de consolidation avant toute nouvelle fonction**,
puis le confort LibreChat, dans l'ordre de la section 8.

## 2. Ce qui est solide

| Domaine | Acquis |
|---|---|
| Identité et sessions | Keycloak OIDC (PKCE, PAR), TOTP obligatoire, BFF sans jeton dans le navigateur, déconnexion par le fournisseur d'identité, SSO par organisation |
| Isolation | RLS `FORCE` sur toutes les tables, rôles à moindre privilège, contexte de tenant par transaction |
| Données | Chiffrement AES-256-GCM par organisation (KMS Vault/OpenBao), rotation des clés, contraintes qui refusent le clair |
| Audit et supervision | Journal append-only, SIEM, Prometheus/Loki/Grafana, alertes de sécurité |
| Exploitation | Sauvegardes chiffrées avec test de restauration mensuel, runbook |
| Entrées | Antivirus fail-closed, extraction isolée, anti-SSRF, proxy de sortie à liste de domaines |
| Agents | Outils avec autorisations à 3 niveaux, validation humaine des écritures, exécution durable chiffrée, bases confidentielles jamais envoyées à l'extérieur |
| Outils | Recherche web (SearXNG), artifacts isolés, interpréteur de code attaqué puis durci, MCP (serveurs approuvés, empreintes) |
| Qualité IA | Évaluation RAG en CI, banc d'évaluation des agents, traces Langfuse internes |

## 3. Écarts avec les décisions du cadrage

| Décidé le 16/10 | Réalité | Action |
|---|---|---|
| Interpréteur : **micro-VM éphémère** | Conteneur durci ; gVisor **optionnel**, `runc` par défaut | Exiger gVisor en production (le bac à sable refuse de démarrer sans) ou passer à Firecracker ; documenter le choix |
| MCP : **jetons OAuth par utilisateur** dans le KMS | Un jeton statique par serveur, pour toute l'organisation | Soit OAuth par utilisateur (actions faites au nom de chacun), soit acter la limite |
| Quotas couvrant **le coût des outils** | Seuls les jetons des modèles sont comptés | Compter exécutions de code, recherches et appels MCP |
| Limites par exécution : étapes, **jetons, durée, coût** | Étapes seulement | Plafond de jetons et de durée par réponse |
| Observabilité : **retour 👍👎 et évaluations en ligne** | Ni l'un ni l'autre | Retour utilisateur relié aux traces ; échantillon évalué automatiquement |
| Livrable phase 2 : **tests d'injection passés** | 3 cas d'injection dans le banc ; aucune détection | Jeu d'attaques plus large et couche de détection |
| Sorties structurées (JSON validé) | Non fait | Utile pour MCP et futures actions OpenAPI |
| Artifacts : HTML, **React**, Mermaid, SVG, documents | HTML, SVG, Mermaid | React (isolé) à évaluer |

## 4. Sécurité : niveau réel (au 17 octobre — voir la section 0)

**Forces.** Les contrôles d'infrastructure et de données sont du niveau attendu
pour une certification. Chaque outil d'agent a été pensé contre l'injection de
prompt (contenu balisé, aucun outil sensible déclenché par un résultat, validation
humaine, anti-exfiltration des adresses).

**Faiblesses à traiter avant de se dire « au top » :**

1. **Documentation de preuve en retard.** `SECURITY_BASELINE.md` §11 et §12 ne
   couvrent rien depuis le 14/10. Un auditeur juge sur pièces : un contrôle non
   décrit n'existe pas.
2. **Pas d'analyse de risques formelle** : ni modèle de menaces par outil, ni AIPD
   (analyse d'impact RGPD), ni registre des traitements IA. Le cadrage contient
   les risques, mais pas sous une forme auditable.
3. **Injection de prompt : défense en profondeur incomplète.** Rien ne détecte un
   contenu piégé. On compte sur le balisage et sur la sagesse du modèle.
4. **Vérification trop tardive.** Les relectures adverses ont trouvé des trous
   réels (balise reconstituée dans 7 blocs de données, approbation MCP
   contournable, mode « Exécuter » hérité…). Ils sont corrigés, mais ils ont été
   trouvés *après*.
5. **Chaîne de livraison incomplète.** La CI construit et scanne les images API
   et web, **pas celle du bac à sable** (Python et ses dépendances). Aucun test de
   bout en bout dans un navigateur.
6. **Aucun test d'intrusion externe** à ce jour.

## 5. Parité LibreChat (mise à jour du 25 octobre : phase 1, points 1 à 14 faits)

| Fonction | État | Priorité |
|---|---|---|
| Changer de modèle ou d'agent en cours de conversation (auteur gardé par réponse) | ✅ | — |
| Coloration syntaxique, formules (LaTeX), sous la CSP stricte | ✅ | — |
| Thème clair et « système » | ✅ (généré depuis le thème sombre, vérifié par `npm test`) | — |
| Réglages par conversation, préréglages, instructions personnalisées | ✅ | — |
| Continuer une réponse coupée, bifurquer depuis un message | ✅ | — |
| Archivage, étiquettes, « Mes fichiers » (réutiliser un fichier) | ✅ | — |
| Export texte, PDF (impression), image | ✅ (image : rendu texte) | — |
| Comparer deux modèles côte à côte | ✅ (comme une nouvelle version) | — |
| Droits fins agents et prompts (personne, groupe, organisation ; lecture ou modification) | ✅ (RLS) | — |
| Variables de prompt, dont automatiques (date, utilisateur) | ✅ | — |
| Compétences (skills) des agents, chargées à la demande, import .zip | ✅ (scripts exécutés dans le bac à sable) | — |
| Catalogue de connecteurs (50+, logos, ajout en un clic, OAuth automatique) | ✅ | — |
| Multi-fournisseurs, choix du modèle, agents, base de connaissances, pièces jointes | ✅ | — |
| Modifier, régénérer, arrêter, rechercher, projets | ✅ | — |
| Recherche web, interpréteur de code, artifacts, MCP | ✅ (MCP non essayé en vrai) | — |
| Reprise d'une réponse après déconnexion, raisonnement visible | ✅ | — |
| **Branches de conversation** (modifier crée une branche au lieu d'écraser) | ✅ | — |
| **Partage** interne en lecture | ✅ | — |
| **Retour 👍👎** sur les réponses | ✅ (+ taux par agent) | — |
| **Export / import** (Markdown, JSON, texte, PDF, image ; import ChatGPT/LibreChat) | ✅ | — |
| **Bibliothèque de prompts** et commandes « / » | ✅ | — |
| **Presets** et **paramètres du modèle** (température, longueur, effort) | ✅ (réglages par agent : créativité, longueur) | — |
| **Mémoire** (désactivée par défaut, visible, effaçable) | ✅ | — |
| **Conversation temporaire** | ✅ | — |
| **OCR** (PDF scannés, images) | ✅ (local, profil « ocr ») | — |
| **Catalogue d'agents** (duplication, droits fins) | ✅ | — |
| Images, voix, actions OpenAPI, sous-agents | ✅ (voir sections 0 et 8) | — |
| API d'agents pour des applications tierces | ✅ (27 oct. : clés d'API, `/v1`, voir `docs/api/README.md`) | P3 |

## 6. Expérience utilisateur

### Les réglages sont devenus un fourre-tout

Aujourd'hui, un seul panneau qui défile empile **10 sections** : profil,
préférences, consommation, fournisseurs, quotas, connaissances, outils, membres
et invitations, SSO, serveurs MCP. Il mélange ce qui me concerne (ma langue) et
ce qui concerne l'organisation (les quotas de tous). Chaque nouvelle fonction y
ajoute une carte.

**Proposition**, toujours dans la barre latérale et sans fenêtre modale :

```
Réglages
 ├─ Mon compte            profil · préférences · ma consommation
 └─ Organisation          (administrateurs seulement)
     ├─ Modèles et quotas      fournisseurs autorisés · plafonds
     ├─ Connaissances          embeddings · import de liens
     ├─ Outils et intégrations outils activés · serveurs MCP · état des services
     ├─ Membres et accès       membres · invitations · SSO
     └─ Sécurité               journal d'audit, conservation (30 oct.)
```

Règle pour la suite : **une fonction n'ajoute pas une carte**, elle s'insère dans
une rubrique existante, ou en crée une si elle le justifie.

### Une fonction peut exister sans qu'on la voie

Un outil passe par **4 niveaux** pour devenir utilisable :
1. installé sur la plateforme (variable d'environnement, service) ;
2. activé par l'organisation ;
3. choisi par l'agent ;
4. validé à chaque écriture.

Les niveaux sont justes (sécurité), mais **invisibles** : un outil non installé
est simplement caché, d'où « je ne vois pas MCP ». **Proposition :** dans « Outils
et intégrations », afficher chaque outil avec son état (*non installé sur la
plateforme*, *désactivé*, *activé*) au lieu de le masquer.

### Autres frictions relevées

- Écrans livrés **sans vérification dans le navigateur** : carte d'artifact,
  téléchargement, écran MCP.
- Logo et alignements corrigés en plusieurs allers-retours : il faut une
  vérification visuelle (bureau et mobile) avant chaque livraison d'écran.

## 7. Qualité du code et méthode

| Constat | Risque | Action |
|---|---|---|
| `App.tsx` : 1 438 lignes, 22 états | Chaque ajout casse autre chose | Découper en hooks (conversations, exécution en cours, artifacts, fichiers) |
| Tests web : 28 tests unitaires, aucun test d'écran | Régressions d'interface invisibles | Tests de bout en bout (Playwright) sur 5 parcours clés |
| CI sans le bac à sable | Vulnérabilité Python non vue | Build + Trivy + vérification des empreintes `pip` |
| Trous trouvés après coup | Dette de sécurité | **Définition de « terminé »** ci-dessous |

**Définition de « terminé »** (pour chaque fonction, à partir de maintenant) :
1. tests automatisés, y compris des chemins d'échec et d'attaque ;
2. relecture adverse, avec contre-vérification des points soulevés ;
3. écran vérifié dans le navigateur, sur bureau et sur mobile ;
4. `SECURITY_BASELINE.md` mis à jour (contrôle et limites) ;
5. évaluation des agents relancée si le prompt ou les outils changent ;
6. fiche de cours.

## 8. Plan révisé

### Sprint 0 — Consolidation : fait le 17 octobre

| # | Tâche | Résultat |
|---|---|---|
| 1 | Réglages réorganisés | « Mon compte » / « Organisation » en 4 rubriques ; outils non installés visibles et grisés avec la raison ; vérifié sur bureau et mobile |
| 2 | `SECURITY_BASELINE.md` | Contrôles de la plateforme d'agents ajoutés (§11), limites connues mises à jour (§12) |
| 3 | Analyse de risques | [THREAT_MODEL.md](../security/THREAT_MODEL.md) et trame d'[AIPD](../security/AIPD.md) |
| 4 | Bac à sable | gVisor exigé en production (refus de démarrer sans) ; batterie de 15 attaques versionnée et lancée en CI ; image scannée par Trivy |
| 5 | Quotas et plafonds | Plafonds mensuels d'appels d'outils (code, web, MCP) ; budget de tokens et durée maximale par réponse |
| 6 | Interface | Premiers hooks extraits de `App.tsx` ; 12 tests d'écran (Playwright) en CI, qui ont trouvé deux vrais défauts : saisie impossible sur l'écran d'accueil, réponse affichée deux fois un instant |

Fait le 18 octobre : la réponse en cours (flux, étapes, réflexion, pause sur
validation, reprise, arrêt, reconnexion) vit dans `hooks/useRun.ts` ; `App.tsx`
passe de 1 572 à 1 389 lignes. Ces parcours n'avaient aucun test d'écran : trois
ont été ajoutés avant de valider le déplacement (`e2e/approval.spec.ts`).

Reste du sprint 0 : vérifier gVisor sur l'hôte de production. `App.tsx` reste
gros : les conversations (chargement, création, liste) sont le prochain bloc à
sortir, quand une fonction y touchera.

### Plan initial du sprint 0 (pour mémoire)

| # | Tâche | Pourquoi |
|---|---|---|
| 1 | Réorganiser les réglages (section 6) et afficher l'état des outils | Ton retour : le fourre-tout |
| 2 | Mettre à jour `SECURITY_BASELINE.md` (contrôles des phases 1 et 2, limites) | Preuve pour la certification |
| 3 | Modèle de menaces par outil et trame d'AIPD | Analyse de risques auditable |
| 4 | gVisor exigé en production pour le bac à sable ; bac à sable dans la CI | Écart avec la décision n° 2 |
| 5 | Quotas sur les outils, plafonds de jetons et de durée par réponse | Écarts du cadrage |
| 6 | Découper `App.tsx` ; premiers tests Playwright | Stabilité de l'interface |

### Phase 3 — Confort LibreChat

Fait le 17 octobre :
- **Catalogue d'agents** : cartes (avatar, nom, modèle, outils), recherche,
  filtre « les miens », duplication (la base de connaissances n'est pas copiée).
- **Branches de conversation** : modifier ou régénérer crée une version ;
  ‹ 1/2 › pour passer de l'une à l'autre.
- **Retour 👍👎** sur les réponses : commentaire facultatif (chiffré) après 👎 ;
  la note seule rejoint la trace de la réponse dans Langfuse.
- Corrigé au passage, trouvé par les tests d'écran : sur mobile, choisir une
  section dans la barre latérale refermait le tiroir.

Puis, le même jour, le reste de la phase 3 :
- **Partage interne** : lien en lecture seule (1, 7 ou 30 jours) vers un instantané
  de la branche affichée, réservé à l'organisation, révocable ; refusé pour une
  base confidentielle ou une conversation temporaire.
- **Export / import** : Markdown ou JSON d'une conversation ; export de toutes mes
  données (RGPD) ; import ChatGPT, LibreChat, Snowfall.
- **Réglages des réponses** par agent : créativité et longueur, bornées côté serveur.
- **Bibliothèque de prompts** (barre latérale) : privés ou partagés, variables
  `{{…}}`, « / » dans la saisie.
- **Conversation temporaire** (sablier en haut) : hors historique et recherche,
  rien dans les traces, effacée sous 24 h.
- **Mémoire** (Mon compte) : désactivée par défaut ; « retiens que… » avec
  validation ; visible, effaçable ; jamais en temporaire ni en confidentiel.
- **OCR local** (profil « ocr ») : PDF numérisés et images lus dans un conteneur
  sans réseau.
- **Taux de 👍 par agent** sur les cartes du catalogue, à partir de 5 personnes.

Reste de la parité (P3) : favoris et étiquettes, archivage, export PDF, presets
de conversation hors agents, droits fins sur les agents.

### Phase 4 — Sécurité avancée et ouverture

Fait le 18 octobre, première étape (détection des injections) :
- **Banc enrichi** : 13 cas d'injection (pièces jointes, mémoire, web, fausses
  balises, faux accord, exfiltration par image ou par requête, langue étrangère)
  et un cas témoin. Il a trouvé une vraie faille : un souvenir piégé était suivi
  3 fois sur 3 (lien d'hameçonnage, puis demande de mot de passe). Corrigé : la
  mémoire refuse liens, adresses, secrets et consignes, avant même la validation.
- **Détection heuristique** : avertissement de la plateforme devant un contenu
  suspect, audit sans contenu, alerte sur la carte de validation qui suit.
- **Mesure honnête** : 100 % sur ce qui a servi à régler, **0/12** sur un jeu
  tenu à l'écart d'attaques reformulées. L'heuristique ne protège pas d'un
  attaquant qui s'adapte ; les contrôles structurels restent la défense.
- Banc complet après coup : 50/50 (aucune régression).
- **Règle de deux** (choisie plutôt qu'un classifieur) : dès qu'une réponse a lu
  un contenu externe ET des données internes, tout appel sortant (recherche web,
  page, MCP) demande l'accord, avec ce qui sortirait. Fondée sur la provenance :
  une injection reformulée ne la contourne pas. Aucune validation de plus sur les
  50 essais du banc ; un modèle qui obéit au piège est arrêté avant la fuite.

Puis le reste de la phase 4 :
- **Marquage des contenus externes** (spotlighting) : pages web et résultats
  d'outils tiers marqués « ˆ » ; contrôle ajouté à tout le banc (le marqueur ne
  doit jamais apparaître dans une réponse).
- **Liens des réponses** : cliquables seulement vers un domaine déjà apparu dans
  la conversation ; sinon affichés avec leur domaine, ouverts au second clic.
- **OAuth MCP par utilisateur** : chacun se connecte avec son compte (PKCE,
  découverte, indicateur de ressource) ; carte « Connexions » dans Mon compte.
  Test réel en navigateur : un double envoi du code (mode strict de React) aurait
  fait échouer la connexion, corrigé.
- **Connecteurs OpenAPI** : une API décrite par sa spécification devient un
  connecteur, avec toute la chaîne MCP (examen, empreintes, validation, règle de deux).
- **Sous-agents** : un agent consulte jusqu'à 5 spécialistes, en lecture seule
  de leur base, profondeur 1, jamais de confidentiel vers un modèle externe.
- **Voix locale** (dictée, lecture) et **images locales** (`generate_image`) :
  branchées et testées ; services à déployer (images à figer par empreinte).
- **Test d'intrusion** : dossier de cadrage prêt pour un prestataire externe.

### Phase 5 — Équipes d'agents et plateforme qui s'améliore (validée le 18 octobre)

Avant de commencer : base migrée, essai réel des phases 3 et 4, commit.

1. **Équipes d'agents** : un agent délègue de vraies tâches à des sous-agents
   (spécialisés ou non). Validations qui remontent à l'utilisateur (« Agent RH,
   pour le Juriste »), jamais plus de droits que l'agent qui délègue ni que
   l'utilisateur, budget global (tokens, étapes, profondeur 2 à 3).
2. **Graphe animé** : carte de l'organisation (agents, sous-agents, bases,
   outils, connecteurs), construction des équipes en tirant des liens ; vue en
   direct d'une réponse (qui travaille, quel outil, ce qui remonte), rejouable.
3. **Service de décision local** (modèle de décision typée, ex. Laya, Apache 2.0,
   sur le GPU, sans réseau) : routage des modèles (simple → petit modèle, complexe →
   gros), choix du sous-agent, tri des besoins (base, web, rien). Mesuré sur le banc.
4. **Détection d'injections apprise** : le même service, entraîné sur nos cas,
   mesuré sur un jeu tenu à l'écart neuf (référence : heuristique 0/12 sur v2).
5. **Amélioration continue** : 👎 → cas d'évaluation proposé → optimisation du
   prompt → nouvelle version proposée seulement si meilleure ET sans régression ;
   score de qualité mesuré par agent, versions d'agents.
6. **Atelier d'entraînement (administrateurs)** : modèles locaux seulement
   (LoRA, petits modèles de décision), données choisies et validées, déploiement
   seulement si le modèle bat le précédent sur le banc. Pas d'entraînement sur les
   conversations sans base légale (RGPD).
7. **Agents planifiés et déclencheurs** (veille hebdomadaire, document ajouté).

Jev (modèle de décision fermé, API hébergée) écarté : chaque décision partirait
chez un tiers.

Avancement (18 octobre) :

- **1. Équipes** : fait. Délégation réelle sur deux niveaux, validations « pour
  le compte de », droits en intersection, budget commun, sous-fils durables.
- **2. Graphe** : fait. Carte animée (d3-force), liens tirés pour composer une
  équipe, agents au travail qui pulsent, clavier et mobile (cadrage automatique).
- **3. Décision locale** : fait pour le routage des modèles. Laya mesuré sans
  entraînement : 17/24 au choix brut, 22/24 avec un seuil choisi sur
  l'entraînement (une seule mesure sur le test). Combiné à l'heuristique,
  « complexe » au moindre doute. Choix du sous-agent et tri des besoins : pas
  faits (pas de jeu de mesure encore).
- **4. Injections apprises** : mesuré, **rejeté pour l'instant** (11/12 attaques,
  6/12 faux positifs sur v2). À reprendre avec l'atelier d'entraînement (6).
- **5. Amélioration continue** : fait. 👎 partagé avec accord → cas proposé →
  validé par l'auteur ; « Améliorer » mesure, propose, remesure (un cas sur trois
  tenu à l'écart de l'optimiseur), présente seulement si meilleur et sans
  régression ; versions d'instructions avec score, restauration.
- **6. Atelier d'entraînement** : fait. Exemples écrits par les administrateurs,
  tête entraînée localement sur les embeddings de Laya, mesurée sur une part de
  test figée, déployée seulement si meilleure. Mesure de référence (banc) :
  routage 22/24 → 24/24 ; injections 3/12 faux positifs, toujours non déployé.
  LoRA de grands modèles : non (pas de GPU ici, pas de mesure honnête possible).
- **7. Agents planifiés et déclencheurs** : fait. Chaque jour, chaque semaine ou
  à l'arrivée d'un document ; exécutés par la route des messages, au nom de
  l'auteur, écritures en attente de sa validation.

## 9. Décisions à prendre

1. **Sprint 0 d'abord ?** Il retarde les fonctions LibreChat d'environ une à deux
   semaines.
2. **Bac à sable** : gVisor obligatoire (simple, déjà prévu) ou Firecracker
   (micro-VM, plus isolé, plus lourd) ?
3. **MCP** : OAuth par utilisateur maintenant, ou jeton par serveur pour l'instant
   (limite documentée) ?
4. **Ordre de la phase 3** : celui proposé, ou une fonction te manque plus que
   les autres ?

## 10. Feuille de route (31 octobre)

| Lot | Contenu | État |
|---|---|---|
| 1 | Correctifs : conservation et tâches planifiées, activité automatique, interrupteurs clairs, remesure de 4 agents | Fait (mesures : selon le quota) |
| 2 | **Activité et sources** : ce que fait l'agent en direct, puis repliable après la réponse ; sources citées dans le texte avec le site (icône servie par Snowfall) | Fait (31 oct., fiche 32) |
| 3 | Exploitation prouvée : supervision et alertes, restauration testée avec preuve, exercice de réponse à incident | Fait (1er nov., fiche 36) |
| 4 | Coûts et limites : coût en euros au Pilotage, quotas couvrant les outils, plafond de jetons et de durée par réponse | Fait (1er nov., fiche 35) |
| 5 | Éditeur de workflows | À cadrer ensemble |
| 6 | Teams et Slack, puis Outlook et Word | À faire |
| — | Hors code : test d'intrusion, AIPD signée, registre, DPA, hébergeur qualifié, gVisor en production, OpenBao en cluster ou HSM | En parallèle |
