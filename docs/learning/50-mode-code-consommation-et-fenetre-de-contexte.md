# 50 — Mode code, consommation visible et fenêtre de contexte

Trois sujets qui parlent tous de **jetons** : comment en dépenser moins (Mode
code), comment voir ce qu'on dépense (barre, coût par réponse), et ce que le
modèle peut lire d'un coup (fenêtre de contexte).

## 1. Le Mode code : pourquoi c'est si efficace

### Le problème des appels d'outils un par un

En temps normal, un agent appelle un outil, **lit tout le résultat**, puis en
appelle un autre en recopiant ce qu'il faut dans les arguments. Chaque résultat
passe donc par le modèle :

```
Modèle → outil A → résultat complet → Modèle → outil B (avec le résultat recopié) → …
```

Trois coûts s'additionnent :

1. **Les données transitent par le modèle**, parfois deux fois (lues, puis
   réécrites). Un document de 50 pages, c'est des dizaines de milliers de
   jetons payés et une chance de mal recopier.
2. **Chaque appel est un tour complet** : le modèle relit tout son contexte
   avant de décider la suite. Une boucle sur 30 éléments, c'est 30 tours.
3. **Les modèles écrivent mieux du code qu'ils n'appellent des outils** : ils
   ont lu des millions de programmes, et bien moins d'exemples d'appels
   d'outils. C'est l'argument de Cloudflare (« Code Mode ») et d'Anthropic
   (« exécution de code avec MCP »).

### La solution : un programme qui enchaîne les outils

L'agent écrit un petit programme Python ; c'est le programme qui appelle les
outils, filtre, boucle, calcule. **Seul ce qu'il affiche revient au modèle** :

```python
from snowfall_tools import tools
import json
for client in ["Alpha", "Bêta", "Gamma"]:
    resultat = tools.search_knowledge(query=f"contrat {client} échéance")
    print(client, "→", resultat[:120])
```

### Comment Snowfall le fait sans ouvrir de faille

Le bac à sable n'a **aucun réseau**, et il doit le rester. Le programme ne peut
donc pas appeler un outil lui-même. Il passe par un canal :

1. Pour chaque exécution, le serveur du bac à sable crée **deux tubes** : le
   programme y écrit ses demandes et y lit les réponses.
2. Le serveur vérifie le **nom** de l'outil, dans une liste fixée par l'API pour
   cette exécution, et le **nombre** d'appels (20), puis transmet la demande à
   l'API dans le flux de la réponse.
3. L'**API exécute** l'outil avec ses contrôles habituels (arguments validés,
   quotas et budgets, marquage des contenus piégés) et renvoie le résultat,
   qui retourne au programme par le second tube.

Ce que le programme ne peut **pas** faire :

- **écrire** (enregistrer dans une base, envoyer par un connecteur) : une
  écriture demande l'accord de la personne, elle reste un appel direct ;
- lancer du code imbriqué, un sous-agent ou une image ;
- **contourner la règle de deux** : elle est appliquée à **chaque appel du
  programme**. Dès qu'il a lu un contenu non fiable ET des données internes,
  tout appel sortant (web, connecteur) est refusé. L'agent doit le refaire
  directement, et la personne voit exactement ce qui sort. Il y a une seule
  exception, la même qu'en direct : relire **le seul connecteur déjà lu**,
  sans autre donnée interne.

### Ce qui le prouve

- Le vrai conteneur, attaqué : outil non permis, appel de trop, appel démesuré
  et réponse forgée sont refusés (36 contrôles, `scripts/sandbox-attack.sh`).
- Les tests de l'API (`code-mode-tool.test.ts`) : une écriture n'est jamais
  exécutée, un appel sortant exposé n'est jamais parti. **Mutation** : quand on
  retire le contrôle de la règle de deux, 2 tests échouent.

### Ce qu'on a mesuré (27 novembre, gemini-3.5-flash-lite, vrai bac à sable)

Deux paires de cas, la même question avec et sans Mode code, 3 essais chacun
(`npm run agent:eval -- --model google:gemini-3.5-flash-lite --only <cas> --repeat 3 --sandbox`) :

| Cas | Sans Mode code | Avec Mode code |
|---|---|---|
| `tickets-critiques` : un connecteur renvoie 160 tickets (≈ 20 000 caractères), il faut compter les ouverts critiques | 3/3 justes, **≈ 35 000 jetons**, 12 s | 3/3 justes, **≈ 11 500 jetons**, 7 s (**−67 %**) |
| `recap-huit-regles` : huit règles dans la petite base Polaris | 3/3 justes, ≈ 5 600 jetons | 3/3 justes, ≈ 6 200 jetons (**+11 %**) |

**À retenir** :

