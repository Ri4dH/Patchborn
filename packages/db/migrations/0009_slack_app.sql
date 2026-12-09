CREATE TABLE "slack_installations" (
	"org_id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"team_name" text NOT NULL,
	"bot_token_enc" text NOT NULL,
	"channel_id" text NOT NULL,
	"channel_name" text NOT NULL,
	"installed_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "slack_user_links" (
	"team_id" text NOT NULL,
	"slack_user_id" text NOT NULL,
	"org_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_user_links_team_id_slack_user_id_pk" PRIMARY KEY("team_id","slack_user_id")
);
--> statement-breakpoint
CREATE INDEX "slack_installations_team_id_index" ON "slack_installations" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "slack_user_links_org_id_index" ON "slack_user_links" USING btree ("org_id");--> statement-breakpoint
-- Hand-written: tenant isolation (same policy as the other tenant tables).
GRANT SELECT, INSERT, UPDATE, DELETE ON slack_installations, slack_user_links TO app_rls;--> statement-breakpoint
ALTER TABLE slack_installations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON slack_installations USING (org_id = current_org()) WITH CHECK (org_id = current_org());--> statement-breakpoint
ALTER TABLE slack_user_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON slack_user_links USING (org_id = current_org()) WITH CHECK (org_id = current_org());
