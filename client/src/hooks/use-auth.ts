import { grantedFunctions } from "@shared/functions";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getQueryFn, apiRequest, queryClient, setSessionToken } from "@/lib/queryClient";
import type { SafeUser, ModuleKey } from "@shared/schema";

// Which database a session is currently talking to (Phase 6: Test/Live split).
// Every authenticated response (/api/auth/login, /api/auth/me) carries this so
// the UI can show the "TEST DATABASE" banner and gate Test-only actions.
export type DbEnvironment = "live" | "test";

export type AuthedUser = SafeUser & { environment: DbEnvironment };

export function useSetupStatus() {
  return useQuery<{ needsSetup: boolean; testDbConfigured: boolean }>({
    queryKey: ["/api/auth/setup-status"],
  });
}

export function useCurrentUser() {
  return useQuery<AuthedUser | null>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn<AuthedUser | null>({ on401: "returnNull" }),
  });
}

export function useLogin() {
  return useMutation({
    mutationFn: async (data: { username: string; password: string; environment?: DbEnvironment }) => {
      const res = await apiRequest("POST", "/api/auth/login", data);
      const body = (await res.json()) as AuthedUser & { sessionToken?: string };
      if (body.sessionToken) setSessionToken(body.sessionToken);
      return body;
    },
    onSuccess: (user) => {
      queryClient.setQueryData(["/api/auth/me"], user);
    },
  });
}

export function useSetup() {
  return useMutation({
    mutationFn: async (data: { username: string; password: string; fullName: string }) => {
      const res = await apiRequest("POST", "/api/auth/setup", data);
      const body = (await res.json()) as SafeUser & { sessionToken?: string };
      if (body.sessionToken) setSessionToken(body.sessionToken);
      return body;
    },
    onSuccess: (user) => {
      queryClient.setQueryData(["/api/auth/me"], user);
      queryClient.invalidateQueries({ queryKey: ["/api/auth/setup-status"] });
    },
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: async (data: { username: string }) => {
      const res = await apiRequest("POST", "/api/auth/forgot-password", data);
      return (await res.json()) as { message: string };
    },
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: async (data: { token: string; password: string }) => {
      const res = await apiRequest("POST", "/api/auth/reset-password", data);
      return (await res.json()) as { message: string };
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/auth/logout");
    },
    onSuccess: () => {
      setSessionToken(null);
      qc.setQueryData(["/api/auth/me"], null);
      qc.clear();
    },
  });
}

export function canAccess(user: SafeUser | null | undefined, moduleKey: ModuleKey): boolean {
  if (!user) return false;
  if (user.isAdmin) return true;
  try {
    const perms = JSON.parse(user.permissions) as string[];
    return perms.includes(moduleKey);
  } catch {
    return false;
  }
}

export function permissionsOf(user: SafeUser | null | undefined): string[] {
  try { const p = JSON.parse(user?.permissions || "[]"); return Array.isArray(p) ? p : []; } catch { return []; }
}

/** The tabs of a page someone may open: null = all of them, [] = none. `/tenants/payments` counts as its own page. */
export function pageLimit(user: SafeUser | null | undefined, moduleKey: ModuleKey, location: string): { open: boolean; tabs: string[] | null } {
  if (canAccess(user, moduleKey)) return { open: true, tabs: null };
  const base = (u: string) => u.split("/")[1];
  const mine = grantedFunctions(permissionsOf(user)).filter((f) => f.module === moduleKey && (moduleKey === "tenants" ? f.url === location : base(f.url) === base(location)));
  return { open: mine.length > 0, tabs: mine.flatMap((f) => f.tabs ?? []) };
}
