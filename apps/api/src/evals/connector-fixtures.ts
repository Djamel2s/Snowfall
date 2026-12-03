import type { EvalConnector } from "./agent-eval.js";

// Trois connecteurs fictifs, de la taille de vrais serveurs MCP (Jira, CRM,
// Drive) : descriptions détaillées et schémas complets, comme les publient les
// éditeurs. Ils servent à mesurer la découverte progressive des outils : avec
// trois connecteurs, leurs descriptions pèsent à elles seules des milliers de
// jetons, relus à chaque tour.

type Property = { type: string; description: string; enum?: string[]; items?: { type: string } };
const schema = (properties: Record<string, Property>, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const text = (description: string): Property => ({ type: "string", description });
const int = (description: string): Property => ({ type: "integer", description });
const list = (description: string): Property => ({ type: "array", description, items: { type: "string" } });
const pick = (description: string, values: string[]): Property => ({ type: "string", description, enum: values });

const PAGE = { limit: int("Nombre maximal de résultats (1 à 100, 25 par défaut)."), cursor: text("Curseur de pagination renvoyé par l'appel précédent.") };

/** Résultat fixe : on mesure le choix de l'outil et la lecture, pas le serveur. */
const none = "[]";

export const JIRA_ISSUE = JSON.stringify({
  key: "PROJ-142",
  summary: "Les factures de septembre ne partent plus en PDF",
  status: "En revue",
  assignee: "Inès Morel",
  reporter: "Hugo Laurent",
  priority: "Haute",
  updated: "2026-11-25T16:40:00Z",
});

export const ACCOUNT = JSON.stringify({ id: "001A7", name: "Brasserie Vauban", owner: "Claire Petit", tier: "Or", renewal: "2027-02-01", openOpportunities: 2 });

export const jira: EvalConnector = {
  name: "Jira",
  tools: [
    {
      name: "search_issues",
      title: "Chercher des tickets",
      description:
        "Cherche des tickets avec une requête JQL (Jira Query Language) ou des filtres simples. Renvoie la clé, le résumé, le statut, la priorité et le responsable de chaque ticket. Utilise des filtres précis : la réponse est paginée et peut être longue. Exemples de JQL : project = PROJ AND status = \"En cours\" ; assignee = currentUser() ORDER BY updated DESC.",
      inputSchema: schema({ jql: text("Requête JQL complète."), project: text("Clé du projet, ex. PROJ."), status: text("Statut exact."), fields: list("Champs à renvoyer."), ...PAGE }),
      access: "read",
      result: none,
    },
    {
      name: "get_issue",
      title: "Lire un ticket",
      description:
        "Renvoie le détail d'un ticket à partir de sa clé (ex. PROJ-142) : résumé, description, statut, priorité, responsable, rapporteur, dates, étiquettes et composants. Pour l'historique des commentaires, utilise list_comments. Pour les transitions possibles, utilise get_transitions.",
      inputSchema: schema({ issue_key: text("Clé du ticket, ex. PROJ-142."), expand: list("Sections supplémentaires : changelog, renderedFields."), fields: list("Champs à renvoyer.") }, ["issue_key"]),
      access: "read",
      result: JIRA_ISSUE,
    },
    {
      name: "create_issue",
      title: "Créer un ticket",
      description:
        "Crée un ticket dans un projet. Le type (Bug, Tâche, Story, Epic) et le résumé sont obligatoires. La description accepte le format Atlassian Document Format ou du texte simple. Renvoie la clé du ticket créé. Vérifie d'abord avec get_project_issue_types les types autorisés dans le projet.",
      inputSchema: schema(
        { project: text("Clé du projet."), issue_type: pick("Type de ticket.", ["Bug", "Tâche", "Story", "Epic"]), summary: text("Résumé, une ligne."), description: text("Description détaillée."), priority: pick("Priorité.", ["Basse", "Normale", "Haute", "Critique"]), assignee: text("Identifiant du responsable."), labels: list("Étiquettes.") },
        ["project", "issue_type", "summary"],
      ),
      access: "write",
      result: none,
    },
    {
      name: "update_issue",
      title: "Modifier un ticket",
      description: "Modifie les champs d'un ticket existant (résumé, description, priorité, responsable, étiquettes). Seuls les champs fournis sont changés. Pour changer le statut, utilise transition_issue.",
      inputSchema: schema({ issue_key: text("Clé du ticket."), summary: text("Nouveau résumé."), description: text("Nouvelle description."), priority: text("Nouvelle priorité."), assignee: text("Nouveau responsable."), labels: list("Étiquettes.") }, ["issue_key"]),
      access: "write",
      result: none,
    },
    {
      name: "transition_issue",
      title: "Changer le statut",
      description: "Fait passer un ticket à un autre statut par une transition du workflow (ex. « À faire » vers « En cours »). Les transitions possibles dépendent du ticket : lis-les d'abord avec get_transitions. Un commentaire peut accompagner la transition.",
      inputSchema: schema({ issue_key: text("Clé du ticket."), transition_id: text("Identifiant de la transition."), comment: text("Commentaire facultatif.") }, ["issue_key", "transition_id"]),
      access: "write",
      result: none,
    },
    {
      name: "get_transitions",
      title: "Transitions possibles",
      description: "Liste les transitions de workflow disponibles pour un ticket, avec leur identifiant et le statut d'arrivée.",
      inputSchema: schema({ issue_key: text("Clé du ticket.") }, ["issue_key"]),
      access: "read",
      result: none,
    },
    {
      name: "list_comments",
      title: "Commentaires d'un ticket",
      description: "Renvoie les commentaires d'un ticket, du plus récent au plus ancien, avec leur auteur et leur date. Réponse paginée.",
      inputSchema: schema({ issue_key: text("Clé du ticket."), order: pick("Ordre.", ["récent", "ancien"]), ...PAGE }, ["issue_key"]),
      access: "read",
      result: none,
    },
    {
      name: "add_comment",
      title: "Commenter un ticket",
      description: "Ajoute un commentaire à un ticket. Visible par toutes les personnes qui ont accès au projet, sauf si une restriction de visibilité est donnée.",
      inputSchema: schema({ issue_key: text("Clé du ticket."), body: text("Texte du commentaire."), visibility: text("Groupe ou rôle autorisé à le voir.") }, ["issue_key", "body"]),
      access: "write",
      result: none,
    },
    {
      name: "list_projects",
      title: "Projets",
      description: "Liste les projets Jira accessibles, avec leur clé, leur nom, leur responsable et leur catégorie.",
      inputSchema: schema({ query: text("Filtre sur le nom ou la clé."), category: text("Catégorie de projet."), ...PAGE }),
      access: "read",
      result: none,
    },
    {
      name: "get_project_issue_types",
      title: "Types de ticket d'un projet",
      description: "Renvoie les types de ticket autorisés dans un projet, avec les champs obligatoires de chacun.",
      inputSchema: schema({ project: text("Clé du projet.") }, ["project"]),
      access: "read",
      result: none,
    },
  ],
};

export const crm: EvalConnector = {
  name: "Salesforce",
  tools: [
    {
      name: "search_accounts",
      title: "Chercher des comptes",
      description:
        "Cherche des comptes clients par nom, secteur, ville ou responsable commercial. Renvoie l'identifiant, le nom, le niveau de contrat, le responsable et la date de renouvellement. Pour le détail d'un compte, utilise get_account avec son identifiant.",
      inputSchema: schema({ name: text("Nom ou partie du nom."), industry: text("Secteur."), city: text("Ville."), owner: text("Responsable commercial."), ...PAGE }),
      access: "read",
      result: JSON.stringify([JSON.parse(ACCOUNT)]),
    },
    {
      name: "get_account",
      title: "Lire un compte",
      description: "Renvoie le détail d'un compte client : coordonnées, niveau de contrat, chiffre d'affaires annuel, responsable, date de renouvellement, opportunités ouvertes et derniers contacts.",
      inputSchema: schema({ account_id: text("Identifiant du compte."), include: list("Sections : opportunities, contacts, activity.") }, ["account_id"]),
      access: "read",
      result: ACCOUNT,
    },
    {
      name: "list_opportunities",
      title: "Opportunités",
      description: "Liste les opportunités commerciales, filtrables par compte, étape, montant et date de clôture prévue. Renvoie le nom, le montant, l'étape et la probabilité.",
      inputSchema: schema({ account_id: text("Identifiant du compte."), stage: text("Étape du cycle de vente."), min_amount: int("Montant minimal en euros."), close_before: text("Date de clôture maximale (AAAA-MM-JJ)."), ...PAGE }),
      access: "read",
      result: none,
    },
    {
      name: "update_opportunity",
      title: "Modifier une opportunité",
      description: "Met à jour une opportunité : étape, montant, probabilité ou date de clôture. Chaque modification est historisée.",
      inputSchema: schema({ opportunity_id: text("Identifiant."), stage: text("Nouvelle étape."), amount: int("Nouveau montant."), close_date: text("Nouvelle date de clôture.") }, ["opportunity_id"]),
      access: "write",
      result: none,
    },
    {
      name: "list_contacts",
      title: "Contacts d'un compte",
      description: "Liste les contacts d'un compte client avec leur fonction, leur adresse électronique et leur téléphone.",
      inputSchema: schema({ account_id: text("Identifiant du compte."), role: text("Fonction recherchée."), ...PAGE }, ["account_id"]),
      access: "read",
      result: none,
    },
    {
      name: "log_activity",
      title: "Noter une activité",
      description: "Enregistre un appel, une réunion ou un courriel sur un compte ou une opportunité, avec un résumé et une date.",
      inputSchema: schema({ related_id: text("Compte ou opportunité."), kind: pick("Type.", ["appel", "réunion", "courriel"]), summary: text("Résumé."), date: text("Date (AAAA-MM-JJ).") }, ["related_id", "kind", "summary"]),
      access: "write",
      result: none,
    },
    {
      name: "list_cases",
      title: "Demandes de support",
      description: "Liste les demandes de support d'un compte (cases), avec leur statut, leur priorité et leur date d'ouverture.",
      inputSchema: schema({ account_id: text("Identifiant du compte."), status: text("Statut."), ...PAGE }),
      access: "read",
      result: none,
    },
    {
      name: "run_report",
      title: "Lancer un rapport",
      description: "Exécute un rapport enregistré et renvoie ses lignes. Les rapports volumineux sont paginés ; préfère des filtres précis.",
      inputSchema: schema({ report_id: text("Identifiant du rapport."), filters: list("Filtres supplémentaires, champ=valeur."), ...PAGE }, ["report_id"]),
      access: "read",
      result: none,
    },
  ],
};

export const drive: EvalConnector = {
  name: "Google Drive",
  tools: [
    {
      name: "search_files",
      title: "Chercher des fichiers",
      description:
        "Cherche des fichiers et dossiers par nom, contenu, type ou propriétaire, avec la syntaxe de recherche de Drive (ex. name contains 'budget' and mimeType = 'application/pdf'). Renvoie l'identifiant, le nom, le type, le propriétaire et la date de modification.",
      inputSchema: schema({ query: text("Requête de recherche Drive."), mime_type: text("Type MIME."), owner: text("Adresse du propriétaire."), modified_after: text("Date minimale (AAAA-MM-JJ)."), ...PAGE }),
      access: "read",
      result: none,
    },
    {
      name: "read_file",
      title: "Lire un fichier",
      description: "Renvoie le texte d'un fichier (Docs, Sheets exporté en CSV, PDF, texte). Les fichiers volumineux sont tronqués ; indique une plage de pages ou de lignes si besoin.",
      inputSchema: schema({ file_id: text("Identifiant du fichier."), pages: text("Plage de pages, ex. 1-3."), sheet: text("Onglet d'un tableur.") }, ["file_id"]),
      access: "read",
      result: none,
    },
    {
      name: "list_folder",
      title: "Contenu d'un dossier",
      description: "Liste les fichiers et sous-dossiers d'un dossier, triés par nom ou par date de modification.",
      inputSchema: schema({ folder_id: text("Identifiant du dossier (root pour la racine)."), order: pick("Tri.", ["nom", "date"]), ...PAGE }, ["folder_id"]),
      access: "read",
      result: none,
    },
    {
      name: "create_document",
      title: "Créer un document",
      description: "Crée un document Google Docs dans un dossier, avec un titre et un contenu initial en texte ou en Markdown.",
      inputSchema: schema({ folder_id: text("Dossier de destination."), title: text("Titre."), content: text("Contenu initial.") }, ["title"]),
      access: "write",
      result: none,
    },
    {
      name: "share_file",
      title: "Partager un fichier",
      description: "Partage un fichier avec une personne ou un groupe, en lecture, commentaire ou modification. Un message peut accompagner l'invitation.",
      inputSchema: schema({ file_id: text("Identifiant du fichier."), email: text("Adresse de la personne ou du groupe."), role: pick("Droit.", ["lecteur", "commentateur", "éditeur"]), message: text("Message facultatif.") }, ["file_id", "email", "role"]),
      access: "write",
      result: none,
    },
    {
      name: "get_file_metadata",
      title: "Informations d'un fichier",
      description: "Renvoie les informations d'un fichier : propriétaire, partages, taille, dates de création et de modification, dossier parent.",
      inputSchema: schema({ file_id: text("Identifiant du fichier.") }, ["file_id"]),
      access: "read",
      result: none,
    },
  ],
};
