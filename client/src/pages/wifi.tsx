import { ReverseDialog } from "@/components/reverse-dialog";
import { Req } from "@/components/required";
import { usePageTab } from "@/lib/page-tab";
import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Wifi, Plus, Ban, Printer, RefreshCw, Ticket, PowerOff, MessageCircle } from "lucide-react";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatKES } from "@/lib/format";

/** KES with cents only when there are any (vouchers can be bought for e.g. KES 25.50). */
const kes = (x: number) => Number.isInteger(Math.round((x || 0) * 100) / 100) ? formatKES(x) : new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x);
/** Time left in the largest sensible unit. */
const leftText = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m >= 2880) return `${Math.floor(m / 1440)} days left`;
  if (m >= 120) return `${Math.floor(m / 60)} h left`;
  return `${m} min left`;
};
import { buildWhatsAppLink, fetchLatestDocumentPdfUrl } from "@/lib/whatsapp";
import { useCurrentUser } from "@/hooks/use-auth";
import { qrSvg } from "@/components/qr-code";
import { PaymentSmsPaste } from "@/components/payment-sms-paste";
import { WifiReports } from "@/components/wifi-reports";
import { wifiTerms, type WifiPackage } from "@shared/wifi-packages";

type Options = { pricePerMb: number; voucherDays: number; portalUrl: string; networkName: string; packages: WifiPackage[] };

