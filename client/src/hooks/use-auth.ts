import { SCREEN_CODES, screenAt } from "@shared/access-codes";
import { areasOf } from "@shared/access-grants";
import { codesNeeded, holdsCodes } from "@shared/access-map";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getQueryFn, apiRequest, queryClient, setPageEnvironment, setSessionToken } from "@/lib/queryClient";
import type { SafeUser } from "@shared/schema";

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
      setPageEnvironment(body.environment);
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
      setPageEnvironment(null);
      qc.setQueryData(["/api/auth/me"], null);
      qc.clear();
    },
  });
}

/** Does this person hold the permission code? With several, any one of them is enough. */
export const may = (user: SafeUser | null | undefined, ...codes: string[]): boolean => !!user && codes.some((c) => !!user.isAdmin || !!user.codes?.includes(c));

/** Would the server answer this address for them? Asked before loading figures that a page shows only to some. */
export function mayRead(user: SafeUser | null | undefined, path: string): boolean {
  if (!user) return false;
  const codes = new Set(user.codes ?? []);
  return !!user.isAdmin || holdsCodes({ codes, areas: areasOf(codes) }, codesNeeded({ method: "GET", path }));
}

/** Staff open a Settings screen with its code. Another administrator holds every code by default, so for them these stay with the main "admin" account. */
const ownerOnly = (user: SafeUser | null | undefined, url: string) => /^\/settings(\/|$)/.test(url) && user?.username !== "admin" && (!!user?.isAdmin || url.startsWith("/settings/rates"));
export const mayOpen = (user: SafeUser | null | undefined, location: string): boolean => {
  const screen = screenAt(location);
  return !!screen && may(user, screen.code) && !ownerOnly(user, location);
};

/** The tabs at a page's own address; every other tab is the last part of its address. */
const FIRST_TABS: Record<string, string[]> = {
  "/accommodation": ["bookings"], "/housekeeping": ["rooms"], "/cashier-shift": ["mine"], "/waste": ["records"], "/quotations": ["list"], "/bar-restaurant": ["open", "closed"], "/lists": ["tables"], "/guest-reviews": ["reviews"], "/inspections": ["new"], "/shop": ["till"],
  "/wifi": ["sessions"], "/internal-requisitions": ["requisitions"], "/purchasing": ["requisitions"], "/inventory": ["balances"], "/finance-daily": ["receipts"], "/documents": ["invoices"], "/finance": ["accounts"],
  "/leave": ["requests"], "/water-sales": ["history"], "/maintenance": ["issues"], "/reports": ["overview"], "/system-admin": ["approval"], "/assets": ["register"], "/vehicles": ["list"], "/movie-tickets": ["check", "record"], "/online-bookings": ["verify", "history"],
};
/** The tabs of the page at this address that a person may open; null when they hold all of them. */
export function allowedTabs(user: SafeUser | null | undefined, location: string): string[] | null {
  const base = "/" + location.split("/")[1];
  const screens = SCREEN_CODES.filter((s) => s.url === base || s.url?.startsWith(`${base}/`)), mine = screens.filter((s) => may(user, s.code));
  return mine.length === screens.length ? null : mine.flatMap((s) => (s.url === base ? FIRST_TABS[base] ?? [] : [s.url!.slice(base.length + 1)]));
}
