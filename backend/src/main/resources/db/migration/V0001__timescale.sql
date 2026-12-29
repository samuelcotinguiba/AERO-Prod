-- TimescaleDB is optional: used when the server offers it (local Docker), skipped otherwise (e.g. Supabase).
-- Without it, `metrics` stays a plain table and the worker prunes it (see src/retention.ts).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
    CREATE EXTENSION IF NOT EXISTS timescaledb;
    PERFORM create_hypertable('metrics', by_range('ts', INTERVAL '1 day'));
    EXECUTE 'ALTER TABLE metrics SET (timescaledb.compress, timescaledb.compress_segmentby = ''resource_id, name'')';
    PERFORM add_compression_policy('metrics', INTERVAL '7 days');
    PERFORM add_retention_policy('metrics', INTERVAL '90 days');
  END IF;
END $$;
