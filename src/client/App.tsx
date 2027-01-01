import { useEffect, useState } from "react";

type Theme = "light" | "dark";

interface Health {
  ok: boolean;
  db: boolean;
  env: string;
  time: string | null;
}

function readTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function App() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [health, setHealth] = useState<Health | "loading" | "error">("loading");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("ib-theme", theme);
    } catch {
      // Stockage indisponible (navigation privée stricte) : le thème reste appliqué pour la session.
    }
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/health")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((data: Health) => {
        if (!cancelled) setHealth(data);
      })
      .catch(() => {
        if (!cancelled) setHealth("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">
          <span aria-hidden="true" className="brand-mark">
            {"{ }"}
          </span>
          Infoboule
        </span>
        <button
          type="button"
          className="button"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          aria-label={theme === "dark" ? "Activer le thème clair" : "Activer le thème sombre"}
        >
          {theme === "dark" ? "Thème clair" : "Thème sombre"}
        </button>
      </header>

      <main className="content">
        <h1>Infoboule</h1>
        <p className="lead">Documentation technique et articles pratiques pour développeurs.</p>
        <p className="muted">
          Module 0 — socle technique en cours de mise en place. L’interface complète arrive au module 3.
        </p>

        <section aria-labelledby="status-title" className="status">
          <h2 id="status-title">État du service</h2>
          <p>
            {health === "loading" && "Vérification en cours…"}
            {health === "error" && "API injoignable."}
            {typeof health === "object" &&
              (health.db
                ? `API et base de données opérationnelles (${health.env}).`
                : "API disponible, base de données injoignable.")}
          </p>
        </section>
      </main>
    </div>
  );
}
