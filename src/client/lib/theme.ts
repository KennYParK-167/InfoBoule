import { useCallback, useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";

function currentTheme(): Theme {
  const applied = document.documentElement.dataset.theme;
  if (applied === "dark" || applied === "light") return applied;
  try {
    const stored = localStorage.getItem("ib-theme");
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Stockage indisponible.
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(currentTheme);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("ib-theme", theme);
    } catch {
      // Stockage indisponible : le thème reste appliqué pour la session.
    }
  }, [theme]);

  const toggle = useCallback(() => {
    setThemeState((previous) => (previous === "dark" ? "light" : "dark"));
  }, []);

  return { theme, toggle };
}
