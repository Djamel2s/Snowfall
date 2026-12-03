# 49 — Les tâches planifiées et leurs notifications

## 1. Pourquoi un espace à part

Une tâche planifiée envoie une consigne à un agent chaque jour, chaque semaine,
ou quand un document arrive dans sa base. Le résultat s'écrit dans une
conversation dédiée.

Avant, les tâches vivaient dans le panneau des agents. Le problème : une tâche
n'est pas une propriété d'un agent, c'est un **travail qui tourne sans toi**. On
la cherche pour une autre raison (« qu'est-ce qui a tourné cette nuit ? ») que
quand on cherche un agent (« avec qui je parle ? »). D'où l'espace **Tâches**,
sous Projets, avec :

- la liste de toutes les tâches, leur prochaine exécution et leur dernier état ;
- « Voir le résultat », qui ouvre la conversation de la tâche ;
- un « ⋯ » : lancer maintenant, mettre en pause / reprendre, supprimer ;
- « Planifier » dans le « ⋯ » d'un agent, qui ouvre ce même espace, agent choisi.

## 2. Savoir qu'un résultat est arrivé, sans serveur de notifications

Le serveur garde, pour chaque tâche, la date de sa dernière exécution
(`lastRunAt`). L'interface fait trois choses avec :

1. **Elle regarde régulièrement** (toutes les 60 secondes, et quelques
   secondes après « Lancer maintenant ») : c'est du *polling*, la méthode la
   plus simple. Une alternative serait que le serveur pousse l'information
   (WebSocket, Server-Sent Events) : plus réactif, mais plus de pièces.
2. **Elle se souvient de ce que tu as vu** : pour chaque tâche, la date de la
   dernière exécution regardée, dans le navigateur (`localStorage`). Une
   exécution plus récente que celle-là est « Nouveau ». La pastille sur l'icône
   compte ces nouveautés.
3. **Elle te prévient**, si tu l'as accepté : une notification du navigateur
   (`Notification`) quand une exécution apparaît entre deux passages.

## 3. Les choix de sécurité

| Choix | Pourquoi |
|---|---|
| La notification contient le nom de la tâche et son état, jamais la consigne ni le résultat | une notification s'affiche sur l'écran verrouillé, dans le centre de notifications du système : hors de l'application |
| Les notifications sont demandées par un bouton, jamais à l'ouverture | le navigateur ne redemande pas après un refus ; et on ne demande une permission que quand on en a besoin |
| « Vu » reste dans ce navigateur | c'est une préférence d'affichage, pas une donnée : rien à protéger côté serveur |
| Pas de notification au premier chargement | sinon chaque ouverture de l'application ferait une rafale de notifications |

## 4. Les limites, dites franchement

- **« Vu » ne suit pas d'un appareil à l'autre** : sur ton téléphone, le même
  résultat paraîtra « Nouveau ». Pour le partager, il faudrait l'enregistrer
  côté serveur (une colonne « vu le » par tâche).
- **Pas de notification si l'application est fermée** : le *polling* ne tourne
  que dans un onglet ouvert. Pour prévenir quelqu'un qui n'a pas l'application
  ouverte, il faudrait le *Web Push* (un service worker et une clé VAPID) ou un
  e-mail envoyé par le serveur.
- **Une tâche ne se modifie pas encore** (consigne, horaire) : on la supprime
  et on la recrée. L'API n'a pas encore de route de modification.

## 5. Le bug trouvé en chemin

Première version : la notification ne partait pas pour une tâche **créée après
l'ouverture de la page**. Le code ne notifiait que les tâches déjà connues au
passage précédent, et une tâche toute neuve ne l'était pas. Correction : après
le premier chargement, toute exécution nouvelle compte, même celle d'une tâche
créée depuis. Le test e2e « planifier, lancer, nouveau résultat » l'a attrapé.
