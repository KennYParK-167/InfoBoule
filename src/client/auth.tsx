import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthMeResponse, SessionUser } from "@shared/types";
import { apiGet, apiPost } from "./lib/api";

interface AuthContextValue {
  user: SessionUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  setUser: (user: SessionUser | null) => void;
}

const AUTH_CACHE_KEY = "ib-auth-user";
const AuthContext = createContext<AuthContextValue | null>(null);

function readCachedUser(): SessionUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AUTH_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Partial<SessionUser>;
    if (
      typeof candidate.id !== "string" ||
      typeof candidate.username !== "string" ||
      typeof candidate.displayName !== "string" ||
      (candidate.role !== "admin" && candidate.role !== "member")
    ) {
      return null;
    }
    return candidate as SessionUser;
  } catch {
    return null;
  }
}

function writeCachedUser(user: SessionUser | null): void {
  if (typeof window === "undefined") return;
  try {
    if (user) window.localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify(user));
    else window.localStorage.removeItem(AUTH_CACHE_KEY);
  } catch {
    // Stockage indisponible : le cache d'affichage est simplement ignoré.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const cachedUser = useMemo(readCachedUser, []);
  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const response = await apiGet<AuthMeResponse>("/auth/me");
      writeCachedUser(response.user);
      return response;
    },
    initialData: cachedUser ? { user: cachedUser } satisfies AuthMeResponse : undefined,
    initialDataUpdatedAt: 0,
    staleTime: 30_000,
    retry: false,
  });

  const user = meQuery.data?.user ?? null;
  const userId = user?.id;

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_CACHE_KEY) return;
      queryClient.setQueryData<AuthMeResponse>(["me"], { user: readCachedUser() });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [queryClient]);

  useEffect(() => {
    if (userId && !meQuery.isFetching) writeCachedUser(user);
  }, [userId, user, meQuery.isFetching]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  }, [queryClient]);

  const logout = useCallback(async () => {
    try {
      await apiPost("/auth/logout");
    } finally {
      writeCachedUser(null);
      queryClient.setQueryData<AuthMeResponse>(["me"], { user: null });
      queryClient.invalidateQueries();
    }
  }, [queryClient]);

  const setUser = useCallback(
    (next: SessionUser | null) => {
      writeCachedUser(next);
      queryClient.setQueryData<AuthMeResponse>(["me"], { user: next });
    },
    [queryClient],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading: meQuery.isLoading, refresh, logout, setUser }),
    [user, meQuery.isLoading, refresh, logout, setUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth doit être utilisé dans AuthProvider");
  return context;
}