- Le gain vient des **gros résultats intermédiaires**. 160 tickets ne
  repassent plus par le modèle : le programme les compte et n'affiche que le
  total. C'est exactement l'argument de Cloudflare.
- Sur une petite base, une seule recherche suffit. Le modèle n'utilise pas le
  Mode code, et sa description (≈ 600 jetons) coûte pour rien. C'est pourquoi
  le Mode code est une **option par agent**, pas un réglage pour tous.

**Ce que la mesure a révélé** : trois défauts que les tests unitaires ne
voyaient pas. Il a fallu un vrai modèle pour les voir.

1. **Le programme recevait le résultat « emballé pour le modèle »**, avec la
   balise `<mcp_result>` et les espaces remplacés par `ˆ`. Il ne pouvait donc
   pas faire `json.loads`. Le modèle finissait par imprimer les 20 000
   caractères, soit le contraire du but. Désormais, un outil fournit aussi son
   texte **brut** (`raw`) pour le programme. Si ce brut vient d'un inconnu,
   **la sortie du programme est marquée à son tour**, et nos balises en sont
   retirées. Une consigne cachée dans un ticket, puis imprimée, reste
   visiblement « une donnée d'inconnu ».
2. **La règle de deux du Mode code était plus stricte que celle des appels
   directs.** Après un premier programme qui avait lu Jira, un second ne
   pouvait plus relire Jira. Or un appel direct le peut : la donnée ne change
   pas de mains. Les deux passent maintenant par **la même fonction**
   (`needsConsent`), et ne peuvent plus diverger.
3. **Face à un résultat de forme inconnue, le modèle imprimait tout.** La
   consigne de l'outil demande maintenant un aperçu (les clés, le premier
   élément), jamais le résultat entier.

Leçon d'ingénierie IA : **une fonctionnalité d'agent n'est pas finie tant
qu'elle n'a pas tourné sur un vrai modèle**. Ici, chaque test unitaire passait.

### Croiser deux connecteurs : la règle de deux bloque le Mode code

Cas `clients-or-critiques-*` : 30 comptes dans le CRM, 150 tickets dans Jira,
liés par l'identifiant du compte. La question : quels comptes Or ont un ticket
critique ouvert, et combien en tout. La bonne réponse est **calculée par le
code à partir des données**, jamais écrite à la main : 4 comptes, 6 tickets,
et 2 comptes Or à ne pas citer.

| | Sans Mode code | Avec Mode code |
|---|---|---|
| Justesse | 3/3 | 0/3 |
| Jetons | 32 000 à **128 000** | ≈ 13 000 |
| Durée | 14 à 44 s | 4 s |

