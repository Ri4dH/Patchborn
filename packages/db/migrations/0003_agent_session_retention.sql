CREATE TABLE "deleted_agent_sessions" (
	"session_id" text PRIMARY KEY NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
