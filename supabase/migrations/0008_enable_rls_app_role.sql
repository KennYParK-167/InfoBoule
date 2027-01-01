-- 0008 — Défense en profondeur : RLS activée sur toutes les tables du schéma
-- applicatif, avec une politique unique réservant l'accès au rôle `infoboule_app`.
-- Les rôles `anon` et `authenticated` de Supabase n'ont déjà aucun privilège sur
-- le schéma `infoboule` (voir 0001 et 0007) ; la RLS garantit qu'aucun accès
-- accidentel futur ne pourrait contourner cette séparation.

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'infoboule' LOOP
    EXECUTE format('ALTER TABLE infoboule.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'infoboule'
        AND tablename = t.tablename
        AND policyname = 'app_role_full_access'
    ) THEN
      EXECUTE format(
        'CREATE POLICY app_role_full_access ON infoboule.%I FOR ALL TO infoboule_app USING (true) WITH CHECK (true)',
        t.tablename
      );
    END IF;
  END LOOP;
END
$$;
