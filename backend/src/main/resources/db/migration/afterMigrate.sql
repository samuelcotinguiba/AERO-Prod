-- O Flyway roda este arquivo ao fim de cada migrate, mesmo sem migração nova.
-- O Supabase publica o esquema "public" pela API REST para os papéis anon/authenticated.
-- O Aero não usa essa API: tranca todas as tabelas para que esses papéis não leiam nem gravem nada.
-- (O Aero conecta como dono das tabelas, que o RLS não restringe.)
-- Em um banco sem o papel anon, como o local, não faz nada.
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
    RAISE NOTICE 'Supabase: tabelas trancadas para a API publica';
  END IF;
END $$;