const errText = (e: any) => { const m = String(e?.message ?? e).replace(/^\d+:\s*/, ""); try { return JSON.parse(m).error ?? m; } catch { return m; } };
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const hoursText = (h: number) => (h % 24 === 0 && h >= 24 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${+Number(h).toFixed(2)} h`);
const KIND: Record<string, string> = { guest: "Hotel guest", patron: "Patron", staff: "Staff", voucher: "Voucher" };

type Session = { id: number; kind: string; label: string; mac: string; ip: string | null; startedAt: number; expiresAt: number; online: boolean; mbIn: number; mbOut: number; endedAt: number | null; endedBy: string | null; dataLeftMb: number | null };
type Voucher = { id: number; code: string; data_mb: number | null; used_mb: number; price_per_mb: number | null; package_name: string | null; speed_mbps: number | null; hours: number; devices: number; customer_name: string | null; phone: string; amount: number; payment_method: string; payment_reference: string | null; sms_status: string | null; status: string; sold_by: string; created_at: number; first_used_at: number | null; expires_at: number | null; cancel_reason: string | null };
type WifiTable = { id: number; name: string; outlet: string | null; wifiCode: string };

export default function WifiPage() {
  const [pageTab, setPageTab] = usePageTab("/wifi", "sessions");
  const sessions = useQuery<Session[]>({ queryKey: ["/api/wifi/sessions"], refetchInterval: 60_000 });
  const vouchers = useQuery<Voucher[]>({ queryKey: ["/api/wifi/vouchers"] });
  const live = sessions.data ?? [];
  const now = Date.now();
  const soldToday = (vouchers.data ?? []).filter((v) => new Date(v.created_at).toDateString() === new Date().toDateString() && v.status === "active");
  return (
    <div className="p-4 md:p-6 space-y-4">
      <PageHeader title="Wi-Fi Hotspot" description="Who is on the guest Wi-Fi, voucher sales and table QR codes. Packages, the price per MB, time limits and device limits are in Settings → Wi-Fi hotspot settings." />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Devices with access" value={String(live.length)} icon={Wifi} />
        <StatCard label="Online now" value={String(live.filter((s) => s.online).length)} icon={Wifi} />
        <StatCard label="Vouchers sold today" value={String(soldToday.length)} icon={Ticket} />
        <StatCard label="Voucher sales today" value={kes(soldToday.reduce((a, v) => a + Number(v.amount || 0), 0))} icon={Ticket} />
      </div>
      <Tabs page value={pageTab} onValueChange={setPageTab}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="sessions" data-testid="tab-wifi-sessions">Connected devices</TabsTrigger>
          <TabsTrigger value="vouchers" data-testid="tab-wifi-vouchers">Vouchers</TabsTrigger>
          <TabsTrigger value="tables" data-testid="tab-wifi-tables">Table QR codes</TabsTrigger>
          <TabsTrigger value="reports" data-testid="tab-wifi-reports">Reports</TabsTrigger>
        </TabsList>
        <TabsContent value="sessions" className="pt-3"><Sessions rows={live} now={now} /></TabsContent>
        <TabsContent value="vouchers" className="pt-3"><Vouchers rows={vouchers.data ?? []} /></TabsContent>
        <TabsContent value="tables" className="pt-3"><TableCodes /></TabsContent>
        <TabsContent value="reports" className="pt-3"><WifiReports /></TabsContent>
      </Tabs>
    </div>
  );
}

function Sessions({ rows, now }: { rows: Session[]; now: number }) {
  const { toast } = useToast();
  const [ending, setEnding] = useState<Session | null>(null);
  const end = useMutation({
    mutationFn: async (id: number) => (await apiRequest("POST", `/api/wifi/sessions/${id}/end`, {})).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/wifi/sessions"] }); setEnding(null); toast({ title: "Access ended", description: "The device can't sign in again on this login." }); },
    onError: (e) => toast({ title: "Couldn't end access", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="p-0 overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Who</TableHead><TableHead>Type</TableHead><TableHead>Device</TableHead><TableHead>Since</TableHead><TableHead>Access until</TableHead><TableHead className="text-right">Data (MB)</TableHead><TableHead /></TableRow></TableHeader>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-8">No devices have Wi-Fi access right now.</TableCell></TableRow>}
          {rows.map((s) => (
            <TableRow key={s.id} data-testid={`row-wifi-session-${s.id}`}>
              <TableCell className="font-medium">{s.label}</TableCell>
              <TableCell><Badge variant="secondary">{KIND[s.kind] ?? s.kind}</Badge></TableCell>
              <TableCell className="text-xs font-mono">{s.mac}{s.online ? <Badge className="ml-2" variant="default">Online</Badge> : null}</TableCell>
              <TableCell className="text-sm">{when(s.startedAt)}</TableCell>
              <TableCell className="text-sm">{when(s.expiresAt)} <span className="text-xs text-muted-foreground whitespace-nowrap">({s.dataLeftMb != null ? `${Math.floor(s.dataLeftMb).toLocaleString("en-KE")} MB left` : leftText(s.expiresAt - now)})</span></TableCell>
              <TableCell className="text-right text-sm">{(s.mbIn + s.mbOut).toFixed(1)}</TableCell>
              <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setEnding(s)} data-testid={`button-wifi-end-${s.id}`}><PowerOff className="h-4 w-4 mr-1" />End access</Button></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Dialog open={!!ending} onOpenChange={(o) => !o && setEnding(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>End Wi-Fi access?</DialogTitle></DialogHeader>
          <p className="text-sm">{ending?.label} on device {ending?.mac} won't be able to sign in again on this login. The device drops off when its current session next checks in.</p>
          <DialogFooter><Button variant="outline" onClick={() => setEnding(null)}>Keep</Button><Button variant="destructive" disabled={end.isPending} onClick={() => ending && end.mutate(ending.id)} data-testid="button-wifi-end-confirm">End access</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Vouchers({ rows }: { rows: Voucher[] }) {
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser() as any;
  const { data: options } = useQuery<Options>({ queryKey: ["/api/wifi/options"] });
  const rate = options?.pricePerMb || 0;
  const days = options?.voucherDays || 30;
  const [open, setOpen] = useState(false);
  const packages = options?.packages ?? [];
  const blank = { pkg: packages.length ? "" : "amount", amount: "", customerName: "", phone: "", paymentMethod: "cash", paymentReference: "", sms: "", smsAmount: null as number | null };
  const [f, setF] = useState(blank);
  const [done, setDone] = useState<(Voucher & { message: string }) | null>(null);
  const [cancel, setCancel] = useState<Voucher | null>(null);
  const pkg = packages.find((p) => String(p.id) === f.pkg), byAmount = f.pkg === "amount";
  const amt = pkg ? pkg.price : Number(f.amount) || 0;
  const mb = rate > 0 ? Math.floor(amt / rate) : 0;
  const sell = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/wifi/vouchers", { packageId: pkg?.id, amount: amt, customerName: f.customerName, phone: f.phone, paymentMethod: f.paymentMethod, paymentReference: f.paymentReference, smsAmount: f.smsAmount })).json(),
    onSuccess: (v) => { queryClient.invalidateQueries({ queryKey: ["/api/wifi/vouchers"] }); setOpen(false); setDone(v); },
    onError: (e) => { queryClient.invalidateQueries({ queryKey: ["/api/wifi/options"] }); toast({ title: "Voucher not sold", description: errText(e), variant: "destructive" }); },
  });
  const usedUp = (v: Voucher) => v.data_mb != null && Number(v.used_mb) >= Number(v.data_mb);
  const status = (v: Voucher) => v.status !== "active" ? <Badge variant="destructive">Cancelled</Badge>
    : v.expires_at && v.expires_at < Date.now() ? <Badge variant="secondary">Expired</Badge>
    : usedUp(v) ? <Badge variant="secondary">Used up</Badge>
    : v.first_used_at ? <Badge>In use, until {when(v.expires_at!)}</Badge> : <Badge variant="outline">Not used yet</Badge>;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-sm text-muted-foreground">{rate > 0 ? `KES ${rate} per MB — KES 100 buys ${Math.floor(100 / rate).toLocaleString()} MB. Data must be used within ${days} days of first sign-in.` : packages.length ? "" : "Add a package or set the price per MB in Settings first."}</p>
        <Button onClick={() => { setF(blank); setOpen(true); }} disabled={!(rate > 0) && !packages.length} data-testid="button-wifi-sell"><Plus className="h-4 w-4 mr-1" />Sell voucher</Button>
      </div>
      <Card className="p-0 overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Customer</TableHead><TableHead>Package</TableHead><TableHead className="text-right">Paid</TableHead><TableHead>Sold</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-8">No vouchers sold yet.</TableCell></TableRow>}
            {rows.map((v) => (
              <TableRow key={v.id} data-testid={`row-wifi-voucher-${v.id}`}>
                <TableCell className="font-mono font-semibold">{v.code}</TableCell>
                <TableCell className="text-sm">{v.customer_name ? <>{v.customer_name}<div className="text-xs text-muted-foreground">{v.phone}</div></> : v.phone}</TableCell>
                <TableCell className="text-sm"><div className="min-w-0">{v.package_name ? <>{v.package_name}<div className="text-xs text-muted-foreground">{wifiTerms({ hours: v.hours, dataMb: v.data_mb, speedMbps: v.speed_mbps, devices: v.devices })}</div></> : `${Number(v.data_mb).toLocaleString()} MB`}<div className="text-xs text-muted-foreground">{Number(v.used_mb).toFixed(1)} MB used</div></div></TableCell>
                <TableCell className="text-right text-sm">{kes(Number(v.amount))}<div className="text-xs text-muted-foreground">{v.payment_method === "mpesa" ? "M-Pesa" : v.payment_method}{v.payment_reference ? ` ${v.payment_reference}` : ""}</div></TableCell>
                <TableCell className="text-sm">{when(v.created_at)}<div className="text-xs text-muted-foreground">{v.sold_by}</div></TableCell>
                <TableCell>{status(v)}</TableCell>
                <TableCell className="text-right">{v.status === "active" && !usedUp(v) && !(v.expires_at && v.expires_at < Date.now()) && <Button size="sm" variant="ghost" onClick={() => setCancel(v)} data-testid={`button-wifi-cancel-${v.id}`}><Ban className="h-4 w-4 mr-1" />Cancel</Button>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Sell Wi-Fi voucher</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {packages.length > 0 && <div className="space-y-1.5"><Label htmlFor="wifi-package">Package<Req /></Label>
              <Select value={f.pkg} onValueChange={(v) => setF({ ...f, pkg: v })}>
                <SelectTrigger id="wifi-package" data-testid="select-wifi-package"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{packages.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}, {kes(p.price)}</SelectItem>)}{rate > 0 && <SelectItem value="amount">By amount</SelectItem>}</SelectContent>
              </Select>
              {pkg && <p className="text-xs text-muted-foreground" data-testid="text-wifi-terms">{wifiTerms(pkg)}. The time starts at first sign-in.</p>}
            </div>}
            {pkg && <div className="space-y-1.5"><Label htmlFor="wifi-price">Price (KES)</Label><Input id="wifi-price" value={pkg.price.toLocaleString("en-KE")} readOnly className="bg-muted" data-testid="input-wifi-price" /></div>}
            {byAmount && <div className="space-y-1.5"><Label htmlFor="wifi-amount">Amount paid (KES)<Req /></Label>
              <Input id="wifi-amount" type="number" min="1" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="input-wifi-amount" />
              <p className="text-xs text-muted-foreground" data-testid="text-wifi-mb">{amt > 0 ? `Gives ${mb.toLocaleString()} MB at KES ${rate} per MB, to use within ${days} days of first sign-in.` : `KES ${rate} per MB.`}</p>
            </div>}
            <div className="space-y-1.5"><Label htmlFor="wifi-phone">Phone number<Req /></Label><Input id="wifi-phone" inputMode="tel" placeholder="07…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} data-testid="input-wifi-phone" /></div>
            <>
              <div className="space-y-1.5"><Label>Paid by<Req /></Label>
                <Select value={f.paymentMethod} onValueChange={(v) => setF({ ...f, paymentMethod: v })}>
                  <SelectTrigger data-testid="select-wifi-method"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="cash">Cash</SelectItem><SelectItem value="mpesa">M-Pesa</SelectItem><SelectItem value="card">Card</SelectItem></SelectContent>
                </Select>
              </div>
              {f.paymentMethod === "mpesa" && <PaymentSmsPaste value={f.sms} testId="wifi-sms" onChange={(v) => setF((x) => ({ ...x, sms: v }))} onRead={(d) => setF((x) => ({ ...x, paymentReference: d.code ?? x.paymentReference, smsAmount: d.amount ?? null, amount: x.amount || (d.amount != null ? String(d.amount) : ""), phone: x.phone || (d.payerPhone ? d.payerPhone.replace(/^254/, "0") : ""), customerName: x.customerName || (d.payerName ? d.payerName.replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase()) : "") }))} />}
              {f.paymentMethod !== "cash" && <div className="space-y-1.5"><Label htmlFor="wifi-ref">Payment reference</Label><Input id="wifi-ref" value={f.paymentReference} onChange={(e) => setF({ ...f, paymentReference: e.target.value.toUpperCase() })} data-testid="input-wifi-ref" /></div>}
            </>
            <p className="text-xs text-muted-foreground">The code is sent to the phone by SMS and a receipt is issued.</p>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Close</Button><Button disabled={!(pkg || (byAmount && mb >= 1)) || !f.phone.trim() || sell.isPending} onClick={() => sell.mutate()} data-testid="button-wifi-sell-confirm">{sell.isPending ? "Saving…" : pkg ? `Sell for ${kes(pkg.price)}` : byAmount && mb >= 1 ? `Sell ${mb.toLocaleString()} MB` : "Sell"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!done} onOpenChange={(o) => !o && setDone(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Voucher ready</DialogTitle></DialogHeader>
          <div className="text-center space-y-2">
            <div className="text-3xl font-mono font-bold tracking-widest" data-testid="text-wifi-code">{done?.code}</div>
            <p className="text-sm text-muted-foreground">{done?.sms_status === "sent" ? `Sent by SMS to ${done?.phone}.` : `SMS ${done?.sms_status ?? "not sent"}. Give the customer the code.`}</p>
          </div>
          <DialogFooter className="gap-2">
            {done && <Button variant="outline" onClick={async () => {
              let message = done.message;
              const pdfUrl = await fetchLatestDocumentPdfUrl("wifi", done.id);
              if (pdfUrl) message += `\n\nView/download your receipt: ${pdfUrl}`;
              const link = buildWhatsAppLink(done.phone, message, currentUser?.environment);
              if (link) window.open(link, "_blank");
            }} data-testid="button-wifi-whatsapp"><MessageCircle className="h-4 w-4 mr-1" />WhatsApp</Button>}
            {done && <Button variant="outline" onClick={() => printVoucher(done)}><Printer className="h-4 w-4 mr-1" />Print</Button>}
            <Button onClick={() => setDone(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {cancel && <ReverseDialog title={`Cancel voucher ${cancel.code}?`} description="The code stops working at once. The receipt and its Finance entry are reversed. If the customer paid, return the money." endpoint={`/api/wifi/vouchers/${cancel.id}/cancel`}
        reference={cancel.payment_reference} invalidate={["/api/wifi/vouchers", "/api/wifi/sessions"]} done="Voucher cancelled" confirm="Cancel voucher" onClose={() => setCancel(null)} />}
    </div>
  );
}

const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
function printVoucher(v: Voucher) {
  const w = window.open("", "_blank", "width=380,height=520");
  if (!w) return;
  w.document.write(`<!doctype html><html><head><title>Wi-Fi voucher ${v.code}</title><style>body{font-family:Arial,sans-serif;text-align:center;padding:20px}h1{font-size:18px;margin:0}.c{font:bold 34px monospace;letter-spacing:6px;margin:14px 0}p{font-size:13px;margin:4px 0;color:#333}</style></head><body>
    <h1>The Chekata — Wi-Fi</h1><div class="c">${v.code}</div>${v.package_name ? `<p><b>${esc(v.package_name)}</b></p><p>${wifiTerms({ hours: v.hours, dataMb: v.data_mb, speedMbps: v.speed_mbps, devices: v.devices })}</p><p>The time starts at first sign-in.</p>` : `<p>${Number(v.data_mb).toLocaleString()} MB · use within ${hoursText(Number(v.hours))} of first sign-in</p>`}
    <p>Connect to the Wi-Fi, choose <b>Voucher</b>, then enter this code and phone number ${v.phone}.</p>
    <script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`);
  w.document.close();
}

function TableCodes() {
  const { toast } = useToast();
  const { data } = useQuery<WifiTable[]>({ queryKey: ["/api/wifi/tables"] });
  const { data: options } = useQuery<Options>({ queryKey: ["/api/wifi/options"] });
  const portal = (options?.portalUrl ?? "").trim();
  const net = (options?.networkName ?? "").trim();
  const url = (code: string) => `${portal}${portal.includes("?") ? "&" : "?"}t=${code}`;
  const renew = useMutation({
    mutationFn: async (id: number) => (await apiRequest("POST", `/api/wifi/tables/${id}/new-code`, {})).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/wifi/tables"] }); toast({ title: "New code made", description: "Print the new card for this table; the old card no longer works." }); },
    onError: (e) => toast({ title: "Couldn't change the code", description: errText(e), variant: "destructive" }),
  });
  const rows = useMemo(() => data ?? [], [data]);
  const print = (list: WifiTable[]) => {
    const w = window.open("", "_blank", "width=800,height=900");
    if (!w) return;
    const cards = list.map((t) => `<div class="card"><h1>The Chekata — Free Wi-Fi</h1><h2>${t.name}</h2>
      <p>1. Join the Wi-Fi${net ? ` <b>${net}</b>` : ""}.</p><p>2. Scan this code, or choose <b>Patron</b> and enter table code <b>${t.wifiCode}</b>.</p>
      <div class="qr">${qrSvg(url(t.wifiCode), 8, 2)}</div><p class="code">${t.wifiCode}</p></div>`).join("");
    w.document.write(`<!doctype html><html><head><title>Table Wi-Fi cards</title><style>body{font-family:Arial,sans-serif;margin:0;padding:12px}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.card{border:1px solid #bbb;border-radius:12px;padding:14px;text-align:center;page-break-inside:avoid}
      h1{font-size:15px;margin:0}h2{font-size:22px;margin:6px 0}p{font-size:12px;margin:3px 0;color:#333}.qr{width:180px;height:180px;margin:8px auto}.qr svg{width:100%;height:100%}.code{font:bold 18px monospace;letter-spacing:3px}
      </style></head><body><div class="grid">${cards}</div><script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`);
    w.document.close();
  };
  return (
    <div className="space-y-3">
      {!portal && <Card className="p-3 text-sm border-amber-500/50">Set the <b>Login page address</b> in Settings → Wi-Fi hotspot settings before printing table cards.</Card>}
      <div className="flex justify-end"><Button disabled={!portal || !rows.length} onClick={() => print(rows)} data-testid="button-wifi-print-all"><Printer className="h-4 w-4 mr-1" />Print all table cards</Button></div>
      <Card className="p-0 overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Table</TableHead><TableHead>Outlet</TableHead><TableHead>Wi-Fi code</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {!rows.length && <TableRow><TableCell colSpan={4} className="text-center text-sm text-muted-foreground py-8">No tables yet. Add tables in Bar &amp; Restaurant.</TableCell></TableRow>}
            {rows.map((t) => (
              <TableRow key={t.id} data-testid={`row-wifi-table-${t.id}`}>
                <TableCell className="font-medium">{t.name}</TableCell>
                <TableCell className="text-sm">{t.outlet ?? "—"}</TableCell>
                <TableCell className="font-mono font-semibold">{t.wifiCode}</TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  <Button size="sm" variant="outline" disabled={!portal} onClick={() => print([t])}><Printer className="h-4 w-4 mr-1" />Print card</Button>
                  <Button size="sm" variant="ghost" className="ml-1" onClick={() => renew.mutate(t.id)} data-testid={`button-wifi-renew-${t.id}`}><RefreshCw className="h-4 w-4 mr-1" />New code</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
