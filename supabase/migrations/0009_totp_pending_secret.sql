-- 0009 — Autorise l'existence d'un secret TOTP en attente de confirmation.
-- Le secret est enregistré lors de l'étape `setup`, puis `totp_enabled_at` est
-- renseigné à l'étape `enable` après vérification d'un premier code.

ALTER TABLE infoboule.users DROP CONSTRAINT users_totp_consistency;
ALTER TABLE infoboule.users
  ADD CONSTRAINT users_totp_pending CHECK (totp_enabled_at IS NULL OR totp_secret_enc IS NOT NULL);
