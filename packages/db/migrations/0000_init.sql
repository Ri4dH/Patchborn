CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "domain_events" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"stream_type" text NOT NULL,
	"stream_id" text NOT NULL,
	"version" integer NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "domain_events_stream_version" UNIQUE("stream_type","stream_id","version")
);
--> statement-breakpoint
CREATE TABLE "detections" (
	"id" text NOT NULL,
	"org_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"instance_id" text NOT NULL,
	"incident_id" text,
	"fingerprint" text NOT NULL,
	"detector" text NOT NULL,
	"decision" text NOT NULL,
	"reason" text NOT NULL,
	"severity" text NOT NULL,
	"confidence" text NOT NULL,
	"virtual_patch" boolean NOT NULL,
	"sink" text NOT NULL,
	"route" jsonb NOT NULL,
	"input" jsonb NOT NULL,
	"operation_snippet" text NOT NULL,
	"app_frame" jsonb,
	"app_frames" jsonb NOT NULL,
	"git_sha" text NOT NULL,
	"ip_hash" text,
	"user_id_hash" text,
	"probe_run_id" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"grouped_at" timestamp with time zone,
	CONSTRAINT "detections_id_received_at_pk" PRIMARY KEY("id","received_at")
) PARTITION BY RANGE ("received_at");
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"incident_id" text NOT NULL,
	"channel" text NOT NULL,
	"kind" text NOT NULL,
	"recipient" text NOT NULL,
	"payload" jsonb,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL,
	CONSTRAINT "platform_settings_key_pk" PRIMARY KEY("key")
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fix_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"incident_id" text NOT NULL,
	"attempt_no" integer NOT NULL,
	"status" text NOT NULL,
	"session_id" text,
	"agent_version" text,
	"cost_usd" numeric(10, 4),
	"patch_sha256" text,
	"pr_number" integer,
	"failure_reason" text,
	"failure_detail" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"version" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"app_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"detector" text NOT NULL,
	"severity" text NOT NULL,
	"status" text NOT NULL,
	"origin" text DEFAULT 'production' NOT NULL,
	"route" text,
	"sink" text NOT NULL,
	"app_frame" jsonb,
	"first_seen" timestamp with time zone NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	"detection_count" integer DEFAULT 0 NOT NULL,
	"blocked_count" integer DEFAULT 0 NOT NULL,
	"current_fix_attempt_id" text,
	"fix_attempts" integer DEFAULT 0 NOT NULL,
	"pr_url" text,
	"pr_number" integer,
	"merge_commit_sha" text,
	"auto_fix_paused" boolean DEFAULT false NOT NULL,
	"needs_human_reason" text,
	"ignored_reason" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instances" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"hostname_hash" text NOT NULL,
	"node_version" text NOT NULL,
	"sdk_version" text NOT NULL,
	"git_sha" text NOT NULL,
	"mode" jsonb NOT NULL,
	"frameworks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"libraries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"config_version" integer,
	"counters" jsonb NOT NULL,
	"uptime_sec" bigint DEFAULT 0 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_heartbeat_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "routes" (
	"org_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"method" text NOT NULL,
	"template" text NOT NULL,
	"param_names" text[] NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	"hit_count" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "routes_environment_id_method_template_pk" PRIMARY KEY("environment_id","method","template")
);
--> statement-breakpoint
CREATE TABLE "virtual_patches" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"status" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"lifted_at" timestamp with time zone,
	"version" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apps" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"framework" text,
	"repo_full_name" text,
	"github_installation_id" bigint,
	"default_branch" text,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "environments" (
	"id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"base_url" text,
	"config_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"org_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_org_id_user_id_pk" PRIMARY KEY("org_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "orgs" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"plan" text DEFAULT 'free' NOT NULL,
	"stripe_customer_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sdk_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"environment_id" text NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "sdk_tokens_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"github_id" bigint,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_githubId_unique" UNIQUE("github_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apps" ADD CONSTRAINT "apps_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environments" ADD CONSTRAINT "environments_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environments" ADD CONSTRAINT "environments_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sdk_tokens" ADD CONSTRAINT "sdk_tokens_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sdk_tokens" ADD CONSTRAINT "sdk_tokens_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "public"."environments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_user_id_index" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_id_index" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "domain_events_org_id_created_at_index" ON "domain_events" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "detections_environment_id_fingerprint_occurred_at_index" ON "detections" USING btree ("environment_id","fingerprint","occurred_at");--> statement-breakpoint
CREATE INDEX "detections_org_id_grouped_at_index" ON "detections" USING btree ("org_id","grouped_at");--> statement-breakpoint
CREATE INDEX "notifications_incident_id_channel_sent_at_index" ON "notifications" USING btree ("incident_id","channel","sent_at");--> statement-breakpoint
CREATE INDEX "notifications_org_id_index" ON "notifications" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "fix_attempts_incident_id_index" ON "fix_attempts" USING btree ("incident_id");--> statement-breakpoint
CREATE INDEX "fix_attempts_org_id_index" ON "fix_attempts" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_open_fingerprint" ON "incidents" USING btree ("environment_id","fingerprint") WHERE status NOT IN ('resolved', 'ignored');--> statement-breakpoint
CREATE INDEX "incidents_org_id_status_index" ON "incidents" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "incidents_app_id_index" ON "incidents" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "instances_environment_id_last_heartbeat_at_index" ON "instances" USING btree ("environment_id","last_heartbeat_at");--> statement-breakpoint
CREATE INDEX "instances_org_id_index" ON "instances" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "routes_org_id_index" ON "routes" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "virtual_patches_environment_id_status_index" ON "virtual_patches" USING btree ("environment_id","status");--> statement-breakpoint
CREATE INDEX "virtual_patches_org_id_index" ON "virtual_patches" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "apps_org_id_index" ON "apps" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "environments_app_id_name_index" ON "environments" USING btree ("app_id","name");--> statement-breakpoint
CREATE INDEX "environments_org_id_index" ON "environments" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "memberships_user_id_index" ON "memberships" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sdk_tokens_org_id_index" ON "sdk_tokens" USING btree ("org_id");