import { useLocation } from "wouter";

/** The open tab, kept in the address (/purchasing/orders), so the menu can open it directly and highlight it. */
export function usePageTab(base: string, first: string): [string, (tab: string) => void] {
  const [location, navigate] = useLocation();
  const tab = location.startsWith(`${base}/`) ? location.slice(base.length + 1).split("/")[0] : "";
  return [tab || first, (t) => navigate(t === first ? base : `${base}/${t}`, { replace: true })];
}
