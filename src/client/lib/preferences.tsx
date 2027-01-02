import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DASHBOARD_WIDGET_IDS,
  READING_CODE_SIZES,
  READING_FONT_SIZES,
  READING_LINE_HEIGHTS,
  READING_MEASURES,
  READING_SPACINGS,
} from "@shared/constants";
import { deriveAccent } from "@shared/accent";
import type {
  DashboardPreferences,
  DashboardWidgetPreference,
  ReadingSettings,
  UserPreferences,
} from "@shared/types";
import { useAuth } from "../auth";
import { apiGet, apiPatch } from "./api";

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

export const DEFAULT_PREFERENCES: UserPreferences = {
  reading: DEFAULT_READING,
  dashboard: DEFAULT_DASHBOARD,
  accentColor: null,
};

const PREFERENCES_CACHE_KEY = "ib-preferences";

interface CachedPreferences {
  userId: string;
  preferences: UserPreferences;
}

function normalizeReading(value: Partial<ReadingSettings> | undefined): ReadingSettings {
  const source = value ?? {};
  const pick = <T extends string>(input: unknown, allowed: readonly T[], fallback: T): T =>
    typeof input === "string" && (allowed as readonly string[]).includes(input) ? (input as T) : fallback;
  return {
    fontSize: pick(source.fontSize, READING_FONT_SIZES, DEFAULT_READING.fontSize),
    lineHeight: pick(source.lineHeight, READING_LINE_HEIGHTS, DEFAULT_READING.lineHeight),
    spacing: pick(source.spacing, READING_SPACINGS, DEFAULT_READING.spacing),
    measure: pick(source.measure, READING_MEASURES, DEFAULT_READING.measure),
    codeWrap: source.codeWrap === true,
    codeSize: pick(source.codeSize, READING_CODE_SIZES, DEFAULT_READING.codeSize),
  };
}

function normalizeDashboard(value: Partial<DashboardPreferences> | undefined): DashboardPreferences {
  const widgets: DashboardWidgetPreference[] = [];
  if (Array.isArray(value?.widgets)) {
    for (const entry of value.widgets) {
      if (!entry || !DASHBOARD_WIDGET_IDS.includes(entry.id)) continue;
      if (widgets.some((item) => item.id === entry.id)) continue;
      widgets.push({ id: entry.id, visible: entry.visible !== false });
    }
  }
  for (const id of DASHBOARD_WIDGET_IDS) {
    if (!widgets.some((item) => item.id === id)) widgets.push({ id, visible: true });
  }
  return { widgets };
}

function readCachedPreferences(userId: string | undefined): UserPreferences | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PREFERENCES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedPreferences> | null;
    if (!parsed || parsed.userId !== userId || !parsed.preferences) return null;
    return {
      reading: normalizeReading(parsed.preferences.reading),
      dashboard: normalizeDashboard(parsed.preferences.dashboard),
      accentColor: parsed.preferences.accentColor ?? null,
    };
  } catch {
    return null;
  }
}

