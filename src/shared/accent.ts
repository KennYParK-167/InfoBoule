/**
 * Dérivation des couleurs d'accent personnalisées.
 * Utilisé côté serveur (validation) et côté client (application des variables CSS).
 * L'algorithme garantit un contraste WCAG AA (>= 4.5:1) dans les deux thèmes.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface AccentTokens {
  accent: string;
  hover: string;
  fg: string;
  subtle: string;
  focus: string;
}

export const ACCENT_HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function parseHex(hex: string): Rgb | null {
  if (!ACCENT_HEX_PATTERN.test(hex)) return null;
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

export function toHex(rgb: Rgb): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}

function channelLuminance(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: Rgb): number {
  return (
    0.2126 * channelLuminance(rgb.r) +
    0.7152 * channelLuminance(rgb.g) +
    0.0722 * channelLuminance(rgb.b)
  );
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

/** Mélange deux couleurs : `weight` = proportion de `a` (0..1). */
export function mixHex(a: Rgb, b: Rgb, weight: number): string {
  const w = Math.max(0, Math.min(1, weight));
  return toHex({
    r: a.r * w + b.r * (1 - w),
    g: a.g * w + b.g * (1 - w),
    b: a.b * w + b.b * (1 - w),
  });
}

/** Ajuste une couleur (assombrissement/éclaircissement) jusqu'à atteindre le contraste cible. */
export function ensureContrast(color: string, background: string, minimum = 4.5): string {
  const fg = parseHex(color);
  const bg = parseHex(background);
  if (!fg || !bg) return color;
  if (contrastRatio(fg, bg) >= minimum) return toHex(fg);
  const target = relativeLuminance(bg) > 0.5 ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
  for (let step = 1; step <= 100; step += 1) {
    const candidate = mixHex(fg, target, 1 - step / 100);
    const parsed = parseHex(candidate)!;
    if (contrastRatio(parsed, bg) >= minimum) return candidate;
  }
  return toHex(target);
}

export const THEME_BACKGROUNDS = { light: "#ffffff", dark: "#0d1117" } as const;

export function deriveAccentTheme(base: string, theme: "light" | "dark"): AccentTokens {
  const background = THEME_BACKGROUNDS[theme];
  const bg = parseHex(background)!;
  const accent = ensureContrast(base, background, 4.5);
  const accentRgb = parseHex(accent)!;
  const hoverRaw =
    theme === "light" ? mixHex(accentRgb, { r: 0, g: 0, b: 0 }, 0.84) : mixHex(accentRgb, { r: 255, g: 255, b: 255 }, 0.84);
  const hover = ensureContrast(hoverRaw, background, 4.5);
  const white = { r: 255, g: 255, b: 255 };
  const ink = { r: 11, g: 18, b: 32 };
  const fg = contrastRatio(accentRgb, white) >= contrastRatio(accentRgb, ink) ? "#ffffff" : "#0b1220";
  const subtle = mixHex(accentRgb, bg, 0.14);
  return { accent, hover, fg, subtle, focus: accent };
}

export interface DerivedAccent {
  light: AccentTokens;
  dark: AccentTokens;
}

/** Dérive les jetons clair/sombre et vérifie que le contraste AA est respecté. */
export function deriveAccent(base: string): DerivedAccent | null {
  if (!parseHex(base)) return null;
  const light = deriveAccentTheme(base, "light");
  const dark = deriveAccentTheme(base, "dark");
  const lightBg = parseHex(THEME_BACKGROUNDS.light)!;
  const darkBg = parseHex(THEME_BACKGROUNDS.dark)!;
  const ok =
    contrastRatio(parseHex(light.accent)!, lightBg) >= 4.45 &&
    contrastRatio(parseHex(dark.accent)!, darkBg) >= 4.45 &&
    contrastRatio(parseHex(light.fg)!, parseHex(light.accent)!) >= 4.45 &&
    contrastRatio(parseHex(dark.fg)!, parseHex(dark.accent)!) >= 4.45;
  return ok ? { light, dark } : null;
}
