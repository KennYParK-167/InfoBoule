-- 0001 — Extensions, schéma applicatif privé, rôle restreint et helpers.
-- Le schéma `infoboule` n'est pas exposé par l'API Data Supabase : seul le Worker
-- y accède, via le rôle `infoboule_app` (privilèges limités, aucun DDL).

CREATE SCHEMA IF NOT EXISTS infoboule;
REVOKE ALL ON SCHEMA infoboule FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- Rôle applicatif. Le mot de passe est défini hors migration (jamais stocké dans le dépôt
-- ni dans l'historique des migrations).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'infoboule_app') THEN
    CREATE ROLE infoboule_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA infoboule TO infoboule_app;
GRANT USAGE ON SCHEMA extensions TO infoboule_app;

ALTER ROLE infoboule_app SET search_path = infoboule, extensions, public;
ALTER ROLE infoboule_app SET statement_timeout = '5s';
ALTER ROLE infoboule_app SET idle_in_transaction_session_timeout = '10s';

-- Tout nouvel objet créé par le rôle de migration dans `infoboule` sera utilisable
-- par le rôle applicatif, sans DDL.
ALTER DEFAULT PRIVILEGES IN SCHEMA infoboule
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO infoboule_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA infoboule
  GRANT USAGE, SELECT ON SEQUENCES TO infoboule_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA infoboule
  GRANT EXECUTE ON FUNCTIONS TO infoboule_app;

-- Wrapper IMMUTABLE autour de unaccent (la forme à un argument est STABLE et ne peut pas
-- être utilisée dans une colonne générée). Le dictionnaire est qualifié explicitement.
CREATE OR REPLACE FUNCTION infoboule.immutable_unaccent(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
SET search_path = ''
AS $$
  SELECT extensions.unaccent('extensions.unaccent'::regdictionary, value);
$$;

-- Trigger générique de mise à jour de `updated_at`.
CREATE OR REPLACE FUNCTION infoboule.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
