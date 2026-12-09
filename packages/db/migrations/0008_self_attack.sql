CREATE TABLE "self_attack_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"status" text NOT NULL,
	"trigger" text NOT NULL,
	"nonce" text NOT NULL,
	"verified_at" timestamp with time zone,
	"requests_sent" integer DEFAULT 0 NOT NULL,
	"report" jsonb,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "environments" ADD COLUMN "self_attack" jsonb;--> statement-breakpoint
CREATE INDEX "self_attack_runs_environment_id_started_at_index" ON "self_attack_runs" USING btree ("environment_id","started_at");--> statement-breakpoint
CREATE INDEX "self_attack_runs_org_id_index" ON "self_attack_runs" USING btree ("org_id");--> statement-breakpoint
-- Hand-written: tenant isolation (same policy as the other tenant tables).
GRANT SELECT, INSERT, UPDATE, DELETE ON self_attack_runs TO app_rls;--> statement-breakpoint
ALTER TABLE self_attack_runs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON self_attack_runs USING (org_id = current_org()) WITH CHECK (org_id = current_org());
