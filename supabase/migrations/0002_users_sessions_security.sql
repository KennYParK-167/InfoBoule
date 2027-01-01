-- 0002 — Comptes, sessions, codes de récupération, throttling, journal d'audit.

CREATE TABLE infoboule.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username extensions.citext NOT NULL,
  password_hash text NOT NULL,
  display_name extensions.citext NOT NULL,
  birth_date date NOT NULL,
  sex text NOT NULL CHECK (sex IN ('female', 'male', 'other', 'unspecified')),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  account_status text NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended')),
  premium_until timestamptz,
  profile_visibility text NOT NULL DEFAULT 'public' CHECK (profile_visibility IN ('public', 'private')),
  bio text CHECK (bio IS NULL OR char_length(bio) <= 500),
  status_text text CHECK (status_text IS NULL OR char_length(status_text) <= 120),
  avatar_key text,
  totp_secret_enc text,
  totp_enabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_username_len CHECK (char_length(username::text) BETWEEN 3 AND 30),
  CONSTRAINT users_username_charset CHECK (username::text ~ '^[A-Za-z0-9_-]+$'),
  CONSTRAINT users_display_name_len CHECK (char_length(btrim(display_name::text)) BETWEEN 3 AND 30),
  CONSTRAINT users_display_name_no_control CHECK (display_name::text !~ '[[:cntrl:]]'),
  CONSTRAINT users_username_display_name_distinct CHECK (lower(username::text) <> lower(btrim(display_name::text))),
  CONSTRAINT users_birth_date_sane CHECK (birth_date > DATE '1900-01-01'),
  CONSTRAINT users_avatar_key_format CHECK (avatar_key IS NULL OR avatar_key ~ '^[0-9a-f-]{36}\.jpg$'),
  CONSTRAINT users_totp_consistency CHECK ((totp_secret_enc IS NULL) = (totp_enabled_at IS NULL))
);

-- Unicité insensible à la casse (type citext).
CREATE UNIQUE INDEX users_username_key ON infoboule.users (username);
CREATE UNIQUE INDEX users_display_name_key ON infoboule.users (display_name);
CREATE INDEX users_premium_until_idx ON infoboule.users (premium_until) WHERE premium_until IS NOT NULL;

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON infoboule.users
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

CREATE TABLE infoboule.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  revoked_at timestamptz,
  revoked_reason text CHECK (
    revoked_reason IN ('logout', 'new_login', 'admin', 'password_change', 'recovery', 'expired', 'security', 'account_suspended', '2fa_reset')
  ),
  ip_hash bytea,
  user_agent text,
  CONSTRAINT sessions_dates_check CHECK (expires_at <= absolute_expires_at),
  CONSTRAINT sessions_revocation_consistency CHECK ((is_active AND revoked_at IS NULL) OR (NOT is_active AND revoked_at IS NOT NULL))
);

-- Invariant central : au plus une session active par compte.
CREATE UNIQUE INDEX sessions_one_active_per_user ON infoboule.sessions (user_id) WHERE is_active;
CREATE INDEX sessions_user_created_idx ON infoboule.sessions (user_id, created_at DESC);

CREATE TABLE infoboule.recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  code_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);

CREATE INDEX recovery_codes_user_idx ON infoboule.recovery_codes (user_id);
CREATE UNIQUE INDEX recovery_codes_hash_key ON infoboule.recovery_codes (code_hash);

-- Compteurs de limitation des tentatives (connexion, récupération, réauthentification…).
CREATE TABLE infoboule.auth_throttle (
  key text PRIMARY KEY,
  fail_count integer NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER auth_throttle_set_updated_at
  BEFORE UPDATE ON infoboule.auth_throttle
  FOR EACH ROW EXECUTE FUNCTION infoboule.set_updated_at();

CREATE TABLE infoboule.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('auth', 'security', 'content', 'premium', 'moderation', 'admin')),
  action text NOT NULL,
  actor_user_id uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  target_type text,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_hash bytea,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_logs_created_idx ON infoboule.audit_logs (created_at DESC);
CREATE INDEX audit_logs_category_created_idx ON infoboule.audit_logs (category, created_at DESC);
CREATE INDEX audit_logs_actor_created_idx ON infoboule.audit_logs (actor_user_id, created_at DESC);
