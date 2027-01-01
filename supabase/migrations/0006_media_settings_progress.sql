-- 0006 — Médias V1, liaisons contenu ↔ média, réglages, reprise de lecture.

CREATE TABLE infoboule.media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_key text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  width integer CHECK (width IS NULL OR width > 0),
  height integer CHECK (height IS NULL OR height > 0),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  alt_text text CHECK (alt_text IS NULL OR char_length(alt_text) <= 300),
  caption text CHECK (caption IS NULL OR char_length(caption) <= 500),
  uploaded_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT media_storage_key_key UNIQUE (storage_key),
  CONSTRAINT media_storage_key_format CHECK (storage_key ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$')
);

-- Suivi des utilisations d'un média (contrôle d'accès + préparation V2).
CREATE TABLE infoboule.media_links (
  media_id uuid NOT NULL REFERENCES infoboule.media (id) ON DELETE CASCADE,
  page_id uuid REFERENCES infoboule.pages (id) ON DELETE CASCADE,
  article_id uuid REFERENCES infoboule.articles (id) ON DELETE CASCADE,
  CONSTRAINT media_links_one_target CHECK ((page_id IS NOT NULL) <> (article_id IS NOT NULL))
);

CREATE UNIQUE INDEX media_links_page_key ON infoboule.media_links (media_id, page_id) WHERE page_id IS NOT NULL;
CREATE UNIQUE INDEX media_links_article_key ON infoboule.media_links (media_id, article_id) WHERE article_id IS NOT NULL;
CREATE INDEX media_links_page_idx ON infoboule.media_links (page_id) WHERE page_id IS NOT NULL;
CREATE INDEX media_links_article_idx ON infoboule.media_links (article_id) WHERE article_id IS NOT NULL;

CREATE TABLE infoboule.reading_progress (
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  resource_type text NOT NULL CHECK (resource_type IN ('page', 'article')),
  resource_id uuid NOT NULL,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  progress numeric(5, 4) CHECK (progress IS NULL OR (progress >= 0 AND progress <= 1)),
  PRIMARY KEY (user_id, resource_type, resource_id)
);

CREATE INDEX reading_progress_user_recent_idx ON infoboule.reading_progress (user_id, last_read_at DESC);

CREATE TABLE infoboule.settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL
);

CREATE TRIGGER settings_set_updated_at
  BEFORE UPDATE ON infoboule.settings
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

INSERT INTO infoboule.settings (key, value) VALUES
  ('site.title', '"Infoboule"'::jsonb),
  ('site.description', '"Documentation technique et articles pratiques pour développeurs."'::jsonb),
  ('registration.enabled', 'true'::jsonb),
  ('comments.enabled', 'true'::jsonb);
