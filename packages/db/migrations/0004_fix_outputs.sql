CREATE TABLE "fix_outputs" (
	"fix_attempt_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"incident_id" text NOT NULL,
	"report" jsonb,
	"patch" text,
	"patch_stage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "fix_outputs_incident_id_index" ON "fix_outputs" USING btree ("incident_id");--> statement-breakpoint
CREATE INDEX "fix_outputs_created_at_index" ON "fix_outputs" USING btree ("created_at");--> statement-breakpoint
-- Hand-written: tenant isolation for fix_outputs (same policy as the other tenant tables).
GRANT SELECT, INSERT, UPDATE, DELETE ON fix_outputs TO app_rls;--> statement-breakpoint
ALTER TABLE fix_outputs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON fix_outputs USING (org_id = current_org()) WITH CHECK (org_id = current_org());
