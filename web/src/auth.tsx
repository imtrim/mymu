import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { api, ApiError, onUnauthorized, type User } from "@/api";
import { claimOffline, releaseOffline } from "@/lib/offlineAudio";
import { usePlayer } from "@/player";
import { queryClient } from "@/queries";

const USER_CACHE = "mc-user";

function readCachedUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_CACHE);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    setUser(null);
    queryClient.clear();
    usePlayer.getState().clearQueue();
  }, []);

  const refresh = useCallback(async () => {
    try {
      setUser(await api.me());
    } catch (caught) {
      if (caught instanceof ApiError && (caught.status === 401 || caught.status === 403)) {
        setUser(null);
      } else {
        setUser((current) => current ?? readCachedUser());
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (user) {
      localStorage.setItem(USER_CACHE, JSON.stringify(user));
      claimOffline(user.id);
    }
  }, [user]);

  useEffect(() => {
    onUnauthorized(() => {
      localStorage.removeItem(USER_CACHE);
      setUser(null);
      queryClient.clear();
    });
    return () => onUnauthorized(null);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      localStorage.removeItem(USER_CACHE);
      clearSession();
      await releaseOffline().catch(() => undefined);
    }
  }, [clearSession]);

  const value = useMemo(
    () => ({ user, loading, refresh, logout }),
    [user, loading, refresh, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}
