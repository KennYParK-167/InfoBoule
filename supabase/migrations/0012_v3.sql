-- 0012 — V3 : IDE rédactionnel — historique des versions et programmation
-- de la publication des pages et des articles.

-- 1. Historique des versions (pages et articles).
CREATE TABLE infoboule.content_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_type text NOT NULL CHECK (resource_type IN ('page', 'article')),
  resource_id uuid NOT NULL,
  title text NOT NULL,
  slug text NOT NULL,
  excerpt text,
  content_md text NOT NULL DEFAULT '',
  access_level text NOT NULL CHECK (access_level IN ('public', 'member', 'premium')),
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  sort_order integer NOT NULL DEFAULT 0,
  chapter_id uuid,
  category_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  tag_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_revisions_terms_arrays CHECK (
    jsonb_typeof(category_ids) = 'array' AND jsonb_typeof(tag_ids) = 'array'
  )
);

CREATE INDEX content_revisions_resource_idx
  ON infoboule.content_revisions (resource_type, resource_id, created_at DESC);

CREATE TRIGGER content_revisions_set_updated_at
  BEFORE UPDATE ON infoboule.content_revisions
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

-- 2. Programmation de la publication (pages et articles).
ALTER TABLE infoboule.pages ADD COLUMN scheduled_at timestamptz;
ALTER TABLE infoboule.articles ADD COLUMN scheduled_at timestamptz;

CREATE INDEX pages_scheduled_idx
  ON infoboule.pages (scheduled_at) WHERE scheduled_at IS NOT NULL AND status = 'draft';
CREATE INDEX articles_scheduled_idx
  ON infoboule.articles (scheduled_at) WHERE scheduled_at IS NOT NULL AND status = 'draft';

-- 3. RLS + privilèges pour la nouvelle table.
ALTER TABLE infoboule.content_revisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_role_full_access ON infoboule.content_revisions;
CREATE POLICY app_role_full_access ON infoboule.content_revisions
  FOR ALL TO infoboule_app USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON infoboule.content_revisions TO infoboule_app;
