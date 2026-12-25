type WithStores = { isAdmin?: number | null; storeAccess?: string | null } | null | undefined;

/** The stores a user may use, or null for every store. */
export function parseStoreAccess(user: WithStores): number[] | null {
  if (!user) return [];
  if (user.isAdmin || user.storeAccess == null) return null;
  try { const v = JSON.parse(user.storeAccess); return Array.isArray(v) ? v.map(Number) : []; } catch { return []; }
}
export const storeAllowed = (user: WithStores, storeId: number) => { const mine = parseStoreAccess(user); return mine === null || mine.includes(storeId); };
