// Applique les droits du rôle applicatif après chaque migration.
// Lancé avec le compte de migration (propriétaire des tables).
import { Client } from "pg";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({
  // SNOWFALL_ENV_FILE : autre fichier (pile de test isolée), sinon le .env du dépôt.
  path: process.env.SNOWFALL_ENV_FILE ?? fileURLToPath(new URL("../../../.env", import.meta.url)),
});

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const appUrl = process.env.DATABASE_URL;
if (!migrationUrl || !appUrl) {
  throw new Error("DATABASE_MIGRATION_URL et DATABASE_URL sont obligatoires.");
}

const appRole = decodeURIComponent(new URL(appUrl).username);
const client = new Client({ connectionString: migrationUrl });

// Droits minimaux par table. Toute table absente de cette liste reste
// inaccessible au rôle applicatif (refus par défaut).
const privileges: Record<string, string[]> = {
  organizations: ["SELECT"],
  users: ["SELECT"],
  organization_members: ["SELECT"],
  external_identities: ["SELECT"],
  organization_keys: ["SELECT", "INSERT"],
  agents: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  conversations: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  // Mise à jour limitée à « Continuer » : texte (chiffré) et drapeau « inachevée ».
  messages: ["SELECT", "INSERT", "DELETE", "UPDATE (content, incomplete)"],
  sessions: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  // Écriture seule ; numéro et empreinte relus pour les transmettre au SIEM (chaîne d'intégrité).
  audit_events: ["INSERT", "SELECT (seq, hash)"],
  organization_settings: ["SELECT", "INSERT", "UPDATE"],
  token_usage: ["SELECT", "INSERT", "UPDATE"],
  tool_usage: ["SELECT", "INSERT", "UPDATE"],
  // Ma consommation au jour près (par modèle et par agent) : la personne seule (RLS).
  usage_daily: ["SELECT", "INSERT", "UPDATE"],
  message_feedback: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  conversation_shares: ["SELECT", "INSERT", "DELETE"],
  // Mise à jour : contenu seulement (un éditeur autorisé ne change jamais l'auteur).
  prompts: ["SELECT", "INSERT", "UPDATE (name, content, updated_at)", "DELETE"],
  member_groups: ["SELECT", "INSERT", "UPDATE (name)", "DELETE"],
  // Composants de maquette : jamais modifiés par l'application (la rotation des clés rechiffre en place).
  design_components: ["SELECT", "INSERT", "UPDATE (name, html)", "DELETE"],
  member_group_members: ["SELECT", "INSERT", "DELETE"],
  resource_grants: ["SELECT", "INSERT", "DELETE"],
  // Compétences : l'auteur n'est jamais modifiable ; fichiers et versions en ajout (rechiffrés en place par la rotation).
  skills: ["SELECT", "INSERT", "UPDATE (name, description, instructions, confidential, version, updated_at)", "DELETE"],
  skill_files: ["SELECT", "INSERT", "UPDATE (name, content, original)", "DELETE"],
  skill_versions: ["SELECT", "INSERT", "UPDATE (description, instructions)"],
  agent_skills: ["SELECT", "INSERT", "DELETE"],
  conversation_presets: ["SELECT", "INSERT", "DELETE"],
  user_memories: ["SELECT", "INSERT", "DELETE"],
  projects: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  attachments: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  user_preferences: ["SELECT", "INSERT", "UPDATE"],
  organization_invitations: ["SELECT", "INSERT", "DELETE"],
  knowledge_bases: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  knowledge_sources: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  knowledge_chunks: ["SELECT", "INSERT", "DELETE"],
  knowledge_folders: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  agent_knowledge_bases: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  project_knowledge_bases: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  // knowledge_jobs : aucun droit, lue seulement via snowfall_pending_knowledge().
  agent_runs: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  agent_checkpoints: ["SELECT", "INSERT", "DELETE"],
  agent_checkpoint_writes: ["SELECT", "INSERT", "DELETE"],
  // agent_run_leases : aucun droit, lue seulement via snowfall_stale_runs().
  // temporary_conversations : aucun droit, lue seulement via snowfall_expired_temporary().
  // agent_feedback : aucun droit, lue seulement via snowfall_agent_ratings().
  conversation_summaries: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  generated_files: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  mcp_servers: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  mcp_user_tokens: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  organization_model_keys: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  user_model_keys: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  organization_model_providers: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  mcp_oauth_states: ["SELECT", "INSERT", "DELETE"],
  // Versions immuables : seul leur score se met à jour ; effacées avec l'agent (cascade).
  agent_versions: ["SELECT", "INSERT", "UPDATE (score)"],
  agent_eval_cases: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  // Atelier : exemples modifiables ; modèles immuables hors statut (tête et mesures figées).
  decision_examples: ["SELECT", "INSERT", "DELETE"],
  decision_models: ["SELECT", "INSERT", "UPDATE (status, activated_at)"],
  agent_schedules: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  // Workflows : l'auteur n'est jamais modifiable (la rotation des clés rechiffre en place).
  workflows: ["SELECT", "INSERT", "UPDATE (name_enc, definition_enc, updated_at)", "DELETE"],
  // Exécutions : seul l'avancement change (et le rechiffrement de la rotation).
  workflow_runs: ["SELECT", "INSERT", "UPDATE (step, status, error, updated_at, definition_enc, input_enc)", "DELETE"],
  // Clés d'API : jamais effacées (audit) ; seuls la révocation et le dernier usage changent.
  api_keys: ["SELECT", "INSERT", "UPDATE (last_used_at, revoked_at)"],
  // api_key_index : aucun droit, lue seulement via snowfall_api_key_lookup().
  // Comptes poussés par l'annuaire (SCIM) : gérés par les administrateurs (RLS).
  scim_users: ["SELECT", "INSERT", "UPDATE (external_id, user_name, display_name, active, updated_at)", "DELETE"],
  // Identité (logo, couleur) : lue par les membres, modifiée par les administrateurs (RLS).
  organization_branding: ["SELECT", "INSERT", "UPDATE (logo, logo_type, color, version, updated_by, updated_at)"],
  // Conservation : lue par les membres, modifiée par les administrateurs (RLS).
  organization_retention: ["SELECT", "INSERT", "UPDATE (conversation_days, updated_by, updated_at)"],
  // Budget d'une personne : lu par elle et les administrateurs, écrit par les administrateurs (RLS).
  member_budgets: ["SELECT", "INSERT", "UPDATE (budget_cents, updated_by, updated_at)", "DELETE"],
  // conversation_activity : aucun droit, lue seulement via snowfall_retention_expired().
};

