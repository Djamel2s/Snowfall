# 47 — Brancher beaucoup de fournisseurs sans ouvrir de faille

## 1. Un seul « protocole », beaucoup de fournisseurs

Presque tous les services de modèles parlent aujourd'hui le **format de l'API
OpenAI** : `POST /chat/completions` pour discuter, `GET /models` pour la liste.
Groq, DeepSeek, xAI, OpenRouter, Together, Scaleway… et aussi les serveurs
locaux (Ollama, LM Studio, vLLM, llama.cpp).

Conséquence : pas besoin d'écrire un adaptateur par fournisseur. Un seul client
« compatible OpenAI » suffit ; ce qui change, c'est **l'adresse de base** et **la
clé**. C'est pour ça qu'on a pu en ajouter 12 d'un coup (`llm/presets.ts`).

## 2. Qui choisit l'adresse ? Le point de sécurité

Une clé d'API, c'est de l'argent et des données. La règle : **une clé ne part
que chez son fournisseur**.

- Pour les préréglés, l'adresse est écrite **dans le code**. Ni l'utilisateur, ni
  la base, ni la configuration ne peuvent la changer. Le test « la clé d'une
  personne part vers l'adresse officielle, jamais vers une adresse configurée »
  le vérifie, même si la plateforme déclare une autre adresse.
- La clé n'est **gardée qu'après vérification** : on liste les modèles avec elle.
  Piège : chez OpenRouter et Hugging Face, la liste des modèles est **publique**,
  elle répondrait à n'importe quelle clé. On vérifie donc la clé sur une adresse
  qui l'exige (`/key`, `whoami`). Un test vérifie qu'une fausse clé est refusée.
- On n'a gardé que les fournisseurs dont l'adresse ET la liste des modèles sont
  documentées. Mieux vaut 12 fournisseurs fiables que 20 dont 5 échouent en
  silence.

## 3. Les serveurs locaux : le piège du SSRF

Un serveur local tourne à une adresse **privée** (`localhost`, `10.0.0.5`…).
Si un administrateur pouvait taper n'importe quelle adresse, le serveur Snowfall
irait la visiter pour lui : il deviendrait une **sonde du réseau interne**.
C'est une attaque classique, le **SSRF** (*Server-Side Request Forgery*). La plus
connue vise `169.254.169.254`, l'adresse qui donne les secrets d'une machine cloud.

La parade est une **liste blanche** tenue par l'exploitant de la plateforme, pas
par les utilisateurs :

```
LOCAL_LLM_ALLOWED_HOSTS=localhost,gpu.interne:8000
```

- Vérifiée **à l'ajout** (refus tracé dans l'audit) **et avant chaque appel**.
  Entre les deux, quelqu'un pourrait modifier l'adresse en base.
- **Aucune redirection suivie** : sinon, un serveur autorisé pourrait renvoyer
  vers une adresse interdite.
- Par défaut : `localhost` en développement, **rien en production**. On n'ouvre
  rien sans décision explicite (*deny by default*).

Bonus : les modèles de ces serveurs sont publiés sous « local ». Ils servent
donc automatiquement pour les **données sensibles**, qui ne sortent pas de la
maison.

## 4. Pourquoi la page Modèles était lente

Deux défauts se cumulaient :

1. Pour afficher « 3 modèles » à côté d'un fournisseur personnalisé, la page
   demandait **le catalogue complet**, donc interrogeait **tous** les fournisseurs
   (Mistral, OpenAI, Google, local…).
2. Un fournisseur **injoignable** (serveur local éteint, clé expirée) était
   réessayé 3 fois × 5 s, et l'échec n'était **pas mémorisé**. Chaque ouverture
   refaisait toute l'attente.

Corrections : ne lister que ce dont la page a besoin ; un seul essai ; et un
**cache négatif** (on se souvient d'un échec pendant 1 minute). Le cache négatif
est un réflexe utile partout où l'on appelle un service qui peut être en panne.

## À retenir

- Un format commun (API OpenAI) : un client, N fournisseurs ; seules l'adresse
  et la clé changent.
- Une clé ne part que chez son fournisseur : adresse dans le code, clé vérifiée
  là où elle est exigée.
- Adresse privée saisie par un utilisateur = SSRF. Parade : liste blanche de
  l'exploitant, revérifiée à chaque appel, sans redirection.
- Lenteur : ne demander que le nécessaire, et mémoriser les échecs.
