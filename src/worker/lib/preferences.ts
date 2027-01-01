import type { Client } from "pg";
import {
  DASHBOARD_WIDGET_IDS,
  READING_CODE_SIZES,
  READING_FONT_SIZES,
  READING_LINE_HEIGHTS,
  READING_MEASURES,
  READING_SPACINGS,
  type DashboardWidgetId,
} from "../../shared/constants";
import type {
  DashboardPreferences,
  DashboardWidgetPreference,
  ReadingSettings,
  UserPreferences,
} from "../../shared/types";

export const DEFAULT_READING: ReadingSettings = {
  fontSize: "md",
  lineHeight: "normal",
  spacing: "normal",
  measure: "normal",
  codeWrap: false,
  codeSize: "md",
};

export const DEFAULT_DASHBOARD: DashboardPreferences = {
  widgets: DASHBOARD_WIDGET_IDS.map((id) => ({ id, visible: true })),
};

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Normalise les paramètres de lecture (valeurs inconnues → valeurs par défaut). */
export function normalizeReading(value: unknown): ReadingSettings {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    fontSize: pickEnum(source.fontSize, READING_FONT_SIZES, DEFAULT_READING.fontSize),
    lineHeight: pickEnum(source.lineHeight, READING_LINE_HEIGHTS, DEFAULT_READING.lineHeight),
    spacing: pickEnum(source.spacing, READING_SPACINGS, DEFAULT_READING.spacing),
    measure: pickEnum(source.measure, READING_MEASURES, DEFAULT_READING.measure),
    codeWrap: source.codeWrap === true,
    codeSize: pickEnum(source.codeSize, READING_CODE_SIZES, DEFAULT_READING.codeSize),
  };
}

/** Normalise la configuration du dashboard : ordre complet, identifiants connus uniquement. */
export function normalizeDashboard(value: unknown): DashboardPreferences {
  const source = value && typeof value === "object" ? (value as { widgets?: unknown }) : {};
  const widgets: DashboardWidgetPreference[] = [];
  if (Array.isArray(source.widgets)) {
    for (const entry of source.widgets) {
      if (!entry || typeof entry !== "object") continue;
      const id = (entry as { id?: unknown }).id;
      if (typeof id !== "string" || !(DASHBOARD_WIDGET_IDS as readonly string[]).includes(id)) continue;
      if (widgets.some((item) => item.id === id)) continue;
      widgets.push({ id: id as DashboardWidgetId, visible: (entry as { visible?: unknown }).visible !== false });
    }
  }
  for (const id of DASHBOARD_WIDGET_IDS) {
    if (!widgets.some((item) => item.id === id)) widgets.push({ id, visible: true });
  }
  return { widgets };
}

export function normalizeAccentColor(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export async function loadPreferences(client: Client, userId: string): Promise<UserPreferences> {
  const { rows } = await client.query<{
    reading: unknown;
    dashboard: unknown;
    accent_color: string | null;
  }>(
    `SELECT reading, dashboard, accent_color FROM infoboule.user_preferences WHERE user_id = $1`,
    [userId],
  );
  const row = rows[0];
  return {
    reading: normalizeReading(row?.reading),
    dashboard: normalizeDashboard(row?.dashboard),
    accentColor: normalizeAccentColor(row?.accent_color),
  };
}
