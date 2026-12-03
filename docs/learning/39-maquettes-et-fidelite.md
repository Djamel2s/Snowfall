# 39 — Maquettes cliquables, et documents qui n'inventent rien

## 1. Une maquette sans Figma

Figma sert surtout à **lire** une maquette (pour la transformer en code), son
accès est réservé et payant, et il sort de l'infrastructure. Pour qu'un agent
**produise** un prototype, on réutilise ce que Snowfall sait déjà faire : un
bloc de code affiché dans un cadre isolé.

Le modèle écrit un bloc ` ```prototype ` : du HTML qui utilise un **kit**
(comme le studio de documents utilise `snowfall_docs`) :
- des classes toutes prêtes : `topbar`, `tabbar`, `card`, `btn primary`,
  `list > item`, `stat`, `switch`… ;
- des attributs qui donnent vie à la maquette : `data-screen` (un écran),
  `data-go` (aller à un écran), `data-open` (ouvrir une fenêtre), `data-tab`,
  `data-toast`, `data-icon`.

Le modèle n'écrit **aucun JavaScript** : le comportement vient du kit. C'est le
même principe que pour les présentations : le modèle décrit, le code garantit
le rendu. Une barre en haut du cadre permet de changer d'écran et de passer du
mobile à l'ordinateur ; la version « ordinateur » est réduite à l'échelle (une
miniature fidèle) plutôt que tassée.

## 2. Exécuter le kit sans exécuter le modèle

Un prototype a besoin de scripts (naviguer, ouvrir une fenêtre). Le HTML du
modèle, lui, peut contenir un script piégé (injection). La solution :
1. le HTML du modèle est placé dans la page comme **donnée** : un bloc JSON,
   avec `<` échappé (`\u003c`), pour qu'un `</script>` écrit par le modèle ne
   puisse pas en sortir ;
2. le moteur du kit lit cette donnée, la **nettoie** (scripts, cadres, objets,
   attributs `onerror`…, liens `javascript:`, animations SVG qui réécrivent un
   lien, ressources externes), puis l'affiche ;
3. tout se passe dans le cadre d'origine opaque, sans réseau (CSP inchangée).

Le test met des pièges dans une maquette et vérifie qu'aucun ne s'exécute,
qu'aucune requête ne part, et que la navigation marche. Deux mutations
(nettoyeur coupé, échappement retiré) font échouer le test : il protège
vraiment.

Leçon d'atelier : en écrivant ces fichiers avec des scripts, une séquence
`\u003c` est devenue un vrai `<`, et un `\b` un caractère invisible. C'est le
test qui l'a vu. Une protection non testée est une hypothèse.

## 3. Le contrôle de fidélité

Mesuré le 17 novembre : un modèle invente des chiffres pour « remplir » un
rapport (délais par gravité, source). Une consigne ne suffit pas. On passe donc
de « demander » à **vérifier** :
- le graphe d'agent rassemble les nombres que le modèle a **reçus** (demande,
  pièces jointes, historique, résultats d'outils) et les remet à l'outil de code ;
- après chaque document produit, on lit ses nombres et on garde ceux qui ne
  viennent pas des sources ni d'une **déduction simple** : total, moyenne,
  écart, part ou évolution en %, changement d'unité (2 700 k€ = 2,7 M€) ;
- l'écart est renvoyé au modèle (« corrige ou dis d'où ils viennent ») et
  affiché à l'utilisateur (« chiffres à vérifier »).

Le réglage s'est fait sur de **vrais documents** de Gemini. La première version
ne trouvait rien : avec trop de déductions permises, presque tout nombre
« s'explique » par hasard (sommes de petits nombres, ×100). Les règles finales :
un petit nombre doit être connu tel quel, un pourcentage doit être une part ou
une évolution, la date du jour compte telle quelle. Résultat sur les documents
réels : les délais inventés sont trouvés, aucun faux positif sur les documents
fidèles. Limite assumée : « 4 postes » passe si « 4,2 » figure dans la demande.

**Mesure du 20 novembre (Gemini 3.5 Flash-Lite, 8 rapports réels)** :
- le contrôle **trouve** les inventions : délais « cibles » par gravité (4 h,
  12 h, 24 h) dans 4 rapports, un « 25,8 % » faux (11/42 = 26,2 %) ;
- un **faux positif** revenait souvent : « les 11 incidents majeurs et
  critiques » (9 + 2). Les sommes de deux nombres connus sont désormais
  admises ; les écarts de petits nombres restent refusés (6 − 2 → « 4 h ») ;
- le modèle **ignore l'alerte**, même placée en tête du résultat et formulée
  « À FAIRE AVANT DE RÉPONDRE » : 0 correction sur 4. Un petit modèle ne
  suit pas une consigne de correction ; c'est donc au **code** d'avertir
  l'utilisateur (au départ : « chiffres à vérifier : 4, 12, 24 » dans le
  détail de l'étape, trop discret).

Correction (20 novembre) : les nombres à vérifier sont gardés **avec le
fichier** (colonne chiffrée, comme son nom et son contenu) et affichés sous sa
carte : « Chiffres à vérifier : 4 h · 25,8 % ». La personne les voit au moment
où elle télécharge le document, même des jours plus tard.

Leçon : un contrôle qui renvoie l'erreur au modèle n'est fiable que si on a
mesuré que le modèle corrige. Sinon, l'avertissement doit atteindre l'humain.

## 4. Un défaut trouvé en mesurant : la réponse tronquée

En testant les maquettes, une réponse s'arrêtait net, notée « réussie ». Cause :
Gemini, surchargé, envoyait une **erreur 503 au milieu du flux**, en JSON brut ;
le lecteur l'ignorait. L'utilisateur aurait reçu une réponse coupée, sans
avertissement. Désormais : une erreur dans le flux est levée, et un flux qui se
termine sans « raison de fin » (Gemini en donne toujours une) est une
interruption. Le test reproduit le flux réel.

## 5. Retour d'usage : ce que le premier essai réel a montré (22 novembre)

- **Aperçu à moitié écrit.** La carte s'ouvrait pendant que le modèle écrivait
  encore : le panneau gardait une maquette incomplète, figée. On voyait « de
  nouveaux trucs » en revenant. Correction : le lecteur Markdown sait qu'un
  bloc n'est pas encore refermé ; la carte affiche alors « Création en cours ·
  N écrans » et ne s'ouvre pas ; le panneau s'ouvre de lui-même à la fin. Le
  test e2e coupe la réponse en deux pour le vérifier.
- **Une roue dentée à la place de « ⋯ ».** La consigne ne listait que 28
  icônes ; le modèle prenait la plus proche, et une icône inconnue devenait un
  « i ». Correction : 70 icônes, des synonymes (`comment` → bulle), et un test
  qui vérifie que chaque icône promise dans la consigne existe dans le kit.
  Quand deux fichiers doivent rester d'accord, un test les compare.
- **Des avatars vides.** Le kit met maintenant les initiales et une couleur
  stable par personne (`data-name`, ou le nom écrit à côté) ; les images
  d'exemple ont un dégradé ; bouton `fab`, `stories`, `actions`, `gallery`.
- **La consigne de qualité** : 3 à 5 écrans, contenu réaliste, chaque bouton
  fait quelque chose, structure type pour mobile et ordinateur.
- **Un vrai téléphone** : barre d'état (9:41, réseau, wifi, batterie) qui prend
  la couleur du haut de l'écran, îlot, barre d'accueil, boutons latéraux.
  L'écran est une colonne non positionnée : les fenêtres restent visibles après
  un défilement.
- **Le bon nom** : « Maquette Pulse » vient de l'application (data-title de la
  racine, sinon sa marque), jamais du premier écran (« Fil d'actualité »).
- **Une carte qui ressemble à une maquette** : la miniature est un vrai rendu,
  dans le même cadre isolé que le panneau (mode `thumb` : sans barre d'outils,
  jamais cliquable). Pas de capture d'écran stockée : rien de plus à protéger.

### Pourquoi une maquette était « horrible » (Tinder, ordinateur)

On a regénéré la même demande avec le même modèle et la même consigne, puis
rendu le HTML en capture (banc jetable) : la seule façon de corriger un rendu,
c'est de le **voir**. Diagnostic :
- le modèle redessinait tout en `style="…"` (largeurs, marges, `display:none`) :
  il écrasait le kit, et ses fenêtres ne s'ouvraient plus ;
- les photos étaient des fonds gris ;
- le kit n'avait pas les briques de ce genre d'app, alors le modèle bricolait.

Corrections, dans l'esprit « le modèle décrit, le kit garantit » :
- le kit ne garde du `style` que l'habillage (couleurs, graisse, alignement,
  variables) ; la mise en page reste la sienne ;
- nouvelles briques : photo avec texte par-dessus (`img tall` + `overlay`),
  boutons ronds colorés, zone centrale, logo, bulles de discussion ;
- petit écran : une barre latérale de contenu passe sous le contenu principal.

Même jour, « ce n'est pas un ordinateur » : le modèle avait posé la barre latérale
sans `.layout` et inventé des balises (`<list>`, `<item>`). Le kit ne devinait pas :
tout s'empilait. Désormais, une barre latérale met son voisin à côté où qu'elle soit,
une balise inventée devient la brique du même nom, et c'est le kit (pas le modèle)
qui marque le lien de l'écran courant. Leçon : un format qu'un modèle écrit doit
**tolérer les variantes**, pas seulement accepter la forme parfaite.

Limite honnête : le modèle gratuit le plus léger reste faible en design ; avec
un modèle plus fort, le même kit donne de bien meilleures maquettes.

## 6. À retenir

1. Pour faire produire quelque chose de beau à un modèle : un kit qu'il décrit, pas du code qu'il invente.
2. Le contenu d'un modèle s'affiche comme une donnée, nettoyée ; seul notre code s'exécute.
3. Ce qu'une consigne n'obtient pas, un contrôle le mesure et le signale.
4. Une « réussite » trop courte est un signal : regarder ce qui a été produit.
5. Un contenu en cours d'écriture n'est pas un résultat : ne pas le montrer comme tel.
