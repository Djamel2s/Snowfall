CREATE TABLE "member_budgets" (
	"organization_id" uuid,
	"user_id" uuid,
	"budget_cents" bigint,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_budgets_pkey" PRIMARY KEY("organization_id","user_id"),
	CONSTRAINT "member_budgets_amount_check" CHECK ("budget_cents" IS NULL OR "budget_cents" BETWEEN 0 AND 100000000)
);
--> statement-breakpoint
ALTER TABLE "member_budgets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "member_budgets" ADD CONSTRAINT "member_budgets_membership_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "organization_members"("organization_id","user_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "member_budgets_read" ON "member_budgets" AS PERMISSIVE FOR SELECT TO public USING ("member_budgets"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND ("member_budgets"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid OR snowfall_is_admin()));--> statement-breakpoint
CREATE POLICY "member_budgets_admin_insert" ON "member_budgets" AS PERMISSIVE FOR INSERT TO public WITH CHECK ("member_budgets"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "member_budgets"."updated_by" = nullif(current_setting('app.user_id', true), '')::uuid AND snowfall_is_admin());--> statement-breakpoint
CREATE POLICY "member_budgets_admin_update" ON "member_budgets" AS PERMISSIVE FOR UPDATE TO public USING ("member_budgets"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND snowfall_is_admin()) WITH CHECK ("member_budgets"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "member_budgets"."updated_by" = nullif(current_setting('app.user_id', true), '')::uuid AND snowfall_is_admin());--> statement-breakpoint
CREATE POLICY "member_budgets_admin_delete" ON "member_budgets" AS PERMISSIVE FOR DELETE TO public USING ("member_budgets"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND snowfall_is_admin());--> statement-breakpoint
-- Budget d'une personne : RLS imposée même au propriétaire des tables (seuls la personne et les administrateurs le lisent).
ALTER TABLE "member_budgets" FORCE ROW LEVEL SECURITY;