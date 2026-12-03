# 44 — La check-list avant le décollage

Un pilote ne décolle pas « parce que l'avion marchait hier » : il déroule une
check-list. Une mise en production, c'est pareil. La plupart des incidents de
sécurité ne viennent pas d'un bug subtil, mais d'une **erreur d'installation** :
un mot de passe d'exemple jamais changé, une sauvegarde qui ne part nulle part,
un garde-fou coupé en développement et oublié.

## 1. Deux filets, deux moments

- **L'API refuse de démarrer** sur une config dangereuse (HTTP, jeton KMS
  statique, modèle de test). Mais elle ne voit que ses propres variables.
- **`npm run prod:preflight`** regarde ce qu'elle ne voit pas : les fichiers de
  secrets, les certificats, l'hôte (gVisor), et `.env.example` pour repérer un
  mot de passe recopié tel quel.

## 2. Bloquant ou avertissement

On ne met pas tout au même niveau, sinon on finit par ignorer le rouge :
- **Bloque** : ce qui ouvre une faille ou fait perdre des données (secret faible,
  pas de copie hors site, certificat expiré, clé de l'autorité restée sur le
  serveur).
- **Avertit** : ce qui deviendra un problème (certificat qui expire dans moins de
  30 jours, pas de SIEM).

## 3. Un outil de sécurité ne doit pas fuir

Le contrôle lit des secrets pour les juger. S'il les affichait, il deviendrait
lui-même une fuite (terminal partagé, logs de CI). Règle : on affiche le **nom**
(`KEYCLOAK_DB_PASSWORD trop court`), jamais la valeur. Un test le vérifie.

## 4. Pourquoi une fonction pure

La logique ne touche ni disque ni Docker : le script lit tout, puis lui passe.
On peut donc tester chaque erreur d'installation en une ligne, sans serveur :
17 tests, et 7 mutations (désactiver une vérification) toutes attrapées.

## À retenir

- La plupart des incidents sont des erreurs de montage, pas de code.
- Une check-list automatique, rejouable, dont la sortie sert de preuve.
- Séparer bloquant et avertissement.
- Un outil qui juge des secrets ne les affiche jamais.
