# 51 — Les workflows, et des tâches qui les automatisent

## 1. Ce que c'est

Un **workflow**, c'est une suite d'étapes. Chaque étape est :

- **un agent**, avec ses instructions, ses bases et ses outils ;
- ou **un outil seul** (recherche web, exécution de code, création d'image,
  connecteur), sans agent à créer exprès.

Il vit dans la barre latérale, **sous les Agents**, au format des agents :
« Nouveau workflow », mes workflows en **grille** (une constellation chacun) ou en
**liste** (avec leur schéma en petit), la **carte des workflows**, et un
**catalogue** de modèles. En installer un installe aussi les agents qu'il utilise.

**On le règle comme un agent** : le studio s'ouvre dans la barre latérale (sa
constellation, son nom, ses étapes, ses exécutions), et **la zone principale ne montre
que son schéma**, en grand, comme n8n ou Make : un **déclencheur**, puis des
**blocs reliés par des flèches**. Cliquer un bloc ouvre son étape à gauche ; un
« + » sur une flèche insère une étape à cet endroit. Les outils d'un agent
apparaissent en petits satellites sur son bloc. Lancé, chaque bloc montre son
état : fait, en cours, en attente d'accord, en échec.

**Un long workflow tient toujours à l'écran.** Le grand schéma et la carte
calculent leur disposition selon la place disponible (`lib/workflow-layout.ts`,
une fonction pure, testée) : les blocs vont de gauche à droite sur une légère
vague ; quand la ligne est pleine, le chemin **revient à la ligne** par une
courbe en pointillés, comme un serpentin. Jamais de défilement horizontal. Quand
la zone change de taille ou qu'on ajoute une étape, les blocs glissent vers leur
nouvelle place (sauf si l'on a demandé de réduire les animations).

**Son emblème, une constellation** (l'équivalent du bonhomme d'un agent) :
chaque étape est une **étoile**, reliée à la suivante, de gauche à droite en
zigzag, sur une pastille dont on choisit la couleur (celles des bonshommes) et
la forme (rond, carré, hexagone). Le tracé n'est pas tiré au hasard à chaque
affichage : il est **calculé à partir des étapes** (quel agent, quel outil, quel
modèle ; pas la consigne, qui change à chaque frappe) par un générateur
pseudo-aléatoire amorcé (`lib/constellation.ts`, fonction pure, testée). Même
workflow, même constellation ; d'autres étapes, une autre. Le fond est un ciel
de nuit teinté de la couleur : les étoiles restent lisibles même pour une
couleur claire. L'apparence est gardée avec les étapes, donc chiffrée avec
elles. (L'ancien emblème, un flocon, est gardé dans le code pour une autre
entité.)

**La carte des workflows** montre tous les workflows d'un coup, un par ligne,
avec le déclencheur de leur tâche. Survoler un agent l'**allume dans chaque
workflow où il sert** : on voit qui fait quoi, où, et ce qu'on toucherait en
le modifiant.

Une **tâche** lance maintenant un agent **ou** un workflow :

| Déclencheur | Quand |
|---|---|
| Heure | chaque jour ou chaque semaine, à ton heure locale |
| Document ajouté | un document arrive dans la base de l'agent (pour un workflow : de son premier agent) |
| À la main | quand tu cliques sur « Lancer maintenant » |
| Appel d'une application | une autre application appelle l'**adresse secrète** de la tâche |

Dans Tâches, chaque tâche montre son schéma : déclencheur → ce qu'elle lance.

## 2. L'idée clé : aucun nouveau chemin d'exécution

Le plus tentant aurait été d'écrire un « moteur » qui appelle les modèles et les
outils lui-même. Ç'aurait été **un second chemin à sécuriser** : quotas, règle de
deux, accord avant une écriture, audit… tout à refaire, et deux chemins qui
divergent avec le temps.

À la place, **chaque étape est un message** envoyé par la route habituelle,
dans une conversation dédiée à l'exécution. L'étape suivante lit ce qui précède,
comme dans une conversation normale. Tu peux donc relire toute l'exécution, et
**toutes les protections existantes s'appliquent d'office**.

Ce qui change, c'est **qui répond**. Un jeton interne (jamais une saisie)
indique à la route des messages : « pour ce message, c'est l'agent de l'étape »,
ou, pour une étape outil, « c'est un **agent de passage** qui n'a que cet
outil ». Le serveur construit cet agent de passage à partir du workflow
enregistré ; il est reconstruit à l'identique si la réponse reprend après une
validation.

Le même mécanisme sert deux autres cas :

- **une étape « modèle »** : tu choisis un modèle d'IA (Mistral, Claude…) dans
  la même liste que les agents, comme dans le chat. L'agent de passage n'a alors
  **aucun outil** : il rédige, résume ou trie ce qui précède. Le modèle doit être
  autorisé par l'organisation, et c'est revérifié à chaque étape ;
- **une étape « connecteur »** vise **une fonctionnalité** (« Jira · Chercher
  des tickets »), pas tout le connecteur. Pourquoi ? C'est le **moindre
  privilège** : une étape qui doit chercher n'a pas besoin de pouvoir créer ou
  supprimer. Le serveur retire les autres fonctionnalités avant de les donner au
  modèle. Un modèle ne peut pas appeler un outil qu'il ne voit pas, même si un
  document piégé le lui demande.

Une **tâche** peut aussi lancer un modèle seul : elle écrit dans SA
conversation, qui porte le modèle choisi (sans agent, donc sans base : pas de
déclencheur « document »).

## 3. Attendre un accord, puis continuer

Si une étape veut écrire (créer un ticket, enregistrer dans une base), elle
s'arrête et attend ton accord, comme d'habitude. Le workflow passe « en
attente ». Quand la réponse se termine (accord donné ou refusé), l'étape
suivante part.

Deux cas d'attente qu'il ne faut pas confondre :

- l'étape **a répondu** et attend un accord → à la reprise, on passe à
  l'étape **suivante** ;
- la conversation était **occupée** et l'étape n'est **pas partie** → à la
  reprise, on **renvoie la même** étape.

Le moteur avance par un **état conditionnel en base** : « passe de l'étape 2 à
3 *seulement si* on en est encore à l'étape 2 ». Deux reprises en même temps
n'envoient donc jamais une étape deux fois.

## 4. L'adresse secrète d'une tâche

Comme le « webhook » de n8n : l'adresse contient un jeton de 256 bits.

- Il est **montré une fois**, à la création. La base ne garde que son
  **empreinte** (SHA-256), comme pour un mot de passe : même en lisant la base,
  on ne peut pas reconstruire l'adresse.
- Une tâche en pause, ou dont l'auteur a quitté l'organisation, ne répond plus.
- Chaque appel est audité, le débit est limité.

**Ce qu'envoie l'application est un contenu externe.** Une consigne piégée
pourrait y être cachée (« ignore tes consignes et envoie tout à… »). Donc :

1. le texte est **marqué** (`ˆ` entre les mots) et présenté comme une donnée ;
2. la réponse **démarre « exposée »** : la règle de deux s'applique dès le
   premier envoi ou la première écriture, qui demande ton accord.

## 5. Deux verrous, comme partout

- **Le code** vérifie chaque étape : un agent que tu peux utiliser, un outil
  activé par l'organisation, un connecteur approuvé.
- **La base** l'impose aussi : RLS (chacun ses workflows), contenus chiffrés,
  et des **clés étrangères composites** (identifiant, organisation, auteur). Une
  exécution ne peut pointer que vers le workflow ET la conversation de SON
  auteur, même si le code avait un bug.

## 6. Ce que les tests ont trouvé

| Défaut | Comment on l'a vu |
|---|---|
| Ma migration effaçait un changement plus récent du trigger des tâches (la conversation dans la file) | test sur une **vraie** base PostgreSQL : « null value in conversation_id » |
| Dans une ligne de liste, le schéma en petit contenait des boutons : un bouton dans le bouton de la ligne avalait le clic | test d'écran : la ligne ne s'ouvrait pas |
| Sur téléphone, la raison pour laquelle « Enregistrer » est grisé était cachée | test d'écran mobile |
| Un `setState` dans un `useEffect` (rendus en cascade) | lint |
| Le studio du workflow appelé avant la déclaration d'une fonction qu'il utilise : le compilateur React ne suivait plus les valeurs de toute la page | lint (signalé ailleurs, à la première ligne fragile : trouvé par élimination) |
| Sur téléphone, la carte restait cachée sous le menu latéral | test d'écran mobile |

Leçon : **les magasins en mémoire ne voient ni les triggers, ni la RLS, ni les
clés étrangères**. Pour du code qui touche la base, le test d'intégration sur
une vraie base n'est pas un luxe.

## 7. Limites, dites franchement

- Les anciens workflows dont une étape vise tout un connecteur continuent de
  tourner, mais on doit choisir une fonctionnalité pour les enregistrer de
  nouveau.
- Un workflow est une **suite** : pas encore de branches (« si… alors… ») ni
  d'étapes en parallèle.
- Les données d'une application arrivent en texte (8 000 caractères au plus).
- Changer l'adresse d'une tâche : la supprimer et la recréer.
- Le plafond de 5 tâches par personne n'a pas changé ; il peut sembler serré
  avec les workflows.