// Opérations sensibles hors RLS (membres, provisioning, SSO) : uniquement via
// ces fonctions SECURITY DEFINER, qui contrôlent elles-mêmes les droits.
const functions = [
  "snowfall_provision_identity(text, text, text, boolean, text[])",
  "snowfall_set_member_role(uuid, text)",
  "snowfall_remove_member(uuid)",
  "snowfall_set_organization_sso(text, text)",
  "snowfall_pending_knowledge()",
  "snowfall_stale_runs(interval)",
  "snowfall_expired_temporary()",
  "snowfall_agent_ratings()",
  // member_activity : aucun droit, lue seulement via snowfall_admin_overview() (totaux, administrateurs).
  "snowfall_admin_overview(integer)",
  "snowfall_retention_expired()",
  // audit_events : écriture seule ; lecture des administrateurs via cette fonction.
  "snowfall_audit_log(timestamptz, uuid, integer, text[], boolean)",
  "snowfall_claim_schedules(interval, integer)",
  "snowfall_api_key_lookup(text)",
  "snowfall_task_hook_lookup(text)",
  // Contrôles de droits appelés par la RLS (SECURITY INVOKER : la RLS s'applique dedans).
  "snowfall_is_admin()",
  "snowfall_access(text, uuid)",
  "snowfall_knowledge_can_read(uuid)",
  "snowfall_knowledge_can_edit(uuid)",
];

async function main() {
  await client.connect();
  const role = client.escapeIdentifier(appRole);

  await client.query("BEGIN");
  await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`);
  await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC`);

  for (const [table, grants] of Object.entries(privileges)) {
    await client.query(
      `GRANT ${grants.join(", ")} ON ${client.escapeIdentifier(table)} TO ${role}`,
    );
  }
  await client.query(`REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM ${role}`);
  for (const signature of functions) {
    await client.query(`GRANT EXECUTE ON FUNCTION ${signature} TO ${role}`);
  }
  await client.query("COMMIT");

  console.log(`Droits appliqués au rôle ${appRole}.`);
}

main()
  .catch(async (error) => {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Échec de db:grants :", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => client.end());
