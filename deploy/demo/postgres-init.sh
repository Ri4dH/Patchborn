#!/bin/sh
# Demo Postgres (docker-compose.yml): the platform database is POSTGRES_DB; this adds the
# example app's database with its seed data. Throwaway local container, no real data.
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE example"
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d example -f /seed/postgres-init.sql
