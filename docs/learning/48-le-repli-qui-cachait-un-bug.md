# 48 — Le repli qui cachait un bug (le « ? » qui répétait la question)

## 1. Le symptôme

On pose une question avec le choix automatique (« ? ») : la réponse vient de
« Snowfall » et elle répète simplement la question. Aucun agent, aucun modèle
n'a vraiment répondu.

## 2. La cause, en trois étapes

1. **L'aiguilleur n'avait pas de vrai modèle.** Pour choisir qui répond, le
   routeur (fiche 46) fait un petit appel au modèle « rapide » du routage, sinon
   au modèle par défaut. En développement, sans `LLM_DEFAULT_MODEL`, ce modèle
   par défaut est **echo** : un faux modèle qui renvoie le texte reçu (utile aux
   tests, inutile pour réfléchir).
2. **La réponse d'echo n'est pas UN numéro.** Echo renvoie toute la liste des
   candidats (« 1. Agent RH… 2. … »). Le contrôle de la fiche 46 fait son
   travail : plusieurs numéros, réponse ambiguë, on ne devine pas. Repli sur
   les mots-clés : « Bonjour » ne ressemble à aucun agent. Résultat : **personne**.
3. **Personne, c'est echo.** Une nouvelle conversation n'a ni agent ni modèle.
   Envoyée telle quelle, elle est servie… par le modèle par défaut, donc echo,
   qui répète la question. Signé « Snowfall », faute d'auteur.

## 3. Pourquoi on ne l'a pas vu avant

Jusqu'ici, l'interface retenait le **dernier modèle choisi** et l'appliquait à
chaque nouvelle conversation. Ce souvenir servait de répondeur sans qu'on le
sache. Quand le « ? » est devenu le choix par défaut (et que ce souvenir a été
retiré), le trou est apparu.

C'est un piège classique : **un repli implicite masque un cas non traité**. Le
code avait l'air correct parce qu'autre chose rattrapait l'erreur ailleurs.

## 4. La correction

- **Un généraliste de repli explicite** (`fallbackModel`) : le modèle par défaut
  s'il fait partie des modèles autorisés, sinon le premier modèle autorisé. Si
  rien n'est reconnu ET qu'il n'y a pas de répondeur actuel, c'est lui.
  S'il y a déjà un répondeur (suite d'une conversation), on le garde.
- **Le repli doit être un candidat** : jamais un modèle interdit ou d'une autre
  organisation (testé : un repli hors liste est ignoré).
- **L'aiguilleur utilise ce même modèle** quand aucun modèle de routage ni par
  défaut n'est réglé, au lieu d'echo.

## 5. La leçon d'ingénierie IA

| À retenir | Pourquoi |
|---|---|
| Un routeur doit toujours produire une décision exploitable | « personne » est une réponse valide pour le routeur, pas pour l'utilisateur |
| Rendre les replis explicites et testés | un repli caché (le dernier choix mémorisé) disparaît un jour |
| Tester le cas « nouvelle conversation, rien de reconnu » | c'est le premier message de tout le monde |
| Garder les faux modèles hors du chemin de décision | echo est fait pour les tests, pas pour choisir |

Vérification par mutation : en retirant la ligne du repli, le test « nouvelle
conversation, rien de reconnu » échoue (10 réussis, 1 échec) ; remise, 11/11.
