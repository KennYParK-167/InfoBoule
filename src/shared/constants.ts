/**
 * Constantes partagées entre le Worker et le client.
 * Toute règle de sécurité reste appliquée côté serveur : ces valeurs servent
 * à la validation de forme et à l'affichage.
 */

export const ACCESS_LEVELS = ["public", "member", "premium"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  public: "Public",
  member: "Membre",
  premium: "Premium",
};

export const SEX_VALUES = ["female", "male", "other", "unspecified"] as const;
export type SexValue = (typeof SEX_VALUES)[number];

export const SEX_LABELS: Record<SexValue, string> = {
  female: "Femme",
  male: "Homme",
  other: "Autre",
  unspecified: "Ne pas préciser",
};

export const ROLES = ["member", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const MIN_AGE_YEARS = 14;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;
export const USERNAME_PATTERN = /^[A-Za-z0-9_-]+$/;

export const DISPLAY_NAME_MIN_LENGTH = 3;
export const DISPLAY_NAME_MAX_LENGTH = 30;
export const DISPLAY_NAME_PATTERN = /^[\p{L}\p{N}_ -]+$/u;

export const BIO_MAX_LENGTH = 500;
export const STATUS_TEXT_MAX_LENGTH = 120;

export const PREMIUM_DURATIONS = [60, 365] as const;
export type PremiumDuration = (typeof PREMIUM_DURATIONS)[number];

export const PREMIUM_LABELS = {
  member: "Membre",
  premium: "Premium (60J)",
  vip: "VIP (1 an)",
} as const;

export type PremiumLabel = (typeof PREMIUM_LABELS)[keyof typeof PREMIUM_LABELS];

/** Format d'un code Premium : 16 caractères Base32 (A-Z, 2-7). */
export const PREMIUM_CODE_LENGTH = 16;
export const PREMIUM_CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const RECOVERY_CODE_COUNT = 10;

export const AUDIT_RETENTION_DAYS = 180;

export const COMMENT_MAX_LENGTH = 4000;
export const COMMENT_MIN_LENGTH = 1;
