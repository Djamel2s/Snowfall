CREATE TABLE "workflow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"schedule_id" uuid,
	"definition_enc" text NOT NULL,
	"input_enc" text,
	"untrusted" boolean DEFAULT false NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_runs_status_check" CHECK ("status" IN ('running', 'waiting', 'done', 'error', 'stopped')),
	CONSTRAINT "workflow_runs_step_check" CHECK ("step" BETWEEN 0 AND 20),
	CONSTRAINT "workflow_runs_error_check" CHECK ("error" IS NULL OR "error" ~ '^[a-z_]{1,40}$')
);
--> statement-breakpoint
ALTER TABLE "workflow_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workflows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"name_enc" text NOT NULL,
	"definition_enc" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflows_id_org_user_unique" UNIQUE("id","organization_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "workflows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_schedules" ADD COLUMN "workflow_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_schedules" ADD COLUMN "hook_hash" text;--> statement-breakpoint
ALTER TABLE "agent_schedules" ALTER COLUMN "agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_schedules" ALTER COLUMN "conversation_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_schedules_hook_idx" ON "agent_schedules" ("hook_hash");--> statement-breakpoint
CREATE INDEX "workflow_runs_owner_idx" ON "workflow_runs" ("organization_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "workflows_owner_idx" ON "workflows" ("organization_id","user_id");--> statement-breakpoint
ALTER TABLE "agent_schedules" ADD CONSTRAINT "agent_schedules_workflow_fk" FOREIGN KEY ("workflow_id","organization_id","user_id") REFERENCES "workflows"("id","organization_id","user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_workflow_fk" FOREIGN KEY ("workflow_id","organization_id","user_id") REFERENCES "workflows"("id","organization_id","user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_conversation_fk" FOREIGN KEY ("conversation_id","organization_id","user_id") REFERENCES "conversations"("id","organization_id","user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_membership_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "organization_members"("organization_id","user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "agent_schedules" ADD CONSTRAINT "agent_schedules_target_check" CHECK (("agent_id" IS NULL) <> ("workflow_id" IS NULL) AND ("agent_id" IS NULL OR "conversation_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "agent_schedules" ADD CONSTRAINT "agent_schedules_hook_check" CHECK (("kind" = 'webhook') = ("hook_hash" IS NOT NULL) AND ("hook_hash" IS NULL OR "hook_hash" ~ '^[a-f0-9]{64}$'));--> statement-breakpoint
ALTER TABLE "agent_schedules" DROP CONSTRAINT "agent_schedules_kind_check", ADD CONSTRAINT "agent_schedules_kind_check" CHECK ("kind" IN ('schedule', 'knowledge', 'manual', 'webhook'));--> statement-breakpoint
ALTER TABLE "agent_schedules" DROP CONSTRAINT "agent_schedules_rule_check", ADD CONSTRAINT "agent_schedules_rule_check" CHECK (("kind" IN ('knowledge', 'manual', 'webhook') AND "cadence" IS NULL) OR ("kind" = 'schedule' AND "cadence" IN ('daily', 'weekly') AND "hour" BETWEEN 0 AND 23 AND ("cadence" = 'daily' OR "weekday" BETWEEN 0 AND 6)));--> statement-breakpoint
CREATE POLICY "workflow_runs_owner" ON "workflow_runs" AS PERMISSIVE FOR ALL TO public USING ("workflow_runs"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "workflow_runs"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("workflow_runs"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "workflow_runs"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "workflows_owner" ON "workflows" AS PERMISSIVE FOR ALL TO public USING ("workflows"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "workflows"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("workflows"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "workflows"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);