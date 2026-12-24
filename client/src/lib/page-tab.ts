import { useContext } from "react";
import { useLocation } from "wouter";
import { LimitedTabs } from "@/lib/limited-page";

/** The open tab, kept in the address (/purchasing/orders), so the menu can open it directly and highlight it. */
export function usePageTab(base: string, first: string): [string, (tab: string) => void] {
  const [location, navigate] = useLocation();
  const allowed = useContext(LimitedTabs);
  const asked = (location.startsWith(`${base}/`) ? location.slice(base.length + 1).split("/")[0] : "") || first;
  const tab = allowed && !allowed.includes(asked) ? allowed[0] ?? asked : asked;
  return [tab, (t) => navigate(t === first ? base : `${base}/${t}`, { replace: true })];
}
