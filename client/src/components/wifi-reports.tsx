import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ReportPeriod, periodQuery, thisMonth } from "@/components/report-period";
import { apiRequest } from "@/lib/queryClient";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";

type Report = {
  users: { who: string; kind: string; phone: string; devices: number; signIns: number; mb: number; last: number }[];
  totals: { users: number; signIns: number; mb: number; vouchers: number; sales: number };
};
const mb = (x: number) => x.toLocaleString("en-KE", { maximumFractionDigits: 1 });
const SHOWN = 100;

export function WifiReports() {
  const [dates, setDates] = useState(thisMonth);
  const [kind, setKind] = useState("all");
  const q = periodQuery(dates, { kind: kind === "all" ? "" : kind });
  const wrong = !!dates.from && !!dates.to && dates.from > dates.to;
  const { data, error, isLoading } = useQuery<Report>({ queryKey: ["/api/wifi/report", q], queryFn: async () => (await apiRequest("GET", `/api/wifi/report?${q}`)).json(), enabled: !wrong });
  const t = data?.totals;
  return (
    <div className="space-y-3">
      <ReportPeriod dates={dates} onChange={setDates} href={`/api/wifi/report/export?${q}`}>
        <div className="space-y-1"><Label htmlFor="wr-kind">Users</Label>
          <Select value={kind} onValueChange={setKind}><SelectTrigger id="wr-kind" className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="guest">Hotel guests</SelectItem><SelectItem value="patron">Patrons</SelectItem><SelectItem value="staff">Staff</SelectItem><SelectItem value="voucher">Voucher users</SelectItem></SelectContent></Select></div>
      </ReportPeriod>
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      {t && <p className="text-sm" data-testid="text-wifi-report-totals"><b>{t.users}</b> user{t.users === 1 ? "" : "s"}, <b>{t.signIns}</b> sign-in{t.signIns === 1 ? "" : "s"}, <b>{mb(t.mb)}</b> MB used{(kind === "all" || kind === "voucher") && <>, <b>{t.vouchers}</b> voucher{t.vouchers === 1 ? "" : "s"} sold for <b>{formatKES(t.sales)}</b></>}</p>}
      <Card className="p-0 overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Who</TableHead><TableHead>Type</TableHead><TableHead>Phone</TableHead><TableHead className="text-right">Devices</TableHead><TableHead className="text-right">Sign-ins</TableHead><TableHead className="text-right">Data (MB)</TableHead><TableHead>Last seen</TableHead></TableRow></TableHeader>
          <TableBody>
            {!data?.users.length && <TableRow><TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-8">{isLoading ? "Loading…" : "Nobody used the internet in this period."}</TableCell></TableRow>}
            {data?.users.slice(0, SHOWN).map((u, i) => (
              <TableRow key={i}><TableCell className="font-medium py-2">{u.who}</TableCell><TableCell className="py-2 whitespace-nowrap">{u.kind}</TableCell><TableCell className="py-2">{u.phone || "—"}</TableCell><TableCell className="text-right py-2">{u.devices}</TableCell><TableCell className="text-right py-2">{u.signIns}</TableCell><TableCell className="text-right py-2">{mb(u.mb)}</TableCell>
                <TableCell className="py-2 whitespace-nowrap">{new Date(u.last).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</TableCell></TableRow>))}
          </TableBody>
        </Table>
      </Card>
      <p className="text-xs text-muted-foreground">{data && data.users.length > SHOWN ? `Showing the ${SHOWN} who used the most data. ` : ""}The Excel file also lists every sign-in and every voucher sold.</p>
    </div>
  );
}
