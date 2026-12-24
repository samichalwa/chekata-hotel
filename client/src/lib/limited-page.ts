import { createContext } from "react";

/** The tabs a person may open on this page, or null when they hold the whole right. */
export const LimitedTabs = createContext<string[] | null>(null);
/** True inside a tab the person was given, so its own figures may show. */
export const InAllowedTab = createContext(false);
