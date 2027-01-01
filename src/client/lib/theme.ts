import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(currentTheme);

  useEffect(() => {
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