function writeCachedPreferences(userId: string, preferences: UserPreferences): void {
  if (typeof window === "undefined") return;
  try {
    const payload: CachedPreferences = { userId, preferences };
    window.localStorage.setItem(PREFERENCES_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Stockage indisponible : le cache d'affichage est simplement ignoré.
  }
}

function applyReadingSettings(reading: ReadingSettings, active: boolean): void {
  const root = document.documentElement;
  if (!active) {
    for (const name of [
      "--reader-font-size",
      "--reader-line-height",
      "--reader-spacing",
      "--reader-measure",
      "--reader-code-size",
      "--reader-code-wrap",
    ]) {
      root.style.removeProperty(name);
    }
    return;
  }
  const fontSizes: Record<ReadingSettings["fontSize"], string> = {
    sm: "0.95rem",
    md: "1rem",
    lg: "1.125rem",
    xl: "1.3rem",
  };
  const lineHeights: Record<ReadingSettings["lineHeight"], string> = {
    compact: "1.5",
    normal: "1.7",
    relaxed: "1.9",
  };
  const spacings: Record<ReadingSettings["spacing"], string> = {
    compact: "0.55em",
    normal: "0.85em",
    relaxed: "1.2em",
  };
  const measures: Record<ReadingSettings["measure"], string> = {
    narrow: "640px",
    normal: "760px",
    wide: "920px",
  };
  const codeSizes: Record<ReadingSettings["codeSize"], string> = {
    sm: "0.78rem",
    md: "0.875rem",
    lg: "1rem",
  };
  root.style.setProperty("--reader-font-size", fontSizes[reading.fontSize]);
  root.style.setProperty("--reader-line-height", lineHeights[reading.lineHeight]);
  root.style.setProperty("--reader-spacing", spacings[reading.spacing]);
  root.style.setProperty("--reader-measure", measures[reading.measure]);
  root.style.setProperty("--reader-code-size", codeSizes[reading.codeSize]);
  root.style.setProperty("--reader-code-wrap", reading.codeWrap ? "pre-wrap" : "pre");
}

function applyAccent(color: string | null): void {
  const existing = document.getElementById("ib-accent-style");
  if (!color) {
    existing?.remove();
    return;
  }
  const derived = deriveAccent(color);
  if (!derived) {
    existing?.remove();
    return;
  }
  const block = (selector: string, tokens: typeof derived.light) =>
    `${selector} { --accent: ${tokens.accent}; --accent-hover: ${tokens.hover}; --accent-fg: ${tokens.fg}; --accent-subtle: ${tokens.subtle}; --focus-ring: ${tokens.focus}; }`;
  const css = `${block(':root, [data-theme="light"]', derived.light)}\n${block('[data-theme="dark"]', derived.dark)}`;
  let style = existing as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = "ib-accent-style";
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

interface PreferencesContextValue {
  preferences: UserPreferences;
  loaded: boolean;
  savePreferences: (
    patch: Partial<Pick<UserPreferences, "reading" | "dashboard" | "accentColor">>,
  ) => Promise<void>;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id;
  const queryKey = useMemo(() => ["me", "preferences", userId ?? "anon"], [userId]);
  const cachedPreferences = useMemo(() => readCachedPreferences(userId), [userId]);

  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const response = await apiGet<{ preferences: UserPreferences }>("/me/preferences");
      const data = response.preferences;
      const normalized = {
        reading: normalizeReading(data.reading),
        dashboard: normalizeDashboard(data.dashboard),
        accentColor: data.accentColor ?? null,
      } satisfies UserPreferences;
      if (userId) writeCachedPreferences(userId, normalized);
      return normalized;
    },
    initialData: cachedPreferences ?? undefined,
    initialDataUpdatedAt: 0,
    enabled: Boolean(user),
    staleTime: 60_000,
    retry: false,
  });

  const preferences = user && query.data ? query.data : DEFAULT_PREFERENCES;

  useEffect(() => {
    if (userId && query.data) writeCachedPreferences(userId, query.data);
  }, [userId, query.data]);

  useLayoutEffect(() => {
    applyReadingSettings(preferences.reading, Boolean(user));
  }, [preferences.reading, user]);

  useLayoutEffect(() => {
    applyAccent(user ? preferences.accentColor : null);
  }, [preferences.accentColor, user]);

  const savePreferences = useCallback(
    async (patch: Partial<Pick<UserPreferences, "reading" | "dashboard" | "accentColor">>) => {
      if (!user) return;
      const previous =
        queryClient.getQueryData<UserPreferences>(queryKey) ??
        readCachedPreferences(user.id) ??
        DEFAULT_PREFERENCES;
      const next: UserPreferences = {
        reading: patch.reading ? normalizeReading(patch.reading) : previous.reading,
        dashboard: patch.dashboard ? normalizeDashboard(patch.dashboard) : previous.dashboard,
        accentColor: patch.accentColor !== undefined ? patch.accentColor : previous.accentColor,
      };
      queryClient.setQueryData<UserPreferences>(queryKey, next);
      writeCachedPreferences(user.id, next);
      try {
        const response = await apiPatch<{ preferences: UserPreferences }>("/me/preferences", patch);
        const server = response.preferences;
        const updated = {
          reading: normalizeReading(server.reading),
          dashboard: normalizeDashboard(server.dashboard),
          accentColor: server.accentColor ?? null,
        } satisfies UserPreferences;
        queryClient.setQueryData<UserPreferences>(queryKey, updated);
        writeCachedPreferences(user.id, updated);
      } catch (error) {
        queryClient.setQueryData<UserPreferences>(queryKey, previous);
        writeCachedPreferences(user.id, previous);
        throw error;
      }
    },
    [queryClient, queryKey, user],
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({ preferences, loaded: Boolean(query.data), savePreferences }),
    [preferences, query.data, savePreferences],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error("usePreferences doit être utilisé dans PreferencesProvider");
  return context;
}
