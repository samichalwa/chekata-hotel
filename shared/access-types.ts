export type Named = { code: string; name: string; description: string };
export type AccessRegister = { areas: Named[]; prefixes: Named[]; codes: (Named & { definition: string; area: string; screen: string | null })[] };
export type AccessRole = { code: string; name: string; description: string; active: boolean; codes: string[]; holders: number };
export type OwnPermission = { code: string; effect: "allow" | "block"; reason: string | null };
export type AccessPerson = { id: number; fullName: string; username: string; isAdmin: boolean; active: boolean; roles: string[]; own: OwnPermission[]; areas: string[]; stamp: string };
export type AccessLog = { changes: { id: number; at: number; by: string; target: string; code: string; change: string }[]; denials: { id: number; at: number; person: string; access: string; permission: string; missing: string }[] };
