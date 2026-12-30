import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type Dates = { from: string; to: string };
const day = (ms: number) => new Date(ms + 3 * 3600_000).toISOString().slice(0, 10);
export const thisMonth = (): Dates => { const t = day(Date.now()); return { from: `${t.slice(0, 8)}01`, to: t }; };
export const periodQuery = (d: Dates, extra: Record<string, string> = {}) => new URLSearchParams(Object.entries({ ...d, ...extra }).filter(([, v]) => v)).toString();

/** Downloads a file made by the server. */
export const DownloadExcel = ({ href }: { href: string }) => <Button asChild data-testid="button-download-excel"><a href={href}><Download className="h-4 w-4 mr-1.5" />Download Excel</a></Button>;

/** From and To, with a button that downloads the same period to Excel. */
export function ReportPeriod({ dates, onChange, href, children }: { dates: Dates; onChange: (d: Dates) => void; href: string; children?: React.ReactNode }) {
  const wrong = !!dates.from && !!dates.to && dates.from > dates.to;
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1"><Label htmlFor="rp-from">From</Label><Input id="rp-from" type="date" className="w-40" value={dates.from} onChange={(e) => onChange({ ...dates, from: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor="rp-to">To</Label><Input id="rp-to" type="date" className="w-40" value={dates.to} onChange={(e) => onChange({ ...dates, to: e.target.value })} /></div>
      {children}
      {wrong ? <Button disabled><Download className="h-4 w-4 mr-1.5" />Download Excel</Button>
        : <DownloadExcel href={href} />}
      {wrong && <p className="text-sm text-destructive w-full">The first date must be before the last date.</p>}
    </div>
  );
}
