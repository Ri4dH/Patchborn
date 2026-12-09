CREATE TABLE "monthly_reports" (
	"org_id" text NOT NULL,
	"app_id" text NOT NULL,
	"month" text NOT NULL,
	"data" jsonb NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monthly_reports_app_id_month_pk" PRIMARY KEY("app_id","month")
);
--> statement-breakpoint
CREATE INDEX "monthly_reports_org_id_index" ON "monthly_reports" USING btree ("org_id");--> statement-breakpoint
-- Hand-written: tenant isolation (same policy as the other tenant tables).
GRANT SELECT, INSERT, UPDATE, DELETE ON monthly_reports TO app_rls;--> statement-breakpoint
ALTER TABLE monthly_reports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON monthly_reports USING (org_id = current_org()) WITH CHECK (org_id = current_org());
