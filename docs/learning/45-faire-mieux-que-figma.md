# 45 — Faire mieux que l'IA de Figma

Point de départ (22 novembre) : la maquette « Strivia sur ordinateur » s'empilait
comme un téléphone, et l'objectif est devenu de faire mieux que l'IA de Figma :
réutiliser des composants officiels et ceux de l'équipe, modifier une partie sans
tout refaire, voir la maquette complète. Quatre briques, une seule idée : **le
modèle décrit, le code garantit**.

## 1. Un format écrit par un modèle doit tolérer les variantes

Le modèle avait posé la barre latérale sans `.layout` et inventé `<list>` et
`<item>`. Le kit attendait la forme parfaite : tout s'empilait. On ne peut pas
« demander mieux » à chaque fois ; on rend le kit **tolérant** : une barre
latérale met son voisin à côté où qu'elle soit, une balise inventée devient la
brique du même nom, et c'est le kit (pas le modèle) qui marque l'écran courant.

## 2. Les systèmes de design : un habillage, pas un autre langage

Material 3, iOS, Fluent 2 et DSFR sont des **habillages** des mêmes briques
(`btn`, `card`, `tabbar`…) : couleurs, formes, typographie, indicateurs de
sélection. Le modèle n'apprend rien de nouveau, il écrit `data-system="ios"`.
Changer de style dans la barre de la maquette ne coûte aucun appel au modèle.

Pourquoi recréés et non copiés : rien n'est chargé (la maquette est isolée, sans
réseau), et on ne reprend ni logo ni police réservée. Le DSFR est réservé aux
services de l'État : la maquette n'en reprend ni la Marianne ni le bloc-marque.

Piège rencontré : la règle `.btn` d'un système (plus récente dans la feuille)
écrasait `.btn.danger` et `.btn.round` (même poids). On garde les variantes avec
un sélecteur plus fort, et `:where()` pour qu'une règle du kit ne gagne pas
contre un système par accident. En CSS, **l'ordre et le poids** décident.

## 3. Modifier un élément sans tout réécrire

Réécrire 300 lignes pour agrandir une carte coûte cher et un petit modèle change
d'autres choses au passage. Le chemin choisi :

1. **Adresse** : le kit numérote chaque élément du HTML du modèle (rangs depuis
   `<body>` : `0.2.1`), AVANT tout nettoyage. La page relit le même texte avec le
   même analyseur (DOMParser) : la même adresse désigne le même élément.
2. **Cible** : le message porte un bloc `prototype-target` (adresse, empreinte
   de la maquette, HTML de l'élément). L'interface l'affiche comme une pastille.
3. **Réponse** : un bloc `prototype-edit`, l'élément seul.
4. **Recomposition** : la page remplace l'élément dans la maquette dont
   l'empreinte figure dans la demande (pas forcément la plus récente) ; le
   résultat devient à son tour une base qu'on peut cibler.

Sécurité : le cadre n'envoie qu'une **adresse** (vérifiée), jamais du HTML ; la
page relit l'élément dans le texte d'origine. Le texte écrit reste limité à
4 000 caractères ; l'élément ciblé est un seul bloc, à la fin, borné (testé :
deux blocs, bloc au milieu, bloc non fermé, élément démesuré → refusés).

## 4. La bibliothèque de l'organisation

Un élément choisi s'enregistre sous un nom. Toute l'organisation le voit ;
l'auteur ou un administrateur le supprime ; personne ne le modifie (seule la
rotation des clés rechiffre). Nom et HTML chiffrés, RLS imposée.

Le modèle ne reçoit que les **noms** (pas le HTML : moins de tokens, rien à
déchiffrer de lourd à chaque message) et écrit `<div data-component="Carte
quiz">` ; le kit y insère le HTML enregistré **avant le nettoyage** : un
composant piégé (script, `onerror`) est neutralisé comme le reste. C'est une
**instance**, comme dans Figma : on choisit l'instance, pas son intérieur.

Un nom entre dans la consigne du modèle : il est strict (lettres, chiffres,
espaces, tirets), refusé sinon, et filtré une seconde fois à l'entrée de la
consigne. Une mutation (filtre retiré) fait échouer le test.

## 5. Le plan

« Plan » montre tous les écrans côte à côte, en vraies miniatures, reliés par
des arcs. La navigation commune (barre du bas, barre latérale) n'est pas
dessinée : elle relierait tout à tout et cacherait le parcours.

## 6. Ce qui a été vérifié

- Rendus réels regardés (banc jetable) : Strivia avec et sans `.layout`, les
  quatre systèmes, le plan en mobile et en ordinateur.
- Tests : e2e (style changé, plan, composant piégé nettoyé, élément choisi →
  enregistré tel que le modèle l'a écrit → modifié dans le chat → maquette
  recomposée, le reste intact), API (droits, noms piégés, doublons, limites du
  message), PostgreSQL (RLS en SQL direct, chiffrement imposé, rotation).
- Mutations attrapées : composants insérés après le nettoyage ; remplacement
  coupé ; filtre des noms retiré ; règle « barre latérale à côté » retirée.

## À retenir

1. Un format écrit par un modèle doit accepter ses variantes, pas seulement la forme parfaite.
2. Un habillage (système de design) se change sans rappeler le modèle.
3. Pour modifier une partie : une adresse stable, un bloc ciblé, une recomposition par le code.
4. Ce qui vient d'une bibliothèque passe par le même nettoyage que ce qui vient du modèle.
5. Tout ce qui entre dans une consigne (même un nom) est une donnée à borner.