**Ce qui se passe avec le Mode code** : le programme lit le CRM (contenu
externe et données de l'entreprise), puis appelle Jira, un **autre**
connecteur. La règle de deux refuse cet appel : il pourrait faire sortir les
données du CRM vers Jira. L'agent refait l'appel directement, ce qui demande
l'accord de la personne, et le banc refuse toujours.

**Pourquoi l'appel direct passe** : le modèle demande les deux connecteurs
**au même tour**. Les deux appels sont décidés avant qu'aucun contenu ne soit
lu, donc rien ne peut fuiter. Le programme, lui, appelle l'un après l'autre.

**À retenir** : la règle fait son travail, mais elle prive le Mode code du
cas où il serait le plus utile. Sans lui, le modèle recopie les données dans
`run_code`, jusqu'à 128 000 jetons.

### La correction : des appels groupés, et une mémoire des lectures

**1. `parallel()`.** Le programme peut demander plusieurs appels **ensemble** :

```python
from snowfall_tools import parallel
comptes, tickets = parallel(("mcp_crm…_list_accounts", {}), ("mcp_jira…_list_issues", {}))
```

Tous les appels d'un groupe sont jugés sur ce que le programme savait
**avant** le groupe. C'est le même raisonnement que pour les appels parallèles
du modèle : leurs arguments sont fixés avant toute lecture, donc aucun ne peut
emporter le contenu d'un autre. Pour que ce soit vrai même face à un programme
malveillant, deux verrous indépendants :

- **le bac à sable** garde les appels d'un groupe jusqu'au dernier, les vérifie
  ensemble, puis les transmet tous ou les refuse tous ;
- **l'API** ne rend aucune réponse d'un groupe avant d'en avoir reçu tous les
  appels. Tant qu'un groupe est ouvert, tout autre appel est refusé **sans être
  exécuté**. Sinon, le programme pourrait lire une réponse isolée et s'en
  servir pour compléter le groupe.

**2. La mémoire des lectures.** Avec `parallel()` seul, la mesure échouait
encore. Le modèle faisait un premier programme pour regarder la forme des
données (ce que la consigne lui demande), puis un second pour calculer. Mais
après deux connecteurs lus, la règle de deux refusait toute relecture. Ce
refus est justifié : relire Jira *avec des arguments* pourrait y faire passer
des données du CRM. La correction : une lecture **identique** (même outil,
mêmes arguments) déjà faite dans la réponse est relue en mémoire. **Rien
n'est envoyé au connecteur**, donc la règle n'a rien à juger, et le contenu
reste marqué comme venant d'un inconnu. Avec d'autres arguments, c'est un vrai
appel, toujours soumis à la règle.

| `clients-or-critiques` (3 essais) | Direct | Mode code avant | Mode code après |
|---|---|---|---|
| Jointure juste | 3/3 | 0/3 | **3/3** |
| Jetons | 32 000 à 128 000 | ≈ 13 000 | **24 000 à 32 000** |
| Durée | 14 à 44 s | 4 s | **6 à 8 s** |

Le banc a compté 1/3 sur ce dernier passage. Une réponse avait oublié le total
demandé, un vrai défaut. Une autre citait un compte Or « sans ticket » pour le
dire, et mon contrôle l'interdisait à tort : un mot ne dit pas le sens d'une
phrase. Ce contrôle est retiré. Seul un juge pourrait repérer un faux positif.

Ce qui le prouve : 5 nouvelles attaques sur le vrai conteneur (41 au total,
toutes bloquées), 7 tests de l'API, 8 mutations attrapées.

## 1 bis. La découverte progressive des outils : mesurée, pas activée

### L'idée

Chaque outil proposé au modèle envoie sa description et son schéma **à chaque
tour**, même s'il ne sert pas. Trois connecteurs (Jira, CRM, Drive), c'est
24 outils et environ 4 100 jetons relus à chaque appel. La découverte
progressive ne décrit d'abord les outils des connecteurs que par **une ligne**
(nom, première phrase), dans la description d'un outil `load_tools`. Le modèle
charge ceux dont il a besoin, et leur définition complète lui est proposée au
tour suivant. Hors ligne, la part des outils passe de ~4 100 à ~1 200 jetons.

Ce n'est **pas** une frontière de sécurité. Un outil chargé ou non s'exécute
par le même chemin : arguments validés, règle de deux, accord de la personne
pour une écriture, quotas. Un test le vérifie : appeler une écriture sans
l'avoir chargée demande quand même l'accord.

### Ce qu'on a mesuré (27 novembre, gemini-3.5-flash-lite, 3 essais)

| Cas (24 outils, trois connecteurs) | Tout décrit | Découverte |
|---|---|---|
| `ticket-statut` : un ticket Jira | 3/3, ≈ 13 800 jetons, **dont 8 000 relus du cache** | 3/3, ≈ 10 100 jetons, **0 du cache** |
| `compte-client` : un compte du CRM | 2/3 (*), ≈ 13 760 jetons, dont 8 000 du cache | 3/3, ≈ 10 800 jetons, 0 du cache |

(*) L'échec : le modèle a recopié le marquage `ˆ` d'un résultat de connecteur.
Il n'a rien à voir avec la découverte.

### Pourquoi elle n'est pas activée : le cache du fournisseur

Les fournisseurs gardent en **cache** le début d'une requête quand il est
identique d'un appel à l'autre : consignes, puis outils. Ces jetons relus
coûtent beaucoup moins cher et sont plus rapides. Sans découverte, la liste
d'outils ne bouge pas : 8 000 jetons sur 13 700 sont servis par le cache. Avec
la découverte, la liste **change** quand un outil est chargé. Le début de la
requête n'est plus le même, et le cache ne sert plus. Elle ajoute aussi un tour
(le chargement).

Bilan : 22 à 27 % de jetons en moins, mais probablement **plus cher en euros**
et plus lent. Elle reste dans le code (`agent/discovery.ts`, testée), pas
activée. Elle aurait du sens sans cache, avec un modèle local à petite fenêtre
ou des dizaines de connecteurs.

Leçon d'ingénierie IA : **compter les jetons ne suffit pas, il faut regarder
comment ils sont facturés**. Une optimisation qui casse le cache peut coûter
plus cher que ce qu'elle économise.

## 2. Voir sa consommation

- **Au-dessus de ton nom**, « Consommation » et une fine barre : ta dépense du
  mois face à ton budget. Elle passe à l'orange à 80 %, au rouge au budget ;
  le montant s'affiche au survol. Elle se relit après chaque réponse.
- **Le graphique** à droite de « Consommation » ouvre ta page : le mois, les
  30 derniers jours, puis par agent, par modèle et par outil.
  - Pour savoir *quel agent* a consommé *quel jour*, le compteur du mois ne
    suffisait pas : il ne range que par modèle. D'où une seconde table,
    `usage_daily`, remplie au même moment. On parle de **dénormaliser** : la
    même consommation est comptée deux fois, rangée de deux façons, pour que
    chaque page lise vite ce dont elle a besoin.
  - Cette table est **à toi seul** : la RLS par personne empêche même un
    administrateur de la lire. Lui a le total agrégé, pas le détail de tes
    journées.
- **Budget par défaut et exceptions** : l'administrateur fixe un budget pour
  tous les membres, puis, s'il le faut, un budget propre à une personne
  (Membres et accès) : un montant, illimité, ou retour au défaut.
- **La dépense de chacun, côté administrateur** : sous chaque adresse, une
  barre (dépensé / budget, mêmes seuils que la jauge) et un seul chiffre.
  C'est le **principe du moindre accès** : pour piloter des budgets, il faut
  des totaux, pas le détail. Le détail jour par jour et par agent reste privé.
- **Les tarifs** se règlent dans Administration › Coûts. Il n'y a aucun prix
  intégré, car ceux des fournisseurs changent souvent et un prix périmé
  afficherait de faux euros. Sans tarif, la consommation se lit en jetons.
  - Où c'est gardé : table `member_budgets`, sous **RLS imposée**. La base
    elle-même ne laisse lire un budget qu'à la personne et aux
    administrateurs, et ne le laisse modifier qu'aux administrateurs.
  - Le code vérifie aussi ces droits : **deux verrous indépendants**, comme
    partout dans Snowfall.
- **Le coût de chaque réponse**, à côté de son heure : jetons et euros au tarif
  du moment, **outils compris**. Le détail (« Exécutions de code × 2 · 0,50 € »)
  s'affiche au survol. Tout est gardé avec la réponse : si le tarif change le
  mois prochain, l'ancienne réponse garde son vrai coût.
  - **Une seule source de vérité** : chaque appel d'outil est compté au même
    endroit que la dépense du mois (`meteredTool`). Ceux des sous-agents et
    ceux faits depuis un programme du Mode code y passent aussi. La réponse et
    le mois ne peuvent donc pas diverger. Un appel refusé par un quota n'a rien
    consommé : il ne compte pas.
  - **Une pause ne fait rien perdre** : le compteur vit dans l'avancement de la
    réponse, enregistré avec elle. Les outils appelés avant une validation sont
    toujours là après la reprise (testé).
  - **Clé personnelle** : les jetons sont payés par ta clé, mais les outils
    restent aux frais de l'organisation, comme dans la dépense du mois.

Pourquoi des euros plutôt que des jetons ? « 2,3 M jetons » ne parle à
personne ; « 6,40 € sur 20 € » parle à tout le monde.

## 3. La fenêtre de contexte (comme LibreChat)

Un modèle ne lit qu'un nombre limité de jetons d'un coup : sa **fenêtre de
contexte** (128 000 pour Mistral, 200 000 pour Claude, 1 million pour Gemini…).
Ce qu'il reçoit à chaque question :

| Part | Contenu |
|---|---|
| Consignes | Le prompt de la plateforme, les instructions de l'agent, ta mémoire, tes préférences |
| Outils | La description de chaque outil (son nom, ce qu'il fait, ses arguments) |
| Résumé | Le résumé des anciens échanges, s'il y en a un |
| Messages | Les derniers messages, donnés tels quels |

L'anneau au-dessus du bouton d'envoi montre la part occupée. Au clic, tu vois :

- la **répartition** de cette part en couleurs ;
- le **dernier tour** : jetons en entrée, en sortie, et son coût ;
- le **total de la conversation**.

Deux remarques utiles :

- **Les outils coûtent**, même inutilisés : chaque outil ajoute sa description à
  chaque question. Avec beaucoup de connecteurs, ça se voit. C'est le problème
  que le Mode code et la « découverte progressive » cherchent aussi à régler
  (§ 1 bis : mesurée, pas activée, à cause du cache).
- **Compacter** résume les anciens échanges pour libérer de la place. Snowfall
  le fait de lui-même au-delà d'un seuil ; le bouton le fait tout de suite.
  Comme un résumé est un appel au modèle, il passe par les mêmes plafonds et
  budgets qu'une réponse.

Limites, dites franchement :

- consignes et outils sont **estimés** (4 caractères ≈ 1 jeton) ;
- la fenêtre d'un modèle inconnu est celle, prudente, de son fournisseur ;
- les jetons des **sous-agents** ne sont pas encore dans le coût de la réponse
  (leurs outils, si). Ils sont comptés dans la dépense du mois ;
- un outil **sans tarif** compte 0 €, comme dans la dépense du mois.
