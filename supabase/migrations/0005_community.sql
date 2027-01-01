-- 0005 — Commentaires, réactions et signalements.

CREATE TABLE infoboule.comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id uuid REFERENCES infoboule.pages (id) ON DELETE CASCADE,
  article_id uuid REFERENCES infoboule.articles (id) ON DELETE CASCADE,
  parent_id uuid REFERENCES infoboule.comments (id) ON DELETE CASCADE,
  -- Auteur réel : toujours conservé pour l'administration, même si is_anonymous = true.
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  is_anonymous boolean NOT NULL DEFAULT false,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden', 'deleted')),
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT comments_one_target CHECK ((page_id IS NOT NULL) <> (article_id IS NOT NULL)),
  CONSTRAINT comments_body_len CHECK (char_length(body) BETWEEN 1 AND 4000),
  CONSTRAINT comments_deleted_consistency CHECK (status <> 'deleted' OR deleted_at IS NOT NULL)
);

CREATE INDEX comments_page_idx ON infoboule.comments (page_id, created_at) WHERE page_id IS NOT NULL;
CREATE INDEX comments_article_idx ON infoboule.comments (article_id, created_at) WHERE article_id IS NOT NULL;
CREATE INDEX comments_parent_idx ON infoboule.comments (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX comments_user_idx ON infoboule.comments (user_id, created_at DESC);

CREATE TRIGGER comments_set_updated_at
  BEFORE UPDATE ON infoboule.comments
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

-- Un seul niveau de réponse : le parent doit exister, être un commentaire racine
-- et cibler le même contenu (page ou article).
CREATE OR REPLACE FUNCTION infoboule.check_comment_parent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_parent infoboule.comments%ROWTYPE;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_parent FROM infoboule.comments WHERE id = NEW.parent_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_NOT_FOUND';
  END IF;
  IF v_parent.parent_id IS NOT NULL THEN
    RAISE EXCEPTION 'REPLY_DEPTH_EXCEEDED';
  END IF;
  IF v_parent.page_id IS DISTINCT FROM NEW.page_id OR v_parent.article_id IS DISTINCT FROM NEW.article_id THEN
    RAISE EXCEPTION 'PARENT_TARGET_MISMATCH';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER comments_parent_check
  BEFORE INSERT OR UPDATE OF parent_id, page_id, article_id ON infoboule.comments
  FOR EACH ROW EXECUTE FUNCTION infoboule.check_comment_parent();

CREATE TABLE infoboule.comment_reactions (
  comment_id uuid NOT NULL REFERENCES infoboule.comments (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  type text NOT NULL DEFAULT 'like' CHECK (type IN ('like')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, user_id, type)
);

CREATE TABLE infoboule.comment_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id uuid NOT NULL REFERENCES infoboule.comments (id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('spam', 'abuse', 'off_topic', 'other')),
  details text CHECK (details IS NULL OR char_length(details) <= 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  resolved_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  resolved_at timestamptz,
  resolution_note text CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT comment_reports_unique_reporter UNIQUE (comment_id, reporter_id),
  CONSTRAINT comment_reports_resolution_consistency CHECK (status = 'open' OR resolved_at IS NOT NULL)
);

CREATE INDEX comment_reports_status_idx ON infoboule.comment_reports (status, created_at DESC);
CREATE INDEX comment_reports_comment_idx ON infoboule.comment_reports (comment_id);
