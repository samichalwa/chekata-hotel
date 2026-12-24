/** The server's own message from a failed request ("409: {"error":"…"}" → "…"). */
export const errText = (e: any): string => {
  const m = String(e?.message ?? e).replace(/^\d+:\s*/, "");
  try { return JSON.parse(m).error ?? m; } catch { return m; }
};
