CREATE TABLE "design_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"html" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "design_components" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "design_components_organization_idx" ON "design_components" ("organization_id","created_at");--> statement-breakpoint
ALTER TABLE "design_components" ADD CONSTRAINT "design_components_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "design_components_read" ON "design_components" AS PERMISSIVE FOR SELECT TO public USING ("design_components"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "design_components_insert" ON "design_components" AS PERMISSIVE FOR INSERT TO public WITH CHECK ("design_components"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "design_components"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "design_components_delete" ON "design_components" AS PERMISSIVE FOR DELETE TO public USING ("design_components"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND ("design_components"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid OR snowfall_is_admin()));--> statement-breakpoint
CREATE POLICY "design_components_rotation" ON "design_components" AS PERMISSIVE FOR UPDATE TO public USING ("design_components"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND nullif(current_setting('app.user_id', true), '')::uuid IS NULL) WITH CHECK ("design_components"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND nullif(current_setting('app.user_id', true), '')::uuid IS NULL);--> statement-breakpoint
-- Composants de maquette : RLS imposée même au propriétaire des tables ; nom et HTML toujours chiffrés.
ALTER TABLE "design_components" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "design_components" ADD CONSTRAINT "design_components_encrypted_check"
  CHECK (
    "name" ~ '^[0-9]+:v1[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+$'
    AND "html" ~ '^[0-9]+:v1[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+$'
  );
