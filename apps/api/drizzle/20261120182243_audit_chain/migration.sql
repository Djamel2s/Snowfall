-- Chaîne d'intégrité du journal d'audit : chaque événement porte l'empreinte
-- SHA-256 du précédent. Modifier, insérer ou supprimer un événement casse la
-- chaîne (npm run audit:verify). L'empreinte part aussi vers le SIEM (témoin externe).
CREATE TABLE "audit_chain_head" (
	"id" integer PRIMARY KEY,
	"seq" bigint NOT NULL,
	"hash" text,
	CONSTRAINT "audit_chain_head_single" CHECK ("id" = 1)
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "seq" bigint;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "hash" text;--> statement-breakpoint
-- Empreinte canonique : un tableau JSON (aucune ambiguïté entre champs), date en UTC à la microseconde.
CREATE FUNCTION "snowfall_audit_digest"(prev text, ordinal bigint, e "audit_events") RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(
    prev, ordinal, e.id, to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    e.event_type, e.outcome, e.actor_user_id, e.organization_id, e.target_type, e.target_id,
    e.ip, e.request_id, e.details
  )::text, 'UTF8')), 'hex')
$$;--> statement-breakpoint
-- Événements déjà enregistrés : chaînés dans leur ordre d'arrivée.
INSERT INTO "audit_chain_head" ("id", "seq", "hash") VALUES (1, 0, NULL);--> statement-breakpoint
ALTER TABLE "audit_events" DISABLE TRIGGER "audit_events_no_update_delete";--> statement-breakpoint
DO $$
DECLARE
  r "audit_events";
  previous text := NULL;
  ordinal bigint := 0;
BEGIN
  FOR r IN SELECT * FROM "audit_events" ORDER BY "occurred_at", "id" LOOP
    ordinal := ordinal + 1;
    UPDATE "audit_events"
      SET "seq" = ordinal, "prev_hash" = previous, "hash" = snowfall_audit_digest(previous, ordinal, r)
      WHERE "id" = r."id";
    previous := snowfall_audit_digest(previous, ordinal, r);
  END LOOP;
  UPDATE "audit_chain_head" SET "seq" = ordinal, "hash" = previous WHERE "id" = 1;
END $$;--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE TRIGGER "audit_events_no_update_delete";--> statement-breakpoint
ALTER TABLE "audit_events" ALTER COLUMN "seq" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_events" ALTER COLUMN "hash" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_seq_unique" UNIQUE("seq");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_hash_check" CHECK ("hash" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
-- Chaque nouvel événement : la base pose numéro et empreintes (ce que l'application envoie est ignoré).
-- Verrou sur la tête : ordre strict, même avec plusieurs instances de l'API.
CREATE FUNCTION "audit_events_chain"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  head_seq bigint;
  head_hash text;
BEGIN
  SELECT "seq", "hash" INTO head_seq, head_hash FROM "audit_chain_head" WHERE "id" = 1 FOR UPDATE;
  NEW."seq" := head_seq + 1;
  NEW."prev_hash" := head_hash;
  NEW."hash" := snowfall_audit_digest(head_hash, NEW."seq", NEW);
  UPDATE "audit_chain_head" SET "seq" = NEW."seq", "hash" = NEW."hash" WHERE "id" = 1;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "audit_events_chain" BEFORE INSERT ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_events_chain"();
