-- 0007 — Index de recherche, activation des codes Premium, privilèges finaux.

-- Recherche plein texte
CREATE INDEX pages_search_vector_idx ON infoboule.pages USING gin (search_vector);
CREATE INDEX articles_search_vector_idx ON infoboule.articles USING gin (search_vector);

-- Tolérance aux fautes et suggestions (trigrammes)
CREATE INDEX technologies_name_trgm_idx ON infoboule.technologies USING gin ((name::text) extensions.gin_trgm_ops);
CREATE INDEX documentations_title_trgm_idx ON infoboule.documentations USING gin (title extensions.gin_trgm_ops);
CREATE INDEX chapters_title_trgm_idx ON infoboule.chapters USING gin (title extensions.gin_trgm_ops);
CREATE INDEX pages_title_trgm_idx ON infoboule.pages USING gin (title extensions.gin_trgm_ops);
CREATE INDEX articles_title_trgm_idx ON infoboule.articles USING gin (title extensions.gin_trgm_ops);
CREATE INDEX categories_name_trgm_idx ON infoboule.categories USING gin ((name::text) extensions.gin_trgm_ops);
CREATE INDEX tags_name_trgm_idx ON infoboule.tags USING gin ((name::text) extensions.gin_trgm_ops);
CREATE INDEX users_display_name_trgm_idx ON infoboule.users USING gin ((display_name::text) extensions.gin_trgm_ops);

-- Activation d'un code Premium. Toutes les vérifications et mises à jour sont faites
-- dans la transaction de la fonction, avec verrou sur l'utilisateur puis sur le code.
-- La durée s'ajoute au temps restant si un abonnement est encore actif.
CREATE OR REPLACE FUNCTION infoboule.redeem_premium_code(p_user_id uuid, p_code_hash bytea)
RETURNS TABLE (
  out_result text,
  out_grant_id uuid,
  out_days integer,
  out_premium_until timestamptz
)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_user infoboule.users%ROWTYPE;
  v_code infoboule.premium_codes%ROWTYPE;
  v_base timestamptz;
  v_until timestamptz;
  v_grant_id uuid;
BEGIN
  SELECT * INTO v_user FROM infoboule.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'user_not_found'::text, NULL::uuid, NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;
  IF v_user.account_status <> 'active' THEN
    RETURN QUERY SELECT 'user_suspended'::text, NULL::uuid, NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO v_code FROM infoboule.premium_codes WHERE code_hash = p_code_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_code.status = 'redeemed' THEN
    RETURN QUERY SELECT 'already_used'::text, NULL::uuid, NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;
  IF v_code.status = 'revoked' THEN
    RETURN QUERY SELECT 'revoked'::text, NULL::uuid, NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;
  IF v_code.status = 'expired' OR v_code.activation_deadline <= v_now THEN
    UPDATE infoboule.premium_codes SET status = 'expired' WHERE id = v_code.id AND status = 'unused';
    RETURN QUERY SELECT 'expired'::text, NULL::uuid, NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;

  v_base := GREATEST(v_now, COALESCE(v_user.premium_until, v_now));
  v_until := v_base + make_interval(days => v_code.duration_days);

  UPDATE infoboule.users SET premium_until = v_until WHERE id = p_user_id;
  UPDATE infoboule.premium_codes
     SET status = 'redeemed',
         activated_at = v_now,
         activated_by = p_user_id,
         subscription_end_at = v_until
   WHERE id = v_code.id;

  INSERT INTO infoboule.premium_grants (user_id, code_id, days, starts_at, ends_at, created_by)
  VALUES (p_user_id, v_code.id, v_code.duration_days, v_base, v_until, NULL)
  RETURNING id INTO v_grant_id;

  RETURN QUERY SELECT 'ok'::text, v_grant_id, v_code.duration_days, v_until;
END;
$$;

-- Privilèges finaux : le rôle applicatif peut lire/écrire les données et exécuter les
-- fonctions, sans DDL. Les rôles publics de Supabase n'ont aucun accès au schéma.
REVOKE ALL ON SCHEMA infoboule FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA infoboule TO infoboule_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA infoboule TO infoboule_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA infoboule TO infoboule_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA infoboule TO infoboule_app;
REVOKE CREATE ON SCHEMA infoboule FROM infoboule_app;
