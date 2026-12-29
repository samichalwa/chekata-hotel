import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";

const API_BASE = "__PORT_5000__".startsWith("__") ? "" : "__PORT_5000__";

// Some hosting/preview environments (sandboxed iframe previews) strip
// Set-Cookie headers, so the normal cookie session never reaches the
// browser. We keep an in-memory fallback token (the raw session id) that
// the server also accepts via the `x-session-token` header. It lives only
// for this page load — no localStorage, since that's blocked there too.
let sessionToken: string | null = null;
export function setSessionToken(token: string | null) {
  sessionToken = token;
}
/** Live or Test: what this page was opened in. Sent with every request, so a page left open never saves into the other one. */
let pageEnvironment: "live" | "test" | null = null;
export function setPageEnvironment(env: "live" | "test" | null) { pageEnvironment = env; }
export const getPageEnvironment = () => pageEnvironment;
export const SWITCHED_EVENT = "chekata:switched";
function authHeaders(): Record<string, string> {
  return { ...(sessionToken ? { "x-session-token": sessionToken } : {}), ...(pageEnvironment ? { "x-environment": pageEnvironment } : {}) };
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    // Another tab has switched. The whole window is told, including screens opened side by side.
    if (res.headers.get("X-Environment-Now")) (window.top ?? window).dispatchEvent(new Event(SWITCHED_EVENT));
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const res = await fetch(`${API_BASE}${url}`, {
    method,
    credentials: "include",
    headers: data
      ? { "Content-Type": "application/json", ...authHeaders() }
      : { ...authHeaders() },
    body: data ? JSON.stringify(data) : undefined,
  });

  await throwIfResNotOk(res);
  // Part of the save (a price, or a supplier's bank details) is waiting for approval. Said after the page's own "saved" message.
  if (res.headers.get("X-Held-Change")) setTimeout(() => {
    void queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/changes") });
    toast(url.includes("/suppliers") ? { title: "Bank details sent for approval", description: "The current details stay until they are approved." } : { title: "Price sent for approval", description: "The current price stays until it is approved." });
  }, 300);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(`${API_BASE}${queryKey.join("/")}`, {
      credentials: "include",
      headers: authHeaders(),
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    const body = await res.json();
    if (queryKey[0] === "/api/auth/me" && !pageEnvironment) setPageEnvironment(body?.environment ?? null);
    return body;
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});

// Authenticated fetch for non-JSON responses (e.g. PDF downloads).
export async function authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${API_BASE}${url}`, { ...init, credentials: "include", headers: { ...(init.headers as Record<string, string> | undefined), ...authHeaders() } });
  await throwIfResNotOk(res);
  return res;
}
