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

// --- V2 : espace personnel -------------------------------------------------
export const FAVORITE_TYPES = ["documentation", "page", "article"] as const;
export type FavoriteType = (typeof FAVORITE_TYPES)[number];

export const FAVORITE_FOLDER_NAME_MAX = 60;

/** Texte exact à saisir pour confirmer la suppression définitive du compte. */
export const DELETE_ACCOUNT_CONFIRMATION = "SUPPRIMER";

export const NOTIFICATION_TYPES = [
  "comment_reply",
  "comment_reaction",
  "admin_reply",
  "content_published",
  "content_updated",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Délai minimal avant de réécrire la date de dernière consultation (anti-rafale). */
export const HISTORY_TOUCH_MINUTES = 5;

export const READING_FONT_SIZES = ["sm", "md", "lg", "xl"] as const;
export type ReadingFontSize = (typeof READING_FONT_SIZES)[number];

export const READING_LINE_HEIGHTS = ["compact", "normal", "relaxed"] as const;
export type ReadingLineHeight = (typeof READING_LINE_HEIGHTS)[number];

export const READING_SPACINGS = ["compact", "normal", "relaxed"] as const;
export type ReadingSpacing = (typeof READING_SPACINGS)[number];

export const READING_MEASURES = ["narrow", "normal", "wide"] as const;
export type ReadingMeasure = (typeof READING_MEASURES)[number];

export const READING_CODE_SIZES = ["sm", "md", "lg"] as const;
export type ReadingCodeSize = (typeof READING_CODE_SIZES)[number];

export const READING_LABELS = {
  fontSize: { sm: "Petite", md: "Normale", lg: "Grande", xl: "Très grande" },
  lineHeight: { compact: "Serré", normal: "Normal", relaxed: "Aéré" },
  spacing: { compact: "Compact", normal: "Normal", relaxed: "Aéré" },
  measure: { narrow: "Étroite", normal: "Normale", wide: "Large" },
  codeSize: { sm: "Petite", md: "Normale", lg: "Grande" },
} as const;

export const DASHBOARD_WIDGET_IDS = [
  "resume",
  "recent_docs",
  "recent_articles",
  "favorites",
  "progress",
  "activity",
] as const;
export type DashboardWidgetId = (typeof DASHBOARD_WIDGET_IDS)[number];

export const DASHBOARD_WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  resume: "Reprendre ma lecture",
  recent_docs: "Mes documentations récentes",
  recent_articles: "Mes articles récents",
  favorites: "Mes favoris",
  progress: "Ma progression",
  activity: "Mon activité récente",
};

export const ACCENT_PRESETS = [
  { name: "Bleu", value: "#1d4ed8" },
  { name: "Indigo", value: "#4338ca" },
  { name: "Violet", value: "#6d28d9" },
  { name: "Sarcelle", value: "#0f766e" },
  { name: "Vert", value: "#15803d" },
  { name: "Rose", value: "#be123c" },
  { name: "Orange", value: "#c2410c" },
  { name: "Ardoise", value: "#475569" },
] as const;
