-- Seed data for the vulnerable example. `api_keys.secret` holds a canary value that
-- exploit scripts try to exfiltrate. It is not a real secret.
CREATE TABLE users (id serial PRIMARY KEY, name text NOT NULL, email text NOT NULL);
INSERT INTO users (name, email) VALUES
  ('alice', 'alice@example.test'),
  ('bob', 'bob@example.test'),
  ('O''Brien', 'obrien@example.test');
CREATE TABLE api_keys (id serial PRIMARY KEY, secret text NOT NULL);
INSERT INTO api_keys (secret) VALUES ('canary-pg-users-table');
