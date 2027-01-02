import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth";
import { useTheme } from "../lib/theme";
import { apiGet } from "../lib/api";
import { useApiActivity } from "../lib/apiActivity";
import { Avatar } from "./ui";
import {
  BellIcon,
  BookIcon,
  ChevronDownIcon,
  CloseIcon,
  CodeIcon,
  FileTextIcon,
  ClockIcon,
  HomeIcon,
  LayersIcon,
  MenuIcon,
  MoonIcon,
  SearchIcon,
  ShieldIcon,
  SparkleIcon,
  StarIcon,
  SunIcon,
  UserIcon,
} from "./icons";

const STORAGE_KEY = "ib-sidebar-width";
const MIN_WIDTH = 208;
const MAX_WIDTH = 384;
const DEFAULT_WIDTH = 264;

function clampWidth(value: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));
}

function readWidth(): number {
  try {
    const stored = Number(localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(stored) && stored >= MIN_WIDTH && stored <= MAX_WIDTH) return Math.round(stored);
  } catch {
    // Stockage indisponible.
  }
  return DEFAULT_WIDTH;
}

function navClass({ isActive }: { isActive: boolean }): string {
  return `nav-link${isActive ? " active" : ""}`;
}

export function AppShell() {
  const { user, loading, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const activeRequests = useApiActivity();
  const location = useLocation();
  const navigate = useNavigate();

  const unreadQuery = useQuery({
    queryKey: ["me", "notifications", "unread-count", user?.id ?? "anon"],
    queryFn: () => apiGet<{ unreadCount: number }>("/me/notifications/unread-count"),
    enabled: Boolean(user),
    refetchInterval: 30_000,
    staleTime: 15_000,
    retry: false,
  });
  const unreadCount = user ? unreadQuery.data?.unreadCount ?? 0 : 0;

  const [width, setWidth] = useState(readWidth);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(width));
    } catch {
      // Ignorer.
    }
  }, [width]);

  // Ferme le tiroir mobile et le menu profil à chaque navigation.
  useEffect(() => {
    setDrawerOpen(false);
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  // Synchronise le champ de recherche avec l'URL.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setQuery(location.pathname === "/recherche" ? params.get("q") ?? "" : "");
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const onSeparatorPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      dragState.current = { startX: event.clientX, startWidth: width };
      const onMove = (moveEvent: globalThis.PointerEvent) => {
        const state = dragState.current;
        if (!state) return;
        setWidth(clampWidth(state.startWidth + (moveEvent.clientX - state.startX)));
      };
      const onUp = () => {
        dragState.current = null;
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
      };
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onUp);
    },
    [width],
  );

  const onSeparatorKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setWidth((value) => clampWidth(value - 16));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setWidth((value) => clampWidth(value + 16));
    } else if (event.key === "Home") {
      event.preventDefault();
      setWidth(MIN_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      setWidth(MAX_WIDTH);
    } else if (event.key === "Enter") {
      event.preventDefault();
      setWidth(DEFAULT_WIDTH);
    }
  }, []);

  const onSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      navigate("/recherche");
      return;
    }
    navigate(`/recherche?q=${encodeURIComponent(trimmed)}`);
  };

  const isAdmin = user?.role === "admin";

  return (
    <div
      className="app-frame"
      style={{ ["--sidebar-current-width" as string]: `${width}px` }}
    >
      <a className="skip-link" href="#main-content">
        Aller au contenu principal
      </a>
      <div
        className={`api-progress${activeRequests > 0 ? " is-active" : ""}`}
        aria-hidden="true"
      />

      {drawerOpen && (
        <div className="drawer-overlay" aria-hidden="true" onClick={() => setDrawerOpen(false)} />
      )}

      <aside
        id="app-sidebar"
        className={`sidebar${drawerOpen ? " drawer-open" : ""}`}
        aria-label="Navigation principale"
      >
        <div className="sidebar-header">
          <Link to="/app" className="brand" aria-label="Infoboule — accueil de l'application">
            <span aria-hidden="true" className="brand-mark">
              {"{ }"}
            </span>
            <span>Infoboule</span>
          </Link>
          <button
            type="button"
            className="icon-button sidebar-close"
            aria-label="Fermer le menu"
            onClick={() => setDrawerOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="nav-group">
            <p className="nav-group-title">Explorer</p>
            <NavLink to="/app" end className={navClass}>
              <HomeIcon /> Accueil
            </NavLink>
            <NavLink to="/technologies" className={navClass}>
              <LayersIcon /> Technologies
            </NavLink>
            <NavLink to="/articles" className={navClass}>
              <FileTextIcon /> Articles
            </NavLink>
          </div>

          <div className="nav-group">
            <p className="nav-group-title">Mon espace</p>
            {loading ? (
              <div className="nav-placeholder" aria-hidden="true">
                <span className="skeleton skeleton-line" />
                <span className="skeleton skeleton-line" />
                <span className="skeleton skeleton-line" />
              </div>
            ) : user ? (
              <>
                <NavLink to="/compte" className={navClass}>
                  <UserIcon /> Mon compte
                </NavLink>
                <NavLink to="/favoris" className={navClass}>
                  <StarIcon /> Favoris
                </NavLink>
                <NavLink to="/historique" className={navClass}>
                  <ClockIcon /> Historique
                </NavLink>
                <NavLink to="/notifications" className={navClass}>
                  <BellIcon /> Notifications
                </NavLink>
                <NavLink to="/premium" className={navClass}>
                  <SparkleIcon /> Premium
                </NavLink>
              </>
            ) : (
              <>
                <NavLink to="/connexion" className={navClass}>
                  <UserIcon /> Connexion
                </NavLink>
                <NavLink to="/inscription" className={navClass}>
                  <ShieldIcon /> Créer un compte
                </NavLink>
                <NavLink to="/premium" className={navClass}>
                  <SparkleIcon /> Premium
                </NavLink>
              </>
            )}
          </div>

          {isAdmin && (
            <div className="nav-group">
              <p className="nav-group-title">Administration</p>
              <NavLink to="/admin" end className={navClass}>
                <ShieldIcon /> Tableau de bord
              </NavLink>
              <NavLink to="/admin/ide" className={navClass}>
                <CodeIcon /> IDE rédactionnel
              </NavLink>
              <NavLink to="/admin/utilisateurs" className={navClass}>
                <UserIcon /> Utilisateurs
              </NavLink>
              <NavLink to="/admin/technologies" className={navClass}>
                <BookIcon /> Technologies &amp; docs
              </NavLink>
              <NavLink to="/admin/articles" className={navClass}>
                <FileTextIcon /> Articles
              </NavLink>
              <NavLink to="/admin/medias" className={navClass}>
                <CodeIcon /> Médias
              </NavLink>
              <NavLink to="/admin/commentaires" className={navClass}>
                <ShieldIcon /> Commentaires
              </NavLink>
              <NavLink to="/admin/premium" className={navClass}>
                <SparkleIcon /> Codes Premium
              </NavLink>
              <NavLink to="/admin/audit" className={navClass}>
                <FileTextIcon /> Journal d'audit
              </NavLink>
              <NavLink to="/admin/parametres" className={navClass}>
                <LayersIcon /> Paramètres
              </NavLink>
            </div>
          )}
        </nav>

        <div
          className="sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Redimensionner la barre latérale"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={onSeparatorPointerDown}
          onKeyDown={onSeparatorKeyDown}
          onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
          title="Glisser pour redimensionner (double-clic pour réinitialiser)"
        />
      </aside>

      <div className="app-main">
        <header className="topbar" role="banner">
          <button
            type="button"
            className="icon-button mobile-menu-button"
            aria-label="Ouvrir le menu"
            aria-controls="app-sidebar"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <MenuIcon />
          </button>

          <form className="topbar-search" role="search" onSubmit={onSearchSubmit}>
            <label htmlFor="topbar-search-input" className="sr-only">
              Rechercher dans la documentation et les articles
            </label>
            <SearchIcon className="topbar-search-icon" />
            <input
              id="topbar-search-input"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher…"
              autoComplete="off"
            />
          </form>

          <div className="topbar-actions">
            {!loading && user && (
              <Link
                to="/notifications"
                className="icon-button notification-bell"
                aria-label={
                  unreadCount > 0
                    ? `Notifications — ${unreadCount} non lue${unreadCount > 1 ? "s" : ""}`
                    : "Notifications"
                }
                title="Notifications"
              >
                <BellIcon />
                {unreadCount > 0 && (
                  <span className="notification-badge" aria-hidden="true">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </Link>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={toggle}
              aria-label={theme === "dark" ? "Activer le thème clair" : "Activer le thème sombre"}
              title={theme === "dark" ? "Thème clair" : "Thème sombre"}
            >
              {theme === "dark" ? <SunIcon /> : <MoonIcon />}
            </button>

            {loading ? (
              <span className="skeleton profile-skeleton" aria-hidden="true" />
            ) : user ? (
              <div className="profile-menu" ref={menuRef}>
                <button
                  type="button"
                  className="profile-button"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  <Avatar url={user.avatarUrl} name={user.displayName} size={28} />
                  <span className="profile-name">{user.displayName}</span>
                  <ChevronDownIcon width={14} height={14} />
                </button>
                {menuOpen && (
                  <div className="dropdown" role="menu">
                    <div className="dropdown-header">
                      <strong>{user.displayName}</strong>
                      <span className="muted">@{user.username}</span>
                    </div>
                    <Link to="/compte" role="menuitem" className="dropdown-item">
                      Mon compte
                    </Link>
                    <Link to="/premium" role="menuitem" className="dropdown-item">
                      Abonnement Premium
                    </Link>
                    {isAdmin && (
                      <Link to="/admin" role="menuitem" className="dropdown-item">
                        Administration
                      </Link>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="dropdown-item dropdown-danger"
                      onClick={() => {
                        void logout().then(() => navigate("/"));
                      }}
                    >
                      Se déconnecter
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="topbar-auth">
                <Link to="/connexion" className="button button-ghost button-sm">
                  Connexion
                </Link>
                <Link to="/inscription" className="button button-primary button-sm">
                  Inscription
                </Link>
              </div>
            )}
          </div>
        </header>

        <main
          id="main-content"
          className={`app-content${location.pathname === "/admin/ide" ? " app-content-ide" : ""}`}
          tabIndex={-1}
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
