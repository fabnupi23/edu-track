import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useApi } from "../api/context";
import type { Session } from "../api/types";
import { AuthContext, type AuthState } from "./useAuth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useApi();
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: "loading", user: null });

  useEffect(() => {
    let lastUserId: string | null = null;
    const unsubscribe = client.onSessionChange((session) => {
      const userId = session?.user.id ?? null;
      // Never show one person's cached grades to the next one on a shared computer.
      if (lastUserId !== null && lastUserId !== userId) queryClient.removeQueries();
      lastUserId = userId;
      setState(
        session
          ? { status: "signed-in", user: session.user }
          : { status: "signed-out", user: null },
      );
    });
    // A page load starts without an access token: the refresh cookie restores the session.
    void client.refresh();
    return unsubscribe;
  }, [client, queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      client.setSession(await client.post<Session>("/auth/login", { email, password }));
    },
    [client],
  );
  const activate = useCallback(
    async (token: string, password: string) => {
      client.setSession(await client.post<Session>("/auth/activate", { token, password }));
    },
    [client],
  );
  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      client.setSession(
        await client.post<Session>("/auth/change-password", { currentPassword, newPassword }),
      );
    },
    [client],
  );
  const logout = useCallback(() => client.logout(), [client]);

  const value = useMemo(
    () => ({ state, login, activate, changePassword, logout }),
    [state, login, activate, changePassword, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
