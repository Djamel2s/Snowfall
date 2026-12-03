-- Photo choisie comme icône d'un projet : chiffrée (une photo peut montrer une personne), comme son nom.
ALTER TABLE "projects" ADD COLUMN "icon" text;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_icon_encrypted_check"
  CHECK ("icon" IS NULL OR "icon" ~ '^[0-9]+:v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
