import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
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

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: () => apiGet<AuthMeResponse>("/auth/me"),
    staleTime: 30_000,
    retry: false,
  });

  const user = meQuery.data?.user ?? null;

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  }, [queryClient]);

  const logout = useCallback(async () => {
    try {
      await apiPost("/auth/logout");
    } finally {
      queryClient.setQueryData<AuthMeResponse>(["me"], { user: null });
      queryClient.invalidateQueries();
    }
  }, [queryClient]);

  const setUser = useCallback(
    (next: SessionUser | null) => {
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
