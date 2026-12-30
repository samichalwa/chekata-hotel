import { useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import type { Settings } from "@shared/schema";
import type { SettingsSection } from "@shared/settings-sections";

export const sectionUrl = (s: SettingsSection) => `/api/settings/${s}`;
/** One Settings screen's own values. Only the fields listed for it in shared/settings-sections.ts arrive. */
export const useSection = (s: SettingsSection) => useQuery<Settings & { keySaved?: boolean }>({ queryKey: [sectionUrl(s)] });
/** After a save: some values also show on other Settings screens. */
export const refreshSettings = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/settings(\/|$)/.test(String(q.queryKey[0])) });
