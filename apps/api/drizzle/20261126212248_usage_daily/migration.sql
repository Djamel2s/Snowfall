CREATE TABLE "usage_daily" (
	"organization_id" uuid,
	"user_id" uuid,
	"day" date,
	"provider" text,
	"model" text DEFAULT '',
	"agent_id" text DEFAULT '',
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_daily_pkey" PRIMARY KEY("organization_id","user_id","day","provider","model","agent_id"),
	CONSTRAINT "usage_daily_provider_check" CHECK ("provider" IN ('mistral', 'openai', 'anthropic', 'google', 'groq', 'deepseek', 'xai', 'openrouter', 'together', 'fireworks', 'cerebras', 'deepinfra', 'huggingface', 'sambanova', 'moonshot', 'scaleway', 'local', 'custom', 'echo')),
	CONSTRAINT "usage_daily_model_check" CHECK (length("model") <= 120),
	CONSTRAINT "usage_daily_agent_check" CHECK ("agent_id" = '' OR "agent_id" ~ '^[0-9a-f-]{36}$'),
	CONSTRAINT "usage_daily_counts_check" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0)
);
--> statement-breakpoint
ALTER TABLE "usage_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "usage_daily" ADD CONSTRAINT "usage_daily_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "usage_daily_owner" ON "usage_daily" AS PERMISSIVE FOR ALL TO public USING ("usage_daily"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "usage_daily"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("usage_daily"."organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid AND "usage_daily"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
-- Consommation au jour près : propre à la personne, RLS imposée même au propriétaire des tables.
ALTER TABLE "usage_daily" FORCE ROW LEVEL SECURITY;