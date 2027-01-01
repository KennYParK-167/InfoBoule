-- 0004 — Codes Premium et historique des grants.

CREATE TABLE infoboule.premium_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash bytea NOT NULL,
  -- Indice non réversible (4 derniers caractères) pour identifier un code dans l'admin.
  code_hint text NOT NULL CHECK (code_hint ~ '^[A-Z0-9]{4}$'),
  duration_days integer NOT NULL CHECK (duration_days IN (60, 365)),
  status text NOT NULL DEFAULT 'unused' CHECK (status IN ('unused', 'redeemed', 'revoked', 'expired')),
  created_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  activation_deadline timestamptz NOT NULL,
  activated_at timestamptz,
  activated_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  subscription_end_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  revoke_reason text CHECK (revoke_reason IS NULL OR char_length(revoke_reason) <= 300),
  CONSTRAINT premium_codes_hash_key UNIQUE (code_hash),
  CONSTRAINT premium_codes_activation_deadline_after_creation CHECK (activation_deadline > created_at),
  CONSTRAINT premium_codes_redeemed_fields CHECK (
    status <> 'redeemed' OR (activated_at IS NOT NULL AND activated_by IS NOT NULL AND subscription_end_at IS NOT NULL)
  ),
  CONSTRAINT premium_codes_unactivated CHECK (status = 'redeemed' OR activated_at IS NULL),
  CONSTRAINT premium_codes_revoked_fields CHECK (status <> 'revoked' OR revoked_at IS NOT NULL),
  CONSTRAINT premium_codes_revoked_only CHECK (status = 'revoked' OR revoked_at IS NULL)
);

CREATE INDEX premium_codes_status_idx ON infoboule.premium_codes (status, created_at DESC);
CREATE INDEX premium_codes_activated_by_idx ON infoboule.premium_codes (activated_by, activated_at DESC);

CREATE TABLE infoboule.premium_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES infoboule.users (id) ON DELETE CASCADE,
  code_id uuid REFERENCES infoboule.premium_codes (id) ON DELETE SET NULL,
  days integer NOT NULL CHECK (days > 0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_by uuid REFERENCES infoboule.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT premium_grants_dates_check CHECK (ends_at > starts_at)
);

CREATE INDEX premium_grants_user_idx ON infoboule.premium_grants (user_id, created_at DESC);
