-- 0011 — Suppression de compte : un code Premium activé par un utilisateur
-- supprimé reste tracé (activated_at, subscription_end_at) mais activated_by
-- redevient NULL (ON DELETE SET NULL). L'ancienne contrainte exigeait
-- activated_by non NULL pour un code « redeemed », ce qui bloquait la
-- suppression du compte. On conserve les champs indispensables à l'historique.
ALTER TABLE infoboule.premium_codes DROP CONSTRAINT premium_codes_redeemed_fields;
ALTER TABLE infoboule.premium_codes
  ADD CONSTRAINT premium_codes_redeemed_fields CHECK (
    status <> 'redeemed' OR (activated_at IS NOT NULL AND subscription_end_at IS NOT NULL)
  );
