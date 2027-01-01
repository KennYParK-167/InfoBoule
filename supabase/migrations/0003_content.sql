-- 0003 — Contenus : technologies, documentations, chapitres, pages, articles,
-- catégories et tags. Le rendu Markdown (content_html, toc) est calculé par le Worker
-- à l'enregistrement ; la base conserve la source et le résultat.

CREATE TABLE infoboule.technologies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name extensions.citext NOT NULL,
  slug extensions.citext NOT NULL,
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT technologies_name_len CHECK (char_length(name::text) BETWEEN 1 AND 80),
  CONSTRAINT technologies_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT technologies_name_key UNIQUE (name),
  CONSTRAINT technologies_slug_key UNIQUE (slug)
);

CREATE TRIGGER technologies_set_updated_at
  BEFORE UPDATE ON infoboule.technologies
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

CREATE TABLE infoboule.documentations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  technology_id uuid NOT NULL REFERENCES infoboule.technologies (id) ON DELETE CASCADE,
  title text NOT NULL,
  slug extensions.citext NOT NULL,
  description text CHECK (description IS NULL OR char_length(description) <= 1000),
  -- Niveau d'accès proposé par défaut pour les nouvelles pages de cette documentation.
  -- Le contrôle d'accès réel s'applique sur chaque page.
  access_level text NOT NULL DEFAULT 'public' CHECK (access_level IN ('public', 'member', 'premium')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  published_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documentations_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT documentations_title_len CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT documentations_tech_slug_key UNIQUE (technology_id, slug)
);

CREATE INDEX documentations_technology_idx ON infoboule.documentations (technology_id, sort_order);
CREATE INDEX documentations_status_idx ON infoboule.documentations (status, published_at DESC);

CREATE TRIGGER documentations_set_updated_at
  BEFORE UPDATE ON infoboule.documentations
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

CREATE TABLE infoboule.chapters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documentation_id uuid NOT NULL REFERENCES infoboule.documentations (id) ON DELETE CASCADE,
  title text NOT NULL,
  slug extensions.citext NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chapters_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT chapters_title_len CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT chapters_doc_slug_key UNIQUE (documentation_id, slug)
);

CREATE INDEX chapters_documentation_idx ON infoboule.chapters (documentation_id, sort_order);

CREATE TRIGGER chapters_set_updated_at
  BEFORE UPDATE ON infoboule.chapters
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

CREATE TABLE infoboule.pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_id uuid NOT NULL REFERENCES infoboule.chapters (id) ON DELETE CASCADE,
  title text NOT NULL,
  slug extensions.citext NOT NULL,
  content_md text NOT NULL DEFAULT '',
  content_html text NOT NULL DEFAULT '',
  toc jsonb NOT NULL DEFAULT '[]'::jsonb,
  access_level text NOT NULL DEFAULT 'member' CHECK (access_level IN ('public', 'member', 'premium')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0,
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('french', infoboule.immutable_unaccent(coalesce(title, ''))), 'A') ||
    setweight(to_tsvector('french', infoboule.immutable_unaccent(coalesce(content_md, ''))), 'B')
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  CONSTRAINT pages_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT pages_title_len CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT pages_chapter_slug_key UNIQUE (chapter_id, slug)
);

CREATE INDEX pages_chapter_idx ON infoboule.pages (chapter_id, sort_order);
CREATE INDEX pages_status_idx ON infoboule.pages (status, published_at DESC);

CREATE TRIGGER pages_set_updated_at
  BEFORE UPDATE ON infoboule.pages
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

CREATE TABLE infoboule.articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  slug extensions.citext NOT NULL,
  excerpt text CHECK (excerpt IS NULL OR char_length(excerpt) <= 500),
  content_md text NOT NULL DEFAULT '',
  content_html text NOT NULL DEFAULT '',
  toc jsonb NOT NULL DEFAULT '[]'::jsonb,
  access_level text NOT NULL DEFAULT 'public' CHECK (access_level IN ('public', 'member', 'premium')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('french', infoboule.immutable_unaccent(coalesce(title, ''))), 'A') ||
    setweight(to_tsvector('french', infoboule.immutable_unaccent(coalesce(excerpt, ''))), 'B') ||
    setweight(to_tsvector('french', infoboule.immutable_unaccent(coalesce(content_md, ''))), 'C')
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  CONSTRAINT articles_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT articles_title_len CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT articles_slug_key UNIQUE (slug)
);

CREATE INDEX articles_status_idx ON infoboule.articles (status, published_at DESC);

CREATE TRIGGER articles_set_updated_at
  BEFORE UPDATE ON infoboule.articles
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

CREATE TABLE infoboule.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name extensions.citext NOT NULL,
  slug extensions.citext NOT NULL,
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_name_len CHECK (char_length(name::text) BETWEEN 1 AND 60),
  CONSTRAINT categories_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT categories_name_key UNIQUE (name),
  CONSTRAINT categories_slug_key UNIQUE (slug)
);

CREATE TABLE infoboule.tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name extensions.citext NOT NULL,
  slug extensions.citext NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tags_name_len CHECK (char_length(name::text) BETWEEN 1 AND 40),
  CONSTRAINT tags_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT tags_name_key UNIQUE (name),
  CONSTRAINT tags_slug_key UNIQUE (slug)
);

CREATE TABLE infoboule.article_categories (
  article_id uuid NOT NULL REFERENCES infoboule.articles (id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES infoboule.categories (id) ON DELETE CASCADE,
  PRIMARY KEY (article_id, category_id)
);

CREATE INDEX article_categories_category_idx ON infoboule.article_categories (category_id);

CREATE TABLE infoboule.article_tags (
  article_id uuid NOT NULL REFERENCES infoboule.articles (id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES infoboule.tags (id) ON DELETE CASCADE,
  PRIMARY KEY (article_id, tag_id)
);

CREATE INDEX article_tags_tag_idx ON infoboule.article_tags (tag_id);
