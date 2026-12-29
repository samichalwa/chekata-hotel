// The empty, loading and error lines of a page, the same everywhere.
import { Card } from "@/components/ui/card";
import { errText } from "@/lib/api-error";
export const Empty = ({ children }: { children: React.ReactNode }) => <Card className="p-8 text-center text-sm text-muted-foreground">{children}</Card>;
export const Loading = () => <p className="text-sm text-muted-foreground">Loading…</p>;
export const Bad = ({ e }: { e: unknown }) => <p className="text-sm text-destructive">{errText(e)}</p>;
export const stamp = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
export const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
