import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { sslOptions } from "./index";

const url = process.env.DATABASE_URL ?? "postgres://aero:aero@localhost:5433/aero";
const client = postgres(url, { max: 1, onnotice: () => {}, ...sslOptions(url) });

await migrate(drizzle(client), {
  migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
});

// Supabase publishes the "public" schema through its REST Data API to the anon/authenticated roles.
// Aero never uses that API: lock every table so those roles can't read or write anything.
// (Aero connects as the owner, which RLS doesn't restrict.) Runs every time, so new tables are covered too.
const locked = await client.unsafe(`
  DO $$
  DECLARE t record;
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
      END LOOP;
      REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
      REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
      REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
      RAISE NOTICE 'locked';
    END IF;
  END $$;
`);
void locked;
const isSupabase = (await client.unsafe(`select 1 from pg_roles where rolname = 'anon'`)).length > 0;
if (isSupabase) console.log("Supabase: tabelas trancadas para a API pública (RLS ligado, sem acesso para anon/authenticated)");

console.log("migrations applied");
await client.end();
