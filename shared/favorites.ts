// Menu pages a user has starred, kept on the user.
export const MAX_FAVORITES = 15;
export const favoriteUrls = (raw?: string | null): string[] => { try { const v = JSON.parse(raw ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
