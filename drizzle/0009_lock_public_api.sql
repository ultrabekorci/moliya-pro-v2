-- Supabase `public` sxemasini Data API (PostgREST) orqali avtomatik ochadi:
-- `anon` kalit bilan har kim jadvallarni o'qishi/yozishi mumkin bo'lib qoladi.
-- Ilova bazaga to'g'ridan-to'g'ri (jadval egasi sifatida) ulanadi, shuning
-- uchun bu ochiq yo'l kerak emas — uni ikki qatlamda yopamiz:
--   1. har bir jadvalda RLS yoqiladi (siyosat yo'q = API orqali hech narsa ko'rinmaydi);
--   2. `anon`/`authenticated` rollaridan huquqlar olinadi, kelajakdagi jadvallar uchun ham.
-- Jadval egasi RLS'dan ozod, ya'ni ilovaning o'zi avvalgidek ishlaydi.
-- Oddiy PostgreSQL'da (Neon, lokal) bu rollar yo'q — o'sha qism o'tkazib yuboriladi.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;--> statement-breakpoint
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;
