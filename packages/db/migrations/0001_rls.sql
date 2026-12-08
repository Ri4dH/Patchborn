-- Hand-written: tenant isolation (docs/06 §Row-level security, docs/09 T7), detection
-- partitions and cross-tenant lookups that must not need a privileged connection.

-- The API and workers run every tenant transaction as app_rls (SET LOCAL ROLE), which is
-- not the table owner and has no BYPASSRLS, so policies always apply.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls') THEN
    CREATE ROLE app_rls NOLOGIN;
  END IF;
END $$;--> statement-breakpoint
GRANT app_rls TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_rls;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON
  orgs, memberships, apps, environments, sdk_tokens, domain_events, incidents, fix_attempts,
  virtual_patches, instances, routes, detections, notifications
TO app_rls;--> statement-breakpoint
GRANT SELECT ON users TO app_rls;--> statement-breakpoint

CREATE FUNCTION current_org() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.org_id', true), '') $$;--> statement-breakpoint
CREATE FUNCTION current_app_user() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '') $$;--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['apps', 'environments', 'sdk_tokens', 'domain_events', 'incidents',
    'fix_attempts', 'virtual_patches', 'instances', 'routes', 'detections', 'notifications']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (org_id = current_org()) WITH CHECK (org_id = current_org())', t);
  END LOOP;
END $$;--> statement-breakpoint

ALTER TABLE orgs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON orgs USING (id = current_org()) WITH CHECK (id = current_org());--> statement-breakpoint

-- A user sees their own memberships (to pick an org) and all memberships of the current org.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON memberships
  USING (org_id = current_org() OR user_id = current_app_user())
  WITH CHECK (org_id = current_org());--> statement-breakpoint

-- Users: yourself, and members of the current org. Written only by Better Auth (owner).
ALTER TABLE users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY member_visibility ON users USING (
  id = current_app_user()
  OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.org_id = current_org())
);--> statement-breakpoint

-- Detections are partitioned by month; a default partition catches anything unplanned.
CREATE TABLE detections_default PARTITION OF detections DEFAULT;--> statement-breakpoint
CREATE FUNCTION ensure_detection_partition(month date) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  start_at date := date_trunc('month', month)::date;
  name text := format('detections_y%sm%s', to_char(start_at, 'YYYY'), to_char(start_at, 'MM'));
BEGIN
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF detections FOR VALUES FROM (%L) TO (%L)',
    name, start_at, (start_at + interval '1 month')::date);
  RETURN name;
END $$;--> statement-breakpoint
SELECT ensure_detection_partition((now() + (n || ' month')::interval)::date) FROM generate_series(0, 2) AS n;--> statement-breakpoint

-- SDK token → environment, before any org is known. SECURITY DEFINER keeps this the only
-- cross-tenant read the app role can do, and it returns only ids for a matching hash.
CREATE FUNCTION sdk_token_lookup(token_hash text)
RETURNS TABLE (token_id text, org_id text, environment_id text, app_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id, t.org_id, t.environment_id, e.app_id
  FROM sdk_tokens t JOIN environments e ON e.id = t.environment_id
  WHERE t.hash = token_hash AND t.revoked_at IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION sdk_token_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sdk_token_lookup(text) TO app_rls;
