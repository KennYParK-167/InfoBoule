-- 0010 — V2 : préférences utilisateur, favoris et dossiers, historique de lecture,
-- notifications internes, médiathèque enrichie, suppression de compte (les
-- commentaires de l'utilisateur supprimé restent en place, marqués supprimés).

-- 1. Préférences utilisateur (paramètres de lecture, dashboard, couleur d'accent).
CREATE TABLE infoboule.user_preferences (
  user_id uuid PRIMARY KEY REFERENCES infoboule.users (id) ON DELETE CASCADE,
  reading jsonb NOT NULL DEFAULT '{}'::jsonb,
  dashboard jsonb NOT NULL DEFAULT '{}'::jsonb,
  accent_color text CHECK (accent_color IS NULL OR accent_color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_preferences_reading_object CHECK (jsonb_typeof(reading) = 'object'),
  CONSTRAINT user_preferences_dashboard_object CHECK (jsonb_typeof(dashboard) = 'object')
);

CREATE TRIGGER user_preferences_set_updated_at
  BEFORE UPDATE ON infoboule.user_preferences
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

-- 2. Dossiers personnels de favoris.
CREATE TABLE infoboule.favorite_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT favorite_folders_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  CONSTRAINT favorite_folders_name_no_control CHECK (name !~ '[[:cntrl:]]'),
  CONSTRAINT favorite_folders_id_user_key UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX favorite_folders_user_name_key
  ON infoboule.favorite_folders (user_id, lower(btrim(name)));

CREATE TRIGGER favorite_folders_set_updated_at
  BEFORE UPDATE ON infoboule.favorite_folders
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

-- 3. Favoris (documentations, pages, articles). Le dossier est facultatif :
--    folder_id NULL = dossier virtuel « Non classés ». La FK composite garantit
--    qu'un favori ne peut être rangé que dans un dossier du même utilisateur,
--    et supprimer un dossier ne supprime jamais le favori.
CREATE TABLE infoboule.favorites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  resource_type text NOT NULL CHECK (resource_type IN ('documentation', 'page', 'article')),
  resource_id uuid NOT NULL,
  folder_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT favorites_unique UNIQUE (user_id, resource_type, resource_id),
  CONSTRAINT favorites_folder_fkey FOREIGN KEY (folder_id, user_id)
    REFERENCES infoboule.favorite_folders (id, user_id) ON DELETE SET NULL (folder_id)
);

CREATE INDEX favorites_user_created_idx ON infoboule.favorites (user_id, created_at DESC);
CREATE INDEX favorites_user_folder_idx ON infoboule.favorites (user_id, folder_id, created_at DESC);
CREATE INDEX favorites_resource_idx ON infoboule.favorites (resource_type, resource_id);

-- 4. Progression : validation explicite d'une page ou d'un article.
ALTER TABLE infoboule.reading_progress ADD COLUMN completed_at timestamptz;
CREATE INDEX reading_progress_resource_idx ON infoboule.reading_progress (resource_type, resource_id);

-- 5. Historique de lecture (documentations, pages, articles).
CREATE TABLE infoboule.reading_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  resource_type text NOT NULL CHECK (resource_type IN ('documentation', 'page', 'article')),
  resource_id uuid NOT NULL,
  first_viewed_at timestamptz NOT NULL DEFAULT now(),
  last_viewed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reading_history_unique UNIQUE (user_id, resource_type, resource_id)
);

CREATE INDEX reading_history_user_recent_idx ON infoboule.reading_history (user_id, last_viewed_at DESC);
CREATE INDEX reading_history_resource_idx ON infoboule.reading_history (resource_type, resource_id);

-- Reprise de l'existant V1 (pages et articles déjà consultés).
INSERT INTO infoboule.reading_history (user_id, resource_type, resource_id, first_viewed_at, last_viewed_at)
SELECT user_id, resource_type, resource_id, last_read_at, last_read_at
  FROM infoboule.reading_progress
ON CONFLICT (user_id, resource_type, resource_id) DO NOTHING;

-- 6. Notifications internes.
CREATE TABLE infoboule.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN (
    'comment_reply', 'comment_reaction', 'admin_reply', 'content_published', 'content_updated'
  )),
  actor_user_id uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  resource_type text NOT NULL CHECK (resource_type IN ('comment', 'page', 'article', 'documentation')),
  resource_id uuid NOT NULL,
  url text NOT NULL CHECK (url ~ '^/' AND char_length(url) <= 500),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body text CHECK (body IS NULL OR char_length(body) <= 500),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_user_created_idx ON infoboule.notifications (user_id, created_at DESC);
CREATE INDEX notifications_user_unread_idx ON infoboule.notifications (user_id) WHERE read_at IS NULL;
-- Une seule notification de « j'aime » par utilisateur, acteur et commentaire.
CREATE UNIQUE INDEX notifications_reaction_dedupe
  ON infoboule.notifications (user_id, actor_user_id, resource_id)
  WHERE type = 'comment_reaction';
CREATE INDEX notifications_resource_idx ON infoboule.notifications (resource_type, resource_id);

-- 7. Médiathèque enrichie : nom lisible, nom d'origine, empreinte, miniature.
ALTER TABLE infoboule.media
  ADD COLUMN name text,
  ADD COLUMN original_name text,
  ADD COLUMN checksum bytea,
  ADD COLUMN thumb_key text,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

UPDATE infoboule.media
   SET name = COALESCE(NULLIF(btrim(alt_text), ''), 'Média ' || left(id::text, 8));

ALTER TABLE infoboule.media ALTER COLUMN name SET NOT NULL;
ALTER TABLE infoboule.media
  ADD CONSTRAINT media_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  ADD CONSTRAINT media_checksum_key UNIQUE (checksum);

CREATE INDEX media_name_trgm_idx ON infoboule.media USING gin (name extensions.gin_trgm_ops);
CREATE INDEX media_links_media_idx ON infoboule.media_links (media_id);

CREATE TRIGGER media_set_updated_at
  BEFORE UPDATE ON infoboule.media
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

-- 8. Suppression de compte : conserver les commentaires (marqués supprimés par le
--    Worker avant la suppression du compte) sans casser les réponses d'autres membres.
ALTER TABLE infoboule.comments ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE infoboule.comments DROP CONSTRAINT comments_user_id_fkey;
ALTER TABLE infoboule.comments
  ADD CONSTRAINT comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES infoboule.users (id) ON DELETE SET NULL;

-- 9. RLS + privilèges pour les nouvelles tables (0008 ne couvrait que l'existant).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'user_preferences', 'favorite_folders', 'favorites', 'reading_history', 'notifications'
  ] LOOP
    EXECUTE format('ALTER TABLE infoboule.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS app_role_full_access ON infoboule.%I', t);
    EXECUTE format(
      'CREATE POLICY app_role_full_access ON infoboule.%I FOR ALL TO infoboule_app USING (true) WITH CHECK (true)',
      t
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON infoboule.%I TO infoboule_app', t);
  END LOOP;
END
$$;
