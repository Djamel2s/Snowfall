-- Workflows et leurs exécutions : RLS imposée (auteur seul), contenus chiffrés.
ALTER TABLE "workflows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_encrypted_check"
  CHECK (
    "name_enc" ~ '^[0-9]+:v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
    AND "definition_enc" ~ '^[0-9]+:v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
  );--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_encrypted_check"
  CHECK (
    "definition_enc" ~ '^[0-9]+:v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
    AND ("input_enc" IS NULL OR "input_enc" ~ '^[0-9]+:v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')
  );--> statement-breakpoint

-- Tâche déclenchée par une application : l'adresse porte un jeton dont seule
-- l'empreinte est gardée. La file des échéances (sans contenu, lisible par le seul
-- propriétaire) la recopie, pour une recherche par empreinte HORS de la RLS imposée,
-- comme pour les clés d'API.
ALTER TABLE "agent_schedule_queue" ADD COLUMN "hook_hash" text;--> statement-breakpoint
UPDATE "agent_schedule_queue" q SET "hook_hash" = s."hook_hash" FROM "agent_schedules" s WHERE s."id" = q."schedule_id";--> statement-breakpoint
CREATE UNIQUE INDEX "agent_schedule_queue_hook_idx" ON "agent_schedule_queue" ("hook_hash");--> statement-breakpoint

-- Repris de la DERNIÈRE version (conservation, 31 octobre : la file porte la
-- conversation), plus l'empreinte du jeton. Une tâche de workflow n'a pas de
-- conversation propre : la colonne devient facultative (la purge de conservation
-- ne compare qu'à des conversations existantes, un NULL n'en protège aucune).
ALTER TABLE "agent_schedule_queue" ALTER COLUMN "conversation_id" DROP NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "agent_schedules_queue"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO agent_schedule_queue (schedule_id, organization_id, user_id, conversation_id, kind, enabled, next_run_at, checked_at, claimed_until, created_at, hook_hash)
  VALUES (NEW.id, NEW.organization_id, NEW.user_id, NEW.conversation_id, NEW.kind, NEW.enabled, NEW.next_run_at, NEW.checked_at, NEW.claimed_until, NEW.created_at, NEW.hook_hash)
  ON CONFLICT (schedule_id) DO UPDATE SET
    conversation_id = EXCLUDED.conversation_id,
    enabled = EXCLUDED.enabled, next_run_at = EXCLUDED.next_run_at, checked_at = EXCLUDED.checked_at, hook_hash = EXCLUDED.hook_hash,
    claimed_until = CASE WHEN TG_OP = 'UPDATE' AND NEW.claimed_until IS DISTINCT FROM OLD.claimed_until
      THEN EXCLUDED.claimed_until ELSE agent_schedule_queue.claimed_until END;
  RETURN NULL;
END;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "agent_schedules_queue"() FROM PUBLIC;--> statement-breakpoint

-- Tâche d'un jeton : active, de type « webhook », dont l'auteur est TOUJOURS membre.
-- Rien d'autre n'est rendu (ni nom, ni consigne) : la suite s'exécute sous SA RLS.
CREATE FUNCTION "snowfall_task_hook_lookup"(p_hash text)
RETURNS TABLE (schedule_id uuid, organization_id uuid, user_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT q.schedule_id, q.organization_id, q.user_id, m.role
  FROM agent_schedule_queue q
  JOIN organization_members m ON m.organization_id = q.organization_id AND m.user_id = q.user_id
  WHERE q.hook_hash = p_hash AND q.kind = 'webhook' AND q.enabled;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "snowfall_task_hook_lookup"(text) FROM PUBLIC;
