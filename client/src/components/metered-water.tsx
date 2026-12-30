import { WaitingChanges } from "@/components/waiting-changes";
// Metered water customers: monthly meter readings → monthly bills (m³), payments, statements.
import { groupText, penaltyDays, penaltyGroups, spanText } from "@shared/water-penalty";
import { Req } from "@/components/required";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Unplug, Plus, Pencil, Trash2, FileText, MessageCircle, Send, Ban, FileSpreadsheet, Gauge, Users, Wallet, AlertTriangle, Save, Receipt, Camera, ScanLine, ImageIcon, PiggyBank, CheckCircle2, BellRing, XCircle, Smartphone } from "lucide-react";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CloseWaterAccountDialog } from "@/components/money-route";
import { RecordPaymentButton } from "@/components/record-payment-button";
import { PaymentSmsPaste, bankFromSmsAccount } from "@/components/payment-sms-paste";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, may } from "@/hooks/use-auth";
import { formatKES, todayISO, titleCase } from "@/lib/format";
import { buildWhatsAppLink, buildDocumentPdfUrl } from "@/lib/whatsapp";
import { calcWaterCharge, calcWaterChargeStep, consumptionOf, validateTariff, monthLabel, type WaterBand } from "@shared/water-billing";
import { firstName } from "@shared/names";

type Tariff = { id: number; name: string; bands: WaterBand[]; serviceCharge: number; minimumCharge: number; active: number; notes: string | null; customers?: number };
type Customer = { noticeDate?: string | null; id: number; accountNo: string; name: string; phone: string | null; email: string | null; location: string | null; meterNumber: string | null; tariffId: number; tariffName: string | null; openingReading: number; connectionDate: string | null; status: "active" | "disconnected"; depositAmount: number; depositPosted?: number; disconnectNotice?: { date: string; topUp: number } | null; depositToReinstate?: number; depositReference: string | null; depositDate: string | null; notes: string | null; lastReading: number | null; lastMonth: string | null; balance: number };
type ReadingRow = { customerId: number; accountNo: string; name: string; location: string | null; meterNumber: string | null; status: string; tariff: { name: string; bands: WaterBand[]; serviceCharge: number; minimumCharge: number }; previousReading: number; laterMonth: string | null; lastReadingDate?: string | null;
  monthBilled: { used: number; charged: number; bills: number };
  history: { id: number; readingDate: string; currentReading: number; consumption: number; meterReplaced: boolean; billId: number | null; billNumber: string | null; billStatus: string | null; billAmount: number | null }[];
  reading: null | { id: number; currentReading: number; meterReplaced: boolean; oldMeterFinal: number | null; newMeterStart: number | null; consumption: number; readingDate: string; billId: number | null; billNumber: string | null; billStatus: string | null; photoUrl?: string | null; photoMeterNumber?: string | null; photoReading?: number | null; photoMeterVerified?: number | null; photoConfidence?: string | null } };
type Bill = { id: number; billNumber: string; customerId: number; customerName: string; accountNo: string; phone: string | null; email: string | null; meterNumber: string | null; periodMonth: string; previousReading: number; currentReading: number; consumption: number; tariffName: string; currentCharges: number; balanceBroughtForward: number; totalDue: number; amountPaid: number; billDate: string; dueDate: string; status: string; cancelReason: string | null; smsStatus: string | null; emailStatus: string | null; documentId: number | null; documentToken: string | null; customerBalance: number; kind?: "water" | "penalty"; charge?: any };
const daysOn = (b: Bill) => penaltyDays(b.charge, { billDate: b.billDate, amount: b.currentCharges });
const penaltyText = (b: Bill) => { const d = daysOn(b); return `On ${b.charge?.forBillNumber ?? "an earlier bill"} · ${d.length > 1 ? spanText(d, shortDate) : `${d[0].percent}% of ${formatKES(d[0].base)}`}`; };

const errMsg = (e: any) => { const m = String(e?.message ?? e); const body = m.replace(/^\d+:\s*/, ""); try { return JSON.parse(body).error ?? body; } catch { return body; } };
const thisMonth = () => todayISO().slice(0, 7);
const ord = (d: number) => `${d}${d % 100 >= 11 && d % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][d % 10] ?? "th"}`;
const m3 = (v: number) => `${Math.round(v * 1000) / 1000} m³`;
/** Default "date read" for a month: today in the current month, otherwise the month's last day. */
export const defaultReadDate = (month: string) => {
  const t = todayISO(); if (!/^\d{4}-\d{2}$/.test(month) || month >= t.slice(0, 7)) return t;
  const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const prettyDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  unpaid: { label: "Unpaid", variant: "destructive" }, partially_paid: { label: "Part paid", variant: "default" }, paid: { label: "Paid", variant: "secondary" }, cancelled: { label: "Cancelled", variant: "outline" },
};
const invalidateAll = () => { for (const k of ["/api/water-billing/customers", "/api/water-billing/readings", "/api/water-billing/bills", "/api/water-billing/summary", "/api/water-billing/tariffs", "/api/documents", "/api/director/summary"]) queryClient.invalidateQueries({ queryKey: [k] }); };

export function MeteredWater() {
  const [tab, setTab] = useState("readings");
  const { data: summary } = useQuery<any>({ queryKey: ["/api/water-billing/summary", thisMonth()], queryFn: async () => (await apiRequest("GET", `/api/water-billing/summary?month=${thisMonth()}`)).json() });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Active metered customers" value={String(summary?.activeCustomers ?? 0)} icon={Users} testId="stat-metered-customers" />
        <StatCard label={`Read · ${monthLabel(thisMonth())}`} value={`${summary?.readings ?? 0} / ${summary?.activeCustomers ?? 0}`} hint={`${summary?.billed ?? 0} bill${summary?.billed === 1 ? "" : "s"} · ${m3(summary?.consumption ?? 0)}`} icon={Gauge} accent="muted" testId="stat-metered-read" />
        <StatCard label="Outstanding on accounts" value={formatKES(summary?.outstanding ?? 0)} icon={Wallet} accent="warning" testId="stat-metered-outstanding" />
        <StatCard label="Overdue" value={formatKES(summary?.overdue ?? 0)} hint={`${summary?.overdueCustomers ?? 0} customer(s)`} icon={AlertTriangle} accent={summary?.overdue > 0 ? "warning" : "muted"} testId="stat-metered-overdue" />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto -mx-1 px-1">
          <TabsList>
            <TabsTrigger value="readings" data-testid="tab-metered-readings">Readings</TabsTrigger>
            <TabsTrigger value="bills" data-testid="tab-metered-bills">Bills</TabsTrigger>
            <TabsTrigger value="penalties" data-testid="tab-metered-penalties">Penalties</TabsTrigger>
            <TabsTrigger value="customers" data-testid="tab-metered-customers">Customers</TabsTrigger>
            <TabsTrigger value="tariffs" data-testid="tab-metered-tariffs">Tariffs</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="readings" className="mt-4"><ReadingsTab onBilled={() => setTab("bills")} /></TabsContent>
        <TabsContent value="bills" className="mt-4"><BillsTab /></TabsContent>
        <TabsContent value="penalties" className="mt-4"><PenaltiesTab /></TabsContent>
        <TabsContent value="customers" className="mt-4"><CustomersTab /></TabsContent>
        <TabsContent value="tariffs" className="mt-4"><TariffsTab /></TabsContent>
      </Tabs>
    </div>
  );
}

/* ---------------- Readings ---------------- */
type PhotoScan = { token: string; url: string; reading: number | null; meterNumber: string | null; verified: boolean | null; confidence: string };
type Draft = { current: string; replaced: boolean; oldFinal: string; newStart: string; photo?: PhotoScan | null };
type ScanResult = { status: "matched" | "unverified" | "mismatch" | "unregistered" | "serial_unreadable" | "disconnected" | "photo_only"; message: string; photoUrl: string; token: string | null;
  detected: { meterNumber: string | null; reading: number | null; readingText: string | null; confidence: "high" | "medium" | "low"; notes: string | null };
  customer: { id: number; name: string; accountNo: string; meterNumber: string | null } | null };

/** Shrinks a phone photo to max 1600px JPEG so uploads stay small on mobile data. */
export async function photoToJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That file isn't a photo the browser can open.")); i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}

function ReadingsTab({ onBilled }: { onBilled: () => void }) {
  const { toast } = useToast();
  const [month, setMonth] = useState(thisMonth());
  const [readingDate, setReadingDate] = useState(todayISO());
  useEffect(() => { setReadingDate(defaultReadDate(month)); }, [month]);
  const [billDate, setBillDate] = useState(todayISO());
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [confirm, setConfirm] = useState(false);
  const { data: rows = [], isLoading } = useQuery<ReadingRow[]>({ queryKey: ["/api/water-billing/readings", month], queryFn: async () => (await apiRequest("GET", `/api/water-billing/readings?month=${month}`)).json(), enabled: /^\d{4}-\d{2}$/.test(month) });
  const { data: settings } = useQuery<any>({ queryKey: ["/api/water-billing/settings"] });
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [scanFor, setScanFor] = useState<number | null>(null); // customer row the camera was opened from (null = Scan a meter)
  const [scan, setScan] = useState<{ busy: boolean; preview?: string; result?: ScanResult; error?: string; forId: number | null } | null>(null);
  const openCamera = (customerId: number | null) => { setScanFor(customerId); if (fileRef.current) { fileRef.current.value = ""; fileRef.current.click(); } };
  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    const forId = scanFor;
    setScan({ busy: true, forId });
    try {
      const jpeg = await photoToJpeg(file);
      setScan({ busy: true, preview: jpeg, forId });
      const result: ScanResult = await (await apiRequest("POST", "/api/water-billing/scan", { imageBase64: jpeg, mimeType: "image/jpeg", customerId: forId })).json();
      if (result.status === "photo_only" && result.token && forId !== null) {
        set(forId, { photo: { token: result.token, url: result.photoUrl, reading: null, meterNumber: null, verified: null, confidence: "" } });
        setScan(null);
        toast({ title: "Photo attached", description: `${result.message} Then press Save readings.` });
        return;
      }
      setScan({ busy: false, preview: jpeg, result, forId });
    } catch (e) { setScan((s) => ({ busy: false, preview: s?.preview, error: errMsg(e), forId })); }
  };
  const applyScan = () => {
    const r = scan?.result; if (!r?.token || !r.customer) return;
    const row = rows.find((x) => x.customerId === r.customer!.id);
    if (!row) { toast({ title: "Customer isn't on this month's sheet", description: `${r.customer.name} is not active for ${monthLabel(month)}.`, variant: "destructive" }); return; }
    if (billed(row) || row.laterMonth) { toast({ title: `${row.name}'s reading can't be changed here`, description: `A reading for ${monthLabel(row.laterMonth ?? month)} already exists.`, variant: "destructive" }); return; }
    const photo: PhotoScan = { token: r.token, url: r.photoUrl, reading: r.detected.reading, meterNumber: r.detected.meterNumber, verified: r.status === "matched", confidence: r.detected.confidence };
    set(row.customerId, { photo, ...(r.detected.reading !== null ? { current: String(r.detected.reading) } : {}) });
    setScan(null);
    setTimeout(() => document.getElementById(`cur-${row.customerId}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
    toast({ title: `Reading filled in for ${row.name}`, description: "Check it against the photo, then press Save readings." });
  };
  useEffect(() => {
    const d: Record<number, Draft> = {};
    for (const r of rows) d[r.customerId] = r.reading ? { current: String(r.reading.currentReading), replaced: r.reading.meterReplaced, oldFinal: r.reading.oldMeterFinal === null ? "" : String(r.reading.oldMeterFinal), newStart: r.reading.newMeterStart === null ? "" : String(r.reading.newMeterStart) } : { current: "", replaced: false, oldFinal: "", newStart: "0" };
    setDrafts(d); setErrors({});
  }, [rows]);

  const billed = (r: ReadingRow) => !!r.reading?.billId && r.reading.billStatus !== "cancelled";
  // Saved readings bill automatically after the review window (Meter Readings → settings); a reading whose bill
  // was cancelled waits for a manual Raise.
  const { data: meterCfg } = useQuery<{ delayHours: number; autoFrom: number | null }>({ queryKey: ["/api/meter-reader/settings"] });
  const autoAt = (r: ReadingRow) => { const t = (r.reading as any)?.savedAt as number | undefined; return meterCfg?.autoFrom && t && !r.reading?.billId && t >= meterCfg.autoFrom ? t + meterCfg.delayHours * 3600_000 : null; };
  const preview = (r: ReadingRow) => {
    const d = drafts[r.customerId]; if (!d || d.current === "") return null;
    const cur = Number(d.current);
    const rep = d.replaced ? { oldFinal: Number(d.oldFinal || 0), newStart: Number(d.newStart || 0) } : null;
    let error: string | null = null;
    if (rep) { if (rep.oldFinal < r.previousReading) error = `Old meter final can't be below ${r.previousReading}`; else if (cur < rep.newStart) error = "Below the new meter's start"; }
    else if (cur < r.previousReading) error = `Lower than last reading (${r.previousReading}). Tick "Meter replaced" if it was changed or reset.`;
    const used = consumptionOf(r.previousReading, cur, rep);
    // Each reading is billed on its own; the price steps and minimum continue from this month's earlier bills.
    return { used, charge: calcWaterChargeStep(r.monthBilled.used, r.monthBilled.charged, used, r.tariff, r.monthBilled.bills === 0), error };
  };
  const changed = rows.filter((r) => {
    if (billed(r) || r.laterMonth) return false;
    const d = drafts[r.customerId]; if (!d || d.current === "") return false;
    if (!r.reading) return true;
    return !!d.photo || Number(d.current) !== r.reading.currentReading || d.replaced !== r.reading.meterReplaced || (d.replaced && (Number(d.oldFinal) !== r.reading.oldMeterFinal || Number(d.newStart) !== r.reading.newMeterStart));
  });
  const blocking = changed.some((r) => preview(r)?.error);
  const toBill = rows.filter((r) => r.reading && !billed(r));

  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/water-billing/readings", { month, readings: changed.map((r) => { const d = drafts[r.customerId]; return { customerId: r.customerId, currentReading: Number(d.current), readingDate, meterReplaced: d.replaced, oldMeterFinal: d.replaced ? Number(d.oldFinal || 0) : null, newMeterStart: d.replaced ? Number(d.newStart || 0) : null, photoToken: d.photo?.token ?? null }; }) })).json(),
    onSuccess: (r: any) => {
      const e: Record<number, string> = {}; for (const x of r.errors ?? []) e[x.customerId] = x.error; setErrors(e);
      setDrafts((d) => { const n = { ...d }; for (const id of Object.keys(n)) if (n[+id]?.photo && !e[+id]) n[+id] = { ...n[+id], photo: null }; return n; });
      invalidateAll();
      toast({ title: `${r.saved} reading${r.saved === 1 ? "" : "s"} saved`, description: r.errors?.length ? `${r.errors.length} could not be saved — see the highlighted rows.` : undefined, variant: r.errors?.length ? "destructive" : undefined });
    },
    onError: (e) => toast({ title: "Couldn't save readings", description: errMsg(e), variant: "destructive" }),
  });
  const raise = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/water-billing/bills/raise", { month, billDate })).json(),
    onSuccess: (r: any) => {
      invalidateAll(); setConfirm(false);
      const smsFails = (r.results ?? []).filter((x: any) => String(x.sms).startsWith("failed")).length;
      toast({ title: `${r.raised} bill${r.raised === 1 ? "" : "s"} raised`, description: `${r.dueDate ? `Due ${prettyDate(r.dueDate)}. ` : ""} Emailed where an address is on file${smsFails ? `; ${smsFails} SMS failed` : ""}.` });
      onBilled();
    },
    onError: (e) => toast({ title: "Couldn't raise bills", description: errMsg(e), variant: "destructive" }),
  });
  const set = (id: number, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }));
  const totalPreview = toBill.reduce((t, r) => t + (preview(r)?.charge.total ?? 0), 0);

  return (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5"><Label htmlFor="wr-month">Billing month</Label><Input id="wr-month" type="month" className="w-44" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="input-readings-month" /></div>
        <div className="space-y-1.5"><Label htmlFor="wr-date">Date read<Req /></Label><Input id="wr-date" type="date" className="w-44" value={readingDate} onChange={(e) => setReadingDate(e.target.value)} data-testid="input-readings-date" /></div>
        <div className="flex-1" />
        {settings?.visionReady && <Button variant="outline" onClick={() => openCamera(null)} disabled={!rows.length} data-testid="button-scan-meter"><ScanLine className="h-4 w-4 mr-1" />Scan a meter</Button>}
        <Button variant="outline" disabled={!changed.length || blocking || save.isPending} onClick={() => save.mutate()} data-testid="button-save-readings"><Save className="h-4 w-4 mr-1" />{save.isPending ? "Saving…" : `Save readings${changed.length ? ` (${changed.length})` : ""}`}</Button>
        <Button disabled={!toBill.length || changed.length > 0 || raise.isPending} onClick={() => setConfirm(true)} data-testid="button-raise-bills"><Receipt className="h-4 w-4 mr-1" />Raise bills{toBill.length ? ` (${toBill.length})` : ""}</Button>
      </Card>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => onPhoto(e.target.files?.[0])} data-testid="input-meter-photo" />
      {rows.length > 0 && <p className="text-xs text-muted-foreground">{settings?.visionReady ? "Type readings as usual, or use the camera: the photo is read for the meter number and reading, matched to the registered meter, and filled in for you to check before saving." : "Type readings as usual. Use the camera button on a row to attach a meter photo, taken now or chosen from the gallery."}</p>}
      {changed.length > 0 && toBill.length > 0 && <p className="text-xs text-muted-foreground">Save the readings you've typed before raising bills.</p>}
      {isLoading ? <Card className="p-8 text-center text-sm text-muted-foreground">Loading…</Card> : rows.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">No active metered customers yet. Add a tariff, then add customers in the Customers tab.</Card>
      ) : (
        <Card className="divide-y divide-border">
          {rows.map((r) => {
            const d = drafts[r.customerId] ?? { current: "", replaced: false, oldFinal: "", newStart: "0" };
            const p = preview(r); const locked = billed(r) || !!r.laterMonth;
            const err = errors[r.customerId] || p?.error;
            return (
              <div key={r.customerId} className={`px-4 py-2 md:py-1 ${err ? "bg-destructive/5" : ""}`} data-testid={`row-reading-${r.customerId}`}>
                <div className="grid gap-x-3 gap-y-1.5 md:grid-cols-[minmax(0,1.4fr)_auto_minmax(0,0.9fr)_minmax(0,1fr)] md:items-center">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{r.name} <span className="text-xs text-muted-foreground font-normal">{r.accountNo}</span></div>
                    <div className="text-xs text-muted-foreground truncate">{[r.meterNumber && `Meter ${r.meterNumber}`, r.location, r.tariff.name].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="flex items-end gap-3 md:items-center">
                    <div className="md:flex md:items-center md:gap-1.5"><div className="text-xs text-muted-foreground">Previous</div><div className="tabular-nums font-medium h-9 flex items-center">{r.previousReading}</div></div>
                    <div className="space-y-1 md:flex md:items-center md:gap-1.5 md:space-y-0">
                      <Label htmlFor={`cur-${r.customerId}`} className="text-xs text-muted-foreground font-normal">{d.replaced ? "New meter now" : "Current"}</Label>
                      <div className="flex items-center gap-1">
                        <Input id={`cur-${r.customerId}`} type="number" inputMode="decimal" step="0.001" min="0" className="w-28 tabular-nums" disabled={locked} value={d.current} onChange={(e) => set(r.customerId, { current: e.target.value })} data-testid={`input-reading-${r.customerId}`} />
                        {!locked && <Button size="icon" variant="ghost" title="Add meter photo (camera or gallery)" aria-label={`Add a photo of ${r.name}'s meter`} onClick={() => openCamera(r.customerId)} data-testid={`button-photo-${r.customerId}`}><Camera className="h-4 w-4" /></Button>}
                      </div>
                    </div>
                  </div>
                  <div className="text-sm">
                    {p ? (<><div className="tabular-nums"><span className="font-medium">{m3(p.used)}</span> used</div><div className="tabular-nums text-muted-foreground">{formatKES(p.charge.total)}</div></>) : <span className="text-muted-foreground text-xs">{r.laterMonth ? null : r.history.length ? "Enter the next reading when read again" : r.lastReadingDate ? `Last read ${shortDate(r.lastReadingDate)}` : "Not read yet"}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 md:justify-end">
                    {billed(r) ? <Badge variant="secondary">Billed {r.reading?.billNumber}</Badge> : r.laterMonth ? <Badge variant="outline">Locked — {monthLabel(r.laterMonth)} read</Badge> : r.reading ? <Badge variant="outline" data-testid={`badge-reading-status-${r.customerId}`}>{autoAt(r) ? `Saved · auto-bills ${autoAt(r)! <= Date.now() ? "shortly" : new Date(autoAt(r)!).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Saved · not billed"}</Badge> : null}
                    {!locked && (
                      <label className="flex items-center gap-1.5 text-xs cursor-pointer"><Checkbox checked={d.replaced} onCheckedChange={(v) => set(r.customerId, { replaced: !!v })} data-testid={`check-replaced-${r.customerId}`} />Meter replaced</label>
                    )}
                  </div>
                </div>
                {d.replaced && !locked && (
                  <div className="mt-3 flex flex-wrap gap-3 rounded-md bg-muted p-2">
                    <div className="space-y-1"><Label className="text-xs">Old meter final reading</Label><Input type="number" step="0.001" className="w-32" value={d.oldFinal} onChange={(e) => set(r.customerId, { oldFinal: e.target.value })} data-testid={`input-old-final-${r.customerId}`} /></div>
                    <div className="space-y-1"><Label className="text-xs">New meter start reading</Label><Input type="number" step="0.001" className="w-32" value={d.newStart} onChange={(e) => set(r.customerId, { newStart: e.target.value })} data-testid={`input-new-start-${r.customerId}`} /></div>
                    <p className="text-xs text-muted-foreground self-center max-w-xs">Units = (old final − previous) + (new reading − new start).</p>
                  </div>
                )}
                {(() => {
                  const ph = d.photo ? { url: d.photo.url, reading: d.photo.reading, verified: d.photo.verified !== false, manual: d.photo.verified === null, pending: true } : r.reading?.photoUrl ? { url: r.reading.photoUrl, reading: r.reading.photoReading ?? null, verified: r.reading.photoMeterVerified !== 0, manual: r.reading.photoMeterVerified == null && r.reading.photoReading == null, pending: false } : null;
                  if (!ph) return null;
                  const edited = ph.reading !== null && d.current !== "" && Math.abs(Number(d.current) - ph.reading) > 0.0005;
                  return (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" data-testid={`photo-info-${r.customerId}`}>
                      <a href={ph.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"><ImageIcon className="h-3.5 w-3.5" />Meter photo</a>
                      {!ph.manual && <span className="text-muted-foreground">{ph.reading === null ? "reading not readable" : `photo read ${ph.reading}`}</span>}
                      {!ph.verified && <Badge variant="outline">Meter no. not verified</Badge>}
                      {edited && <Badge variant="outline">Changed by staff</Badge>}
                      {ph.pending && <span className="text-muted-foreground">· attached when you save</span>}
                      {ph.pending && <button type="button" className="text-muted-foreground underline" onClick={() => set(r.customerId, { photo: null })}>remove</button>}
                    </div>
                  );
                })()}
                {r.history.length > 0 && (
                  <div className="mt-2 border-t pt-2 space-y-1" data-testid={`history-reading-${r.customerId}`}>
                    <div className="text-xs text-muted-foreground">Read earlier in {monthLabel(month)}{r.monthBilled.bills ? ` · billed so far ${m3(r.monthBilled.used)}, ${formatKES(r.monthBilled.charged)}` : ""}</div>
                    {r.history.map((h) => (
                      <div key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                        <span className="w-14 text-muted-foreground">{shortDate(h.readingDate)}</span>
                        <span>Reading {h.currentReading}</span>
                        <span>{m3(h.consumption)} used{h.meterReplaced ? " (meter replaced)" : ""}</span>
                        <span className="text-muted-foreground">{h.billId && h.billStatus !== "cancelled" ? `Billed ${h.billNumber}${h.billAmount !== null ? ` · ${formatKES(h.billAmount)}` : ""}` : h.billStatus === "cancelled" ? `${h.billNumber} cancelled` : "Not billed"}</span>
                      </div>
                    ))}
                  </div>
                )}
                {err && <p className="mt-2 text-xs text-destructive" data-testid={`error-reading-${r.customerId}`}>{err}</p>}
              </div>
            );
          })}
        </Card>
      )}
      <Dialog open={!!scan} onOpenChange={(o) => { if (!o && !scan?.busy) setScan(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{scan?.busy ? "Reading the photo…" : scan?.result?.status === "matched" || scan?.result?.status === "unverified" ? "Check the reading" : "Photo not used"}</DialogTitle>
            <DialogDescription>{scan?.forId ? `Taken from ${rows.find((x) => x.customerId === scan.forId)?.name ?? "this customer"}'s row.` : "Matched by the meter number in the photo."}</DialogDescription></DialogHeader>
          {scan?.preview && <img src={scan.preview} alt="Meter photo" className="w-full max-h-64 object-contain rounded-md bg-muted" />}
          {scan?.busy && <p className="text-sm text-muted-foreground">This takes a few seconds.</p>}
          {scan?.error && <p className="text-sm text-destructive" data-testid="text-scan-error">{scan.error}</p>}
          {scan?.result && (
            <div className="space-y-2 text-sm" data-testid="scan-result">
              <div className="grid grid-cols-2 gap-2">
                <div><div className="text-xs text-muted-foreground">Meter number seen</div><div className="font-medium">{scan.result.detected.meterNumber ?? "Not readable"}</div></div>
                <div><div className="text-xs text-muted-foreground">Reading seen</div><div className="font-medium tabular-nums" data-testid="text-scan-reading">{scan.result.detected.reading === null ? "Not readable" : m3(scan.result.detected.reading)}</div></div>
              </div>
              <p className={scan.result.status === "matched" ? "text-sm" : "text-sm text-destructive"} data-testid="text-scan-message">{scan.result.message}</p>
              {scan.result.detected.confidence !== "high" && (scan.result.status === "matched" || scan.result.status === "unverified") && <p className="text-xs text-muted-foreground">The reader wasn't fully sure{scan.result.detected.notes ? `: ${scan.result.detected.notes.replace(/[.!]?\s*$/, ".")}` : "."} Compare the digits with the photo.</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={scan?.busy} onClick={() => setScan(null)}>Close</Button>
            {!scan?.busy && <Button variant="outline" onClick={() => { const id = scan?.forId ?? null; setScan(null); openCamera(id); }} data-testid="button-scan-retake"><Camera className="h-4 w-4 mr-1" />Retake</Button>}
            {scan?.result?.token && <Button onClick={applyScan} data-testid="button-scan-use">{scan.result.detected.reading === null ? "Attach photo" : "Use this reading"}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Raise {toBill.length} water bill{toBill.length === 1 ? "" : "s"} for {monthLabel(month)}?</DialogTitle>
            <DialogDescription>Each customer gets a PDF bill by email{settings?.waterBillSms ? " and an SMS with the amount and a link to the PDF" : ""}. Any unpaid balance is brought forward onto the bill.</DialogDescription></DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Current charges</span><span className="font-semibold tabular-nums">{formatKES(totalPreview)}</span></div>
            <div className="space-y-1.5"><Label htmlFor="wb-date">Bill date</Label><Input id="wb-date" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} data-testid="input-bill-date" /></div>
            <p className="text-xs text-muted-foreground">Due on the 1st of the month after {monthLabel(month)}{settings?.waterPenaltyEnabled ? `; the penalty starts on day ${Number(settings.waterPenaltyGraceDays ?? 0) + 1} of that month if unpaid` : ""}.</p>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setConfirm(false)}>Cancel</Button><Button disabled={raise.isPending} onClick={() => raise.mutate()} data-testid="button-confirm-raise">{raise.isPending ? "Raising…" : "Raise and send"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------------- Bills ---------------- */
function BillsTab() {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState("open");
  const [search, setSearch] = useState("");
  const [cancel, setCancel] = useState<Bill | null>(null);
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState(thisMonth()); const [to, setTo] = useState(thisMonth());
  const { data: bills = [], isLoading } = useQuery<Bill[]>({ queryKey: ["/api/water-billing/bills", month], queryFn: async () => (await apiRequest("GET", `/api/water-billing/bills${month ? `?month=${month}` : ""}`)).json() });
  const shown = bills.filter((b) => (status === "all" || (status === "current" ? b.status !== "cancelled" : status === "open" ? b.status === "unpaid" || b.status === "partially_paid" : b.status === status)) && (!search || `${b.customerName} ${b.accountNo} ${b.billNumber} ${b.meterNumber ?? ""}`.toLowerCase().includes(search.toLowerCase())));
  const resend = useMutation({
    mutationFn: async (b: Bill) => (await apiRequest("POST", `/api/water-billing/bills/${b.id}/resend`, { sms: true })).json(),
    onSuccess: (r: any) => { invalidateAll(); toast({ title: "Bill resent", description: `Email: ${r.email}${r.errorMessage ? ` (${r.errorMessage})` : ""} · SMS: ${r.sms}` }); },
    onError: (e) => toast({ title: "Couldn't resend", description: errMsg(e), variant: "destructive" }),
  });
  const doCancel = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/water-billing/bills/${cancel!.id}/cancel`, { reason })).json(),
    onSuccess: () => { invalidateAll(); toast(cancel?.kind === "penalty" ? { title: "Penalty waived", description: "A credit note was issued. It won't be charged again." } : { title: "Bill cancelled", description: "A credit note was issued (and for any penalty on it). The reading can now be corrected and billed again." }); setCancel(null); setReason(""); },
    onError: (e) => toast({ title: "Couldn't cancel", description: errMsg(e), variant: "destructive" }),
  });
  const whatsapp = (b: Bill) => {
    let msg = b.kind === "penalty" ? `Dear ${firstName(b.customerName)}, the late payment penalty on your water account ${b.accountNo}, bill ${b.charge?.forBillNumber ?? ""}, is ${formatKES(b.currentCharges)} (${spanText(daysOn(b), prettyDate)}).` : `Dear ${firstName(b.customerName)}, your water bill ${b.billNumber} for ${monthLabel(b.periodMonth)}: ${m3(b.consumption)} (meter ${b.previousReading} → ${b.currentReading}), ${formatKES(b.currentCharges)}.`;
    if (b.kind !== "penalty" && Math.abs(b.balanceBroughtForward) > 0.5) msg += ` ${b.balanceBroughtForward > 0 ? "Arrears" : "Credit"} brought forward ${formatKES(Math.abs(b.balanceBroughtForward))}.`;
    msg += b.kind === "penalty" ? ` Total due ${formatKES(Math.max(0, b.totalDue))}.` : ` Total due ${formatKES(Math.max(0, b.totalDue))} by ${prettyDate(b.dueDate)}.`;
    if (b.documentId && b.documentToken) msg += `\n\nView/download your bill (PDF): ${buildDocumentPdfUrl(b.documentId, b.documentToken)}`;
    const link = buildWhatsAppLink(b.phone, msg, me?.environment);
    if (link) window.open(link, "_blank"); else toast({ title: "No valid phone number on this customer", variant: "destructive" });
  };
  return (
    <div className="space-y-4">
      <PastePaymentCard />
      <PaymentClaimsCard />
      <Card className="p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5"><Label htmlFor="wbl-month">Month</Label><Input id="wbl-month" type="month" className="w-44" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="input-bills-month" /></div>
        <div className="space-y-1.5"><Label>Status</Label>
          <Select value={status} onValueChange={setStatus}><SelectTrigger className="w-48" data-testid="select-bills-status"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="open">Unpaid / part paid</SelectItem><SelectItem value="paid">Paid</SelectItem><SelectItem value="cancelled">Cancelled</SelectItem><SelectItem value="current">All except cancelled</SelectItem><SelectItem value="all">All incl. cancelled</SelectItem></SelectContent></Select></div>
        <div className="space-y-1.5 flex-1 min-w-[10rem]"><Label htmlFor="wbl-search">Search</Label><Input id="wbl-search" placeholder="Name, account, bill or meter no." value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-bills-search" /></div>
        {month && <Button variant="ghost" size="sm" onClick={() => setMonth("")}>All months</Button>}
      </Card>
      <Card className="p-4 flex flex-wrap items-end gap-3">
        <div className="text-sm font-medium w-full sm:w-auto sm:mr-2">Excel report <span className="block text-xs font-normal text-muted-foreground">Bills, payments, arrears (aged), customers and tariffs</span></div>
        <div className="space-y-1.5"><Label htmlFor="wr-from">From</Label><Input id="wr-from" type="month" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="wr-to">To</Label><Input id="wr-to" type="month" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <Button variant="outline" asChild data-testid="button-water-report"><a href={`/api/water-billing/report/excel?from=${from}&to=${to}`}><FileSpreadsheet className="h-4 w-4 mr-1" />Download .xlsx</a></Button>
      </Card>
      {isLoading ? <Card className="p-8 text-center text-sm text-muted-foreground">Loading…</Card> : shown.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">{status === "open" ? `No unpaid bills${month ? ` for ${monthLabel(month)}` : ""}. Paid bills are under Status → Paid.` : `No bills${month ? ` for ${monthLabel(month)}` : ""} yet. Enter readings in the Readings tab, then press Raise bills.`}</Card>
      ) : (
        <Card className="divide-y divide-border">
          {shown.map((b) => {
            const st = STATUS[b.status] ?? STATUS.unpaid;
            const open = b.status !== "cancelled";
            return (
              <div key={b.id} className="slim-row px-4 py-1.5" data-testid={`row-bill-${b.id}`}>
                <div className="grid gap-x-3 gap-y-1 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.6fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.6fr)_minmax(0,1fr)_23rem] md:items-center">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{b.customerName} <span className="text-xs text-muted-foreground font-normal">{b.accountNo}</span></div>
                    <div className="text-xs text-muted-foreground">{b.billNumber} · {b.kind === "penalty" ? `added ${prettyDate(b.billDate)}` : `${monthLabel(b.periodMonth)} · due ${prettyDate(b.dueDate)}`}</div>
                  </div>
                  {b.kind === "penalty"
                    ? <div className="text-sm"><div className="font-medium text-amber-700 dark:text-amber-400" data-testid={`text-penalty-${b.id}`}>Late payment penalty</div><div className="text-muted-foreground text-xs">{penaltyText(b)}</div></div>
                    : <div className="text-sm tabular-nums"><div>{b.previousReading} → {b.currentReading}</div><div className="text-muted-foreground text-xs">{m3(b.consumption)} · {b.tariffName}</div></div>}
                  <div className="text-sm tabular-nums">
                    <div>Charges <span className="font-medium">{formatKES(b.currentCharges)}</span></div>
                    {b.status === "paid" ? <div className="text-xs text-muted-foreground" data-testid={`text-bill-paid-${b.id}`}>Paid {formatKES(b.amountPaid)}</div>
                      : <div className="text-xs text-muted-foreground">{b.balanceBroughtForward > 0.5 ? `arrears b/f ${formatKES(b.balanceBroughtForward)} · ` : b.balanceBroughtForward < -0.5 ? `credit b/f ${formatKES(-b.balanceBroughtForward)} · ` : ""}total due {formatKES(Math.max(0, b.totalDue))}</div>}
                    {b.status === "partially_paid" && <div className="text-xs">Paid {formatKES(b.amountPaid)}</div>}
                    {b.status === "cancelled" && b.cancelReason && <div className="text-xs text-muted-foreground">Cancelled: {b.cancelReason}</div>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 md:col-span-3 lg:col-span-1 lg:flex-nowrap lg:justify-end">
                    <Badge variant={st.variant} data-testid={`status-bill-${b.id}`}>{st.label}</Badge>
                    {open && b.status !== "paid" && <RecordPaymentButton allowAdvance endpoint={`/api/water-billing/customers/${b.customerId}/record-payment`} due={b.customerBalance} guestName={`${b.customerName} (${b.accountNo})`} summary={`Account balance — applied to the oldest bill first`} invalidate={[["/api/water-billing/bills"], ["/api/water-billing/customers"], ["/api/water-billing/summary"]]} testId={`bill-${b.id}`} compact />}
                    {b.documentId && b.documentToken && <Button size="icon" variant="ghost" asChild title="Open PDF"><a href={buildDocumentPdfUrl(b.documentId, b.documentToken)} target="_blank" rel="noreferrer" data-testid={`button-bill-pdf-${b.id}`}><FileText className="h-4 w-4" /></a></Button>}
                    {open && b.status !== "paid" && <Button size="icon" variant="ghost" title="WhatsApp with PDF link" onClick={() => whatsapp(b)} data-testid={`button-bill-whatsapp-${b.id}`}><MessageCircle className="h-4 w-4" /></Button>}
                    {open && b.status !== "paid" && <Button size="icon" variant="ghost" title="Resend email + SMS" disabled={resend.isPending} onClick={() => resend.mutate(b)} data-testid={`button-bill-resend-${b.id}`}><Send className="h-4 w-4" /></Button>}
                    {open && <Button size="icon" variant="ghost" title={b.kind === "penalty" ? "Waive penalty" : "Cancel bill"} onClick={() => { setCancel(b); setReason(""); }} data-testid={`button-bill-cancel-${b.id}`}><Ban className="h-4 w-4" /></Button>}
                  </div>
                </div>
              </div>
            );
          })}
        </Card>
      )}
      <Dialog open={!!cancel} onOpenChange={(o) => !o && setCancel(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{cancel?.kind === "penalty" ? `Waive penalty ${cancel?.billNumber}?` : `Cancel bill ${cancel?.billNumber}?`}</DialogTitle>
            {cancel?.kind === "penalty" ? <DialogDescription>A credit note is issued for {formatKES(cancel?.currentCharges ?? 0)}. Any payment already applied stays on the account as credit. The whole penalty is waived and no more is added on that bill.</DialogDescription> : <DialogDescription>A credit note is issued for {formatKES(cancel?.currentCharges ?? 0)}. Any payment already applied stays on the customer's account as credit. The reading is unlocked so you can correct it and bill again. Only the customer's latest bill can be cancelled. Any late payment penalty on it is cancelled too.</DialogDescription>}</DialogHeader>
          <div className="space-y-1.5"><Label htmlFor="wb-reason">Reason<Req /></Label><Textarea id="wb-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={cancel?.kind === "penalty" ? "e.g. Agreed with the customer" : "e.g. Wrong meter reading"} data-testid="input-cancel-reason" /></div>
          <DialogFooter><Button variant="outline" onClick={() => setCancel(null)}>{cancel?.kind === "penalty" ? "Keep penalty" : "Keep bill"}</Button><Button variant="destructive" disabled={!reason.trim() || doCancel.isPending} onClick={() => doCancel.mutate()} data-testid="button-confirm-cancel-bill">{cancel?.kind === "penalty" ? "Waive penalty" : "Cancel bill"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------------- Customers ---------------- */
/* ---------------- Late payment penalties ---------------- */
function PenaltiesTab() {
  const [from, setFrom] = useState(todayISO().slice(0, 8) + "01");
  const [to, setTo] = useState(todayISO());
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const { data: bills = [], isLoading } = useQuery<Bill[]>({ queryKey: ["/api/water-billing/bills", ""], queryFn: async () => (await apiRequest("GET", "/api/water-billing/bills")).json() });
  const label = (b: Bill) => b.status === "cancelled" ? "waived" : b.status, lastOn = (b: Bill) => daysOn(b).reduce((m, d) => (d.on > m ? d.on : m), "");
  const rows = bills.filter((b) => b.kind === "penalty" && daysOn(b).some((d) => d.on >= from && d.on <= to)
    && (status === "all" || (status === "open" ? b.status === "unpaid" || b.status === "partially_paid" : label(b) === status))
    && (!search || `${b.customerName} ${b.accountNo} ${b.billNumber} ${b.charge?.forBillNumber ?? ""}`.toLowerCase().includes(search.toLowerCase())))
    .sort((a, b) => lastOn(b).localeCompare(lastOn(a)) || b.id - a.id);
  const live = rows.filter((b) => b.status !== "cancelled");
  const charged = live.reduce((t, b) => t + b.currentCharges, 0);
  const added = live.reduce((t, b) => t + daysOn(b).filter((d) => d.on >= from && d.on <= to).reduce((x, d) => x + d.amount, 0), 0);
  const paid = live.reduce((t, b) => t + b.amountPaid, 0);
  const waived = rows.filter((b) => b.status === "cancelled").reduce((t, b) => t + b.currentCharges, 0);
  const badge = (b: Bill) => b.status === "cancelled" ? <Badge variant="outline">Waived</Badge> : b.status === "paid" ? <Badge variant="secondary">Paid</Badge> : b.status === "partially_paid" ? <Badge variant="outline">Part paid</Badge> : <Badge variant="destructive">Unpaid</Badge>;
  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5"><Label htmlFor="pen-from">From</Label><Input id="pen-from" type="date" className="w-40" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} data-testid="input-penalty-list-from" /></div>
          <div className="space-y-1.5"><Label htmlFor="pen-to">To</Label><Input id="pen-to" type="date" className="w-40" value={to} min={from} onChange={(e) => setTo(e.target.value)} data-testid="input-penalty-list-to" /></div>
          <div className="space-y-1.5"><Label>Status</Label>
            <Select value={status} onValueChange={setStatus}><SelectTrigger className="w-36" data-testid="select-penalty-status"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="open">Not paid</SelectItem><SelectItem value="paid">Paid</SelectItem><SelectItem value="waived">Waived</SelectItem></SelectContent></Select></div>
          <div className="space-y-1.5 flex-1 min-w-[12rem]"><Label htmlFor="pen-q">Search</Label><Input id="pen-q" placeholder="Customer, account or bill no." value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-penalty-search" /></div>
          <Button variant="outline" asChild><a href={`/api/water-billing/penalties/excel?from=${from}&to=${to}`} data-testid="button-penalties-excel"><FileSpreadsheet className="h-4 w-4 mr-1" />Excel</a></Button>
        </div>
        <div className="flex flex-wrap gap-2 text-sm" data-testid="text-penalty-summary">
          <Badge variant="outline">{rows.length} penalt{rows.length === 1 ? "y" : "ies"}</Badge>
          {Math.abs(charged - added) > 0.005 && <Badge variant="outline">Added in these dates {formatKES(added)}</Badge>}
          <Badge variant="outline">Total charged {formatKES(charged)}</Badge>
          <Badge variant="secondary">Paid {formatKES(paid)}</Badge>
          <Badge variant={charged - paid > 0.5 ? "destructive" : "outline"}>Outstanding {formatKES(Math.max(0, charged - paid))}</Badge>
          {waived > 0 && <Badge variant="outline">Waived {formatKES(waived)}</Badge>}
        </div>
        <p className="text-xs text-muted-foreground">One penalty invoice for each late water bill. It grows every day until the bill is paid. Texts sent are in Message Log. To waive it, use the cancel button on it in Bills.</p>
      </Card>
      {isLoading ? <Card className="p-8 text-center text-sm text-muted-foreground">Loading…</Card>
        : !rows.length ? <Card className="p-8 text-center text-sm text-muted-foreground" data-testid="empty-penalties">No penalties {from === to ? `on ${prettyDate(from)}` : `from ${prettyDate(from)} to ${prettyDate(to)}`}{status !== "all" || search ? " match these filters" : ""}.</Card>
        : (
          <Card className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Last added</TableHead><TableHead>Customer</TableHead><TableHead>Penalty</TableHead><TableHead>On bill</TableHead><TableHead>How it adds up</TableHead>
                <TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Paid</TableHead><TableHead>Status</TableHead><TableHead>SMS</TableHead><TableHead></TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.id} data-testid={`row-penalty-${b.id}`}>
                    <TableCell className="whitespace-nowrap">{prettyDate(lastOn(b))}</TableCell>
                    <TableCell><div><div className="font-medium">{b.customerName}</div><div className="text-xs text-muted-foreground">{b.accountNo}</div></div></TableCell>
                    <TableCell className="whitespace-nowrap">{b.billNumber}</TableCell>
                    <TableCell className="whitespace-nowrap"><div>{b.charge?.forBillNumber ?? "—"}{b.charge?.forDueDate && <div className="text-xs text-muted-foreground">due {prettyDate(b.charge.forDueDate)}</div>}</div></TableCell>
                    <TableCell className="text-xs min-w-[13rem]"><div className="space-y-0.5">{penaltyGroups(daysOn(b)).map((g) => <div key={g.from}>{groupText(g, formatKES, shortDate)}</div>)}{b.status === "cancelled" && b.cancelReason && <div className="text-muted-foreground">Waived: {b.cancelReason}</div>}</div></TableCell>
                    <TableCell className="text-right tabular-nums">{formatKES(b.currentCharges)}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.status === "cancelled" ? "—" : formatKES(b.amountPaid)}</TableCell>
                    <TableCell>{badge(b)}</TableCell>
                    <TableCell className="text-xs">{b.smsStatus ? titleCase(b.smsStatus.split(":")[0]) : "—"}</TableCell>
                    <TableCell>{b.documentId && b.documentToken && <a href={buildDocumentPdfUrl(b.documentId, b.documentToken)} target="_blank" rel="noreferrer" title="Penalty invoice (PDF)" data-testid={`link-penalty-pdf-${b.id}`}><FileText className="h-4 w-4 text-muted-foreground hover:text-foreground" /></a>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
    </div>
  );
}

function CustomersTab() {
  const { toast } = useToast();
  const [edit, setEdit] = useState<Customer | "new" | null>(null);
  const [stmt, setStmt] = useState<Customer | null>(null);
  const { data: me } = useCurrentUser();
  const noticeWhatsApp = async (c: Customer) => {
    const w = window.open("", "_blank"); // opened on the tap so the browser doesn't block it
    try {
      const r = await (await apiRequest("GET", `/api/water-billing/customers/${c.id}/notice-whatsapp`)).json();
      const link = buildWhatsAppLink(r.phone, r.text, me?.environment);
      if (!link) { w?.close(); toast({ title: "No valid phone number on this customer", variant: "destructive" }); return; }
      if (w) w.location.href = link; else window.location.href = link;
    } catch (e) { w?.close(); toast({ title: "Couldn't open WhatsApp", description: errMsg(e), variant: "destructive" }); }
  };
  const [dep, setDep] = useState<Customer | null>(null), [closing, setClosing] = useState<Customer | null>(null);
  const [search, setSearch] = useState("");
  const [del, setDel] = useState<Customer | null>(null);
  const { data: customers = [], isLoading } = useQuery<Customer[]>({ queryKey: ["/api/water-billing/customers"] });
  const { data: tariffs = [] } = useQuery<Tariff[]>({ queryKey: ["/api/water-billing/tariffs"] });
  const shown = customers.filter((c) => !search || `${c.name} ${c.accountNo} ${c.meterNumber ?? ""} ${c.location ?? ""} ${c.phone ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const remove = useMutation({
    mutationFn: async (c: Customer) => apiRequest("DELETE", `/api/water-billing/customers/${c.id}`),
    onSuccess: () => { invalidateAll(); toast({ title: "Customer deleted" }); setDel(null); },
    onError: (e) => { toast({ title: "Couldn't delete", description: errMsg(e), variant: "destructive" }); setDel(null); },
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-end">
        <div className="flex-1 min-w-[12rem]"><Input placeholder="Search name, account, meter, plot or phone" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-customers-search" /></div>
        <Button onClick={() => setEdit("new")} disabled={!tariffs.some((t) => t.active)} data-testid="button-new-metered-customer"><Plus className="h-4 w-4 mr-1" />Add customer</Button>
      </div>
      {!tariffs.some((t) => t.active) && <p className="text-sm text-muted-foreground">Add a tariff in the Tariffs tab first — every customer is billed on a tariff.</p>}
      {isLoading ? <Card className="p-8 text-center text-sm text-muted-foreground">Loading…</Card> : shown.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">No metered customers yet.</Card>
      ) : (
        <Card><div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead className="hidden md:table-cell">Meter / location</TableHead><TableHead className="hidden lg:table-cell">Tariff</TableHead><TableHead className="text-right">Last reading</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {shown.map((c) => (
              <TableRow key={c.id} data-testid={`row-metered-customer-${c.id}`}>
                <TableCell><div className="font-medium">{c.name}</div><div className="text-xs text-muted-foreground">{c.accountNo}{c.phone ? ` · ${c.phone}` : ""}</div>{c.status === "disconnected" && <Badge variant="outline" className="mt-1">Disconnected</Badge>}{c.status !== "disconnected" && c.disconnectNotice && <Badge variant="destructive" className="mt-1" data-testid={`badge-disconnect-${c.id}`}>Due for disconnection</Badge>}</TableCell>
                <TableCell className="hidden md:table-cell text-sm"><div>{c.meterNumber ?? "—"}</div><div className="text-xs text-muted-foreground">{c.location ?? ""}</div></TableCell>
                <TableCell className="hidden lg:table-cell text-sm">{c.tariffName}</TableCell>
                <TableCell className="text-right tabular-nums text-sm">{c.lastReading ?? c.openingReading}<div className="text-xs text-muted-foreground">{c.lastMonth ? monthLabel(c.lastMonth) : "opening"}</div></TableCell>
                <TableCell className={`text-right tabular-nums text-sm font-medium ${c.balance > 0.5 ? "text-destructive" : ""}`} data-testid={`text-balance-${c.id}`}>{c.balance < -0.5 ? `${formatKES(-c.balance)} cr` : formatKES(Math.max(0, c.balance))}<DepositStatus c={c} /></TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end flex-wrap gap-1 lg:flex-nowrap">
                    <RecordPaymentButton allowAdvance endpoint={`/api/water-billing/customers/${c.id}/record-payment`} due={c.balance} guestName={`${c.name} (${c.accountNo})`} summary="Account balance — applied to the oldest bill first" invalidate={[["/api/water-billing/bills"], ["/api/water-billing/customers"], ["/api/water-billing/summary"]]} testId={`wc-${c.id}`} compact />
                    <Button size="sm" variant="outline" className="px-2" title="Deposit" onClick={() => setDep(c)} data-testid={`button-deposit-${c.id}`}><PiggyBank className="h-4 w-4 mr-1" />Deposit</Button>
                    {c.noticeDate && <Button size="icon" variant="ghost" title="WhatsApp overdue notice with bill PDF" onClick={() => noticeWhatsApp(c)} data-testid={`button-notice-whatsapp-${c.id}`}><MessageCircle className="h-4 w-4" /></Button>}
                    <Button size="icon" variant="ghost" title="Statement" onClick={() => setStmt(c)} data-testid={`button-statement-${c.id}`}><FileText className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" title="Edit" onClick={() => setEdit(c)} data-testid={`button-edit-customer-${c.id}`}><Pencil className="h-4 w-4" /></Button>
                    {c.status === "active" && may(me, "WAT010") && <Button size="icon" variant="ghost" title="Close account" onClick={() => setClosing(c)} data-testid={`button-close-account-${c.id}`}><Unplug className="h-4 w-4" /></Button>}
                    <Button size="icon" variant="ghost" title="Delete" onClick={() => setDel(c)} data-testid={`button-delete-customer-${c.id}`}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table></div></Card>
      )}
      {edit && <CustomerDialog customer={edit === "new" ? null : edit} tariffs={tariffs} onClose={() => setEdit(null)} />}
      {stmt && <StatementDialog customer={stmt} onClose={() => setStmt(null)} />}
      {closing && <CloseWaterAccountDialog customer={closing} onDone={invalidateAll} onClose={() => setClosing(null)} />}
      {dep && <DepositDialog customer={dep} onClose={() => setDep(null)} />}
      <Dialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Delete {del?.name}?</DialogTitle><DialogDescription>Only customers with no readings or payments can be deleted. Otherwise use Close account.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setDel(null)}>Cancel</Button><Button variant="destructive" disabled={remove.isPending} onClick={() => del && remove.mutate(del)} data-testid="button-confirm-delete-customer">Delete</Button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  );
}

function CustomerDialog({ customer, tariffs, onClose }: { customer: Customer | null; tariffs: Tariff[]; onClose: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState(() => ({
    name: customer?.name ?? "", phone: customer?.phone ?? "", email: customer?.email ?? "", location: customer?.location ?? "", meterNumber: customer?.meterNumber ?? "",
    tariffId: customer ? String(customer.tariffId) : String(tariffs.find((t) => t.active)?.id ?? ""), openingReading: String(customer?.openingReading ?? 0),
    connectionDate: customer?.connectionDate ?? todayISO(), status: customer?.status ?? "active", depositAmount: String(customer?.depositAmount ?? 0),
    depositReference: customer?.depositReference ?? "", depositDate: customer?.depositDate ?? "", notes: customer?.notes ?? "",
  }));
  const set = (k: keyof typeof f) => (e: any) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const save = useMutation({
    mutationFn: async () => {
      const body = { ...f, tariffId: Number(f.tariffId), openingReading: Number(f.openingReading || 0), depositAmount: Number(f.depositAmount || 0), depositDate: f.depositDate || null, connectionDate: f.connectionDate || null };
      return (await apiRequest(customer ? "PATCH" : "POST", customer ? `/api/water-billing/customers/${customer.id}` : "/api/water-billing/customers", body)).json();
    },
    onSuccess: (r: any) => { invalidateAll(); toast({ title: customer ? "Customer updated" : `Customer added — account ${r.account_no}` }); onClose(); },
    onError: (e) => toast({ title: "Couldn't save", description: errMsg(e), variant: "destructive" }),
  });
  const valid = f.name.trim() && f.tariffId && Number(f.openingReading) >= 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{customer ? `Edit ${customer.accountNo}` : "New metered customer"}</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="wc-name">Customer name<Req /></Label><Input id="wc-name" value={f.name} onChange={set("name")} data-testid="input-wc-name" /></div>
          <div className="space-y-1.5"><Label htmlFor="wc-phone">Phone (for SMS & WhatsApp)</Label><Input id="wc-phone" value={f.phone} onChange={set("phone")} placeholder="07…" data-testid="input-wc-phone" /></div>
          <div className="space-y-1.5"><Label htmlFor="wc-email">Email (bills are emailed as PDF)</Label><Input id="wc-email" type="email" value={f.email} onChange={set("email")} data-testid="input-wc-email" /></div>
          <div className="space-y-1.5"><Label htmlFor="wc-loc">Location / plot</Label><Input id="wc-loc" value={f.location} onChange={set("location")} data-testid="input-wc-location" /></div>
          <div className="space-y-1.5"><Label htmlFor="wc-meter">Meter number</Label><Input id="wc-meter" value={f.meterNumber} onChange={set("meterNumber")} data-testid="input-wc-meter" /></div>
          <div className="space-y-1.5"><Label>Tariff<Req /></Label>
            <Select value={f.tariffId} onValueChange={set("tariffId")}><SelectTrigger data-testid="select-wc-tariff"><SelectValue placeholder="Choose tariff" /></SelectTrigger>
              <SelectContent>{tariffs.filter((t) => t.active || String(t.id) === f.tariffId).map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><Label htmlFor="wc-open">Opening meter reading (m³)<Req /></Label><Input id="wc-open" type="number" step="0.001" min="0" value={f.openingReading} onChange={set("openingReading")} disabled={!!customer?.lastMonth} data-testid="input-wc-opening" />{customer?.lastMonth && <p className="text-xs text-muted-foreground">Locked — readings exist.</p>}</div>
          <div className="space-y-1.5"><Label htmlFor="wc-conn">Connection date</Label><Input id="wc-conn" type="date" value={f.connectionDate} onChange={set("connectionDate")} /></div>
          <div className="space-y-1.5"><Label>Status</Label>
            <Select value={f.status} onValueChange={set("status")}><SelectTrigger data-testid="select-wc-status"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="active">Active (billed monthly)</SelectItem><SelectItem value="disconnected">Disconnected</SelectItem></SelectContent></Select></div>
          <div className="sm:col-span-2 border-t pt-3 text-sm font-medium">Connection deposit <span className="font-normal text-xs text-muted-foreground">— typed in by hand, not receipted or posted to Finance. To receipt a deposit and post it, use the Deposit button on the customer list.</span></div>
          <div className="space-y-1.5"><Label htmlFor="wc-dep">Deposit amount (KES)</Label><Input id="wc-dep" type="number" min="0" value={f.depositAmount} onChange={set("depositAmount")} /></div>
          <div className="space-y-1.5"><Label htmlFor="wc-depref">Deposit reference</Label><Input id="wc-depref" value={f.depositReference} onChange={set("depositReference")} /></div>
          <div className="space-y-1.5"><Label htmlFor="wc-depdate">Deposit date</Label><Input id="wc-depdate" type="date" value={f.depositDate} onChange={set("depositDate")} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="wc-notes">Notes</Label><Textarea id="wc-notes" value={f.notes} onChange={set("notes")} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!valid || save.isPending} onClick={() => save.mutate()} data-testid="button-save-customer">{save.isPending ? "Saving…" : "Save"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StatementDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { data } = useQuery<any>({ queryKey: ["/api/water-billing/customers", customer.id, "statement"], queryFn: async () => (await apiRequest("GET", `/api/water-billing/customers/${customer.id}/statement`)).json() });
  const { toast } = useToast();
  const [rev, setRev] = useState<any | null>(null); const [why, setWhy] = useState("");
  const doReverse = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/water-billing/payments/${rev.paymentId}/reverse`, { reason: why.trim() })).json(),
    onSuccess: (r: any) => { invalidateAll(); queryClient.invalidateQueries({ queryKey: ["/api/water-billing/customers"] }); toast({ title: "Payment reversed", description: `${formatKES(r.amount)} taken off ${customer.name}'s account. Balance now ${formatKES(r.balance)}.` }); setRev(null); setWhy(""); },
    onError: (e) => toast({ title: "Couldn't reverse", description: errMsg(e), variant: "destructive" }),
  });
  return (<>
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Statement — {customer.name}</DialogTitle><DialogDescription>{customer.accountNo}{customer.meterNumber ? ` · Meter ${customer.meterNumber}` : ""}</DialogDescription></DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild><a href={`/api/water-billing/customers/${customer.id}/statement/pdf`} target="_blank" rel="noreferrer" data-testid="button-statement-pdf"><FileText className="h-4 w-4 mr-1" />PDF</a></Button>
          <Button variant="outline" size="sm" asChild><a href={`/api/water-billing/customers/${customer.id}/statement/excel`} data-testid="button-statement-excel"><FileSpreadsheet className="h-4 w-4 mr-1" />Excel</a></Button>
        </div>
        {!data ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <div className="overflow-x-auto"><Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Reference</TableHead><TableHead className="hidden sm:table-cell">Description</TableHead><TableHead className="text-right">Charges</TableHead><TableHead className="text-right">Payments</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="w-0"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {data.rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-sm text-muted-foreground">No bills or payments yet.</TableCell></TableRow>}
              {data.rows.map((r: any, i: number) => (
                <TableRow key={i}><TableCell className="text-sm whitespace-nowrap">{prettyDate(r.date)}</TableCell><TableCell className="text-sm whitespace-nowrap">{r.ref}</TableCell><TableCell className="hidden sm:table-cell text-sm">{r.description}</TableCell>
                  <TableCell className="text-right tabular-nums text-sm">{r.charges ? formatKES(r.charges) : ""}</TableCell><TableCell className="text-right tabular-nums text-sm">{r.payments ? formatKES(r.payments) : ""}</TableCell><TableCell className="text-right tabular-nums text-sm font-medium">{r.balance < -0.5 ? `${formatKES(-r.balance)} cr` : formatKES(r.balance)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">{r.paymentId && (r.reversed ? <Badge variant="outline" data-testid={`badge-payment-reversed-${r.paymentId}`}>Reversed</Badge>
                    : <Button variant="ghost" size="sm" className="h-7 px-2 text-destructive" onClick={() => { setRev(r); setWhy(""); }} data-testid={`button-reverse-payment-${r.paymentId}`}><Ban className="h-3.5 w-3.5 mr-1" />Reverse</Button>)}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table></div>
        )}
        {data && <div className="text-sm text-right space-y-0.5"><div>Total billed {formatKES(data.totalBilled)} · paid {formatKES(data.totalPaid)}</div><div className="font-semibold" data-testid="text-statement-balance">{data.balance >= -0.5 ? `Balance due ${formatKES(Math.max(0, data.balance))}` : `In credit ${formatKES(-data.balance)}`}</div></div>}
      </DialogContent>
    </Dialog>
    <Dialog open={!!rev} onOpenChange={(o) => !o && setRev(null)}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Reverse this payment?</DialogTitle>
          <DialogDescription>{rev && `${formatKES(rev.payments)} · ${rev.ref} · ${prettyDate(rev.date)}. `}The payment stays on the statement marked Reversed, the bills owe this amount again, the receipt no longer counts as money received and any Finance posting is cancelled. The customer is not messaged.</DialogDescription></DialogHeader>
        <div className="space-y-1.5"><Label htmlFor="rev-why">Reason<Req /></Label><Textarea id="rev-why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. Recorded in error – no money received" data-testid="input-reverse-reason" /></div>
        <DialogFooter><Button variant="outline" onClick={() => setRev(null)}>Back</Button><Button variant="destructive" disabled={why.trim().length < 3 || doReverse.isPending} onClick={() => doReverse.mutate()} data-testid="button-confirm-reverse">{doReverse.isPending ? "Reversing…" : "Reverse payment"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>);
}

/* ---------------- Tariffs ---------------- */
function DisconnectCard({ settings }: { settings: any }) {
  const { toast } = useToast();
  const [f, setF] = useState({ day: "25", months: "3" });
  useEffect(() => { if (settings) setF({ day: String(settings.waterDisconnectDay ?? 25), months: String(settings.waterDepositMonths ?? 3) }); }, [settings]);
  const save = useMutation({
    mutationFn: async (patch: any) => (await apiRequest("PATCH", "/api/water-billing/settings", patch)).json(),
    onSuccess: (r) => { queryClient.setQueryData(["/api/water-billing/settings"], r); toast({ title: "Disconnection settings saved" }); },
    onError: (e) => toast({ title: "Couldn't save", description: errMsg(e), variant: "destructive" }),
  });
  const on = Number(settings?.waterDisconnectEnabled ?? 1) === 1;
  const dirty = !!settings && (Number(f.day) !== settings.waterDisconnectDay || Number(f.months) !== settings.waterDepositMonths);
  const d = Number(f.day || 0);
  return (
    <Card className="p-4 space-y-3" data-testid="card-water-disconnect">
      <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={on} onCheckedChange={(v) => save.mutate({ waterDisconnectEnabled: v ? 1 : 0 })} data-testid="switch-water-disconnect" /><Unplug className="h-4 w-4" />Deposit use &amp; disconnection notice</label>
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1.5"><Label htmlFor="wd-day">Disconnection day<Req /></Label><Input id="wd-day" type="number" min="1" max="28" className="w-24" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} data-testid="input-disconnect-day" /></div>
        <div className="space-y-1.5"><Label htmlFor="wd-months">Deposit: average over (months)<Req /></Label><Input id="wd-months" type="number" min="1" max="12" className="w-24" value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} data-testid="input-deposit-months" /></div>
        <Button disabled={!dirty || save.isPending || !(d >= 1 && d <= 28) || !(Number(f.months) >= 1)} onClick={() => save.mutate({ waterDisconnectDay: d, waterDepositMonths: Number(f.months) })} data-testid="button-save-disconnect"><Save className="h-4 w-4 mr-1" />Save</Button>
      </div>
      <p className="text-xs text-muted-foreground">If a bill is still unpaid on the {d >= 1 ? ord(d) : "—"} of the month after the reading month, at the penalty time the deposit held is applied to the unpaid balance, and the customer gets an SMS and email saying the supply is due for disconnection and asking them to reinstate the deposit at one month's water (their average monthly bill over the last {f.months || 0} months). Customers are told bills must be paid by the {d > 1 ? ord(d - 1) : "1st"} of the following month. If a balance is still owing, users with Meter Readings access get an alert not to pump water to that customer, and another once it is paid. The customer list shows "Due for disconnection" until the bill is paid. Paused while a pasted payment is being checked.</p>
    </Card>
  );
}

function RemindersCard({ settings }: { settings: any }) {
  const { toast } = useToast();
  const [f, setF] = useState({ time: "09:00", ptime: "00:01", pct: "5", daily: "1", grace: "10", from: "" });
  useEffect(() => { if (settings) setF({ time: settings.waterReminderTime, ptime: settings.waterPenaltyTime, pct: String(settings.waterPenaltyPercent), daily: String(settings.waterPenaltyDailyPercent), grace: String(settings.waterPenaltyGraceDays), from: settings.waterPenaltyFrom }); }, [settings]);
  const { data: log = [], isLoading: logLoading } = useQuery<{ date: string; customer: string; accountNo: string; balance: number; sms: string | null; email: string | null }[]>({ queryKey: ["/api/water-billing/reminders"] });
  const save = useMutation({
    mutationFn: async (patch: any) => (await apiRequest("PATCH", "/api/water-billing/settings", patch)).json(),
    onSuccess: (r) => { queryClient.setQueryData(["/api/water-billing/settings"], r); toast({ title: "Reminder settings saved" }); },
    onError: (e) => toast({ title: "Couldn't save", description: errMsg(e), variant: "destructive" }),
  });
  const run = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/water-billing/reminders/run", {})).json(),
    onSuccess: (r: any) => { invalidateAll(); queryClient.invalidateQueries({ queryKey: ["/api/water-billing/reminders"] }); toast({ title: `${r.reminders.length} reminder${r.reminders.length === 1 ? "" : "s"} sent`, description: `${r.penalties.length} new penalt${r.penalties.length === 1 ? "y" : "ies"}. Customers already reminded today are skipped.` }); },
    onError: (e) => toast({ title: "Couldn't send reminders", description: errMsg(e), variant: "destructive" }),
  });
  const dirty = !!settings && (f.time !== settings.waterReminderTime || f.ptime !== settings.waterPenaltyTime || Number(f.pct) !== settings.waterPenaltyPercent || Number(f.daily) !== settings.waterPenaltyDailyPercent || Number(f.grace) !== settings.waterPenaltyGraceDays || f.from !== settings.waterPenaltyFrom);
  const latest = log.length ? log[0].date : null;
  const latestRows = log.filter((l) => l.date === latest);
  const on = (k: string) => Number(settings?.[k] ?? 0) === 1;
  return (
    <Card className="p-4 space-y-4" data-testid="card-water-reminders">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><div className="text-sm font-medium flex items-center gap-2"><BellRing className="h-4 w-4" />Reminders &amp; late payment penalties</div>
          <p className="text-xs text-muted-foreground mt-0.5">Every day at the set time, customers with an unpaid balance get a reminder until they are fully paid.</p></div>
        <Button variant="outline" size="sm" disabled={!settings || run.isPending} onClick={() => run.mutate()} data-testid="button-run-reminders"><Send className="h-4 w-4 mr-1" />{run.isPending ? "Sending…" : "Send today's reminders now"}</Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3 rounded-md border p-3">
          <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={on("waterReminderEnabled")} onCheckedChange={(v) => save.mutate({ waterReminderEnabled: v ? 1 : 0 })} data-testid="switch-water-reminders" />Daily reminders</label>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5"><Label htmlFor="wr-time">Send at<Req /></Label><Input id="wr-time" type="time" className="w-32" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} data-testid="input-reminder-time" /></div>
            <label className="flex items-center gap-2 text-sm pb-2"><Switch checked={on("waterReminderSms")} onCheckedChange={(v) => save.mutate({ waterReminderSms: v ? 1 : 0 })} data-testid="switch-reminder-sms" />SMS</label>
            <label className="flex items-center gap-2 text-sm pb-2"><Switch checked={on("waterReminderEmail")} onCheckedChange={(v) => save.mutate({ waterReminderEmail: v ? 1 : 0 })} data-testid="switch-reminder-email" />Email with statement PDF</label>
          </div>
        </div>
        <div className="space-y-3 rounded-md border p-3">
          <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={on("waterPenaltyEnabled")} onCheckedChange={(v) => save.mutate({ waterPenaltyEnabled: v ? 1 : 0 })} data-testid="switch-water-penalty" />Late payment penalty</label>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5"><Label htmlFor="wp-pct">Penalty (%)<Req /></Label><Input id="wp-pct" type="number" min="0" max="100" step="0.5" className="w-24" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} data-testid="input-penalty-percent" /></div>
            <div className="space-y-1.5"><Label htmlFor="wp-daily">Daily increase (%)<Req /></Label><Input id="wp-daily" type="number" min="0" max="100" step="0.5" className="w-24" value={f.daily} onChange={(e) => setF({ ...f, daily: e.target.value })} data-testid="input-penalty-daily" /></div>
            <div className="space-y-1.5"><Label htmlFor="wp-grace">Grace days<Req /></Label><Input id="wp-grace" type="number" min="0" max="365" className="w-24" value={f.grace} onChange={(e) => setF({ ...f, grace: e.target.value })} data-testid="input-penalty-grace" /></div>
            <div className="space-y-1.5"><Label htmlFor="wp-time">Charge at<Req /></Label><Input id="wp-time" type="time" className="w-32" value={f.ptime} onChange={(e) => setF({ ...f, ptime: e.target.value })} data-testid="input-penalty-time" /></div>
            <div className="space-y-1.5"><Label htmlFor="wp-from">For bills due from<Req /></Label><Input id="wp-from" type="date" className="w-40" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} data-testid="input-penalty-from" /></div>
          </div>
          <p className="text-xs text-muted-foreground">Bills are due on the 1st of the month after the reading month. Grace runs from the 1st to the {ord(Number(f.grace || 0))}. At {f.ptime || "00:01"} on the {ord(Number(f.grace || 0) + 1)}, {f.pct || 0}% of what is still unpaid is charged{Number(f.daily) > 0 ? <>, then {f.daily}% more is added to the same invoice every day until the bill is paid</> : null}. The penalty invoice is emailed when it is first charged. After that the daily reminder gives the new total, or an SMS if reminders are off. Penalties never attract penalties. Penalties pause while a pasted payment is being checked; if the office rejects it, the skipped days are charged. Waiving a penalty stops further ones on that bill (cancel button in Bills).</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" data-testid="text-reminder-last">{logLoading ? "" : latest ? `Last reminders ${prettyDate(latest)}: ${latestRows.length} customer${latestRows.length === 1 ? "" : "s"}${latestRows.length ? ` (${latestRows.slice(0, 4).map((l) => `${l.customer} ${formatKES(l.balance)}`).join(", ")}${latestRows.length > 4 ? ", …" : ""})` : ""}.` : "No reminders sent yet."}</p>
        <Button disabled={!dirty || save.isPending || !f.time || !f.ptime || !f.from} onClick={() => save.mutate({ waterReminderTime: f.time, waterPenaltyTime: f.ptime, waterPenaltyPercent: Number(f.pct), waterPenaltyDailyPercent: Number(f.daily), waterPenaltyGraceDays: Number(f.grace), waterPenaltyFrom: f.from })} data-testid="button-save-reminders"><Save className="h-4 w-4 mr-1" />Save</Button>
      </div>
      {settings && !settings.smsEnabled && <p className="text-xs text-muted-foreground">SMS is turned off in Settings → SMS confirmations, so reminders will only be emailed.</p>}
    </Card>
  );
}

function TariffsTab() {
  const { toast } = useToast();
  const [edit, setEdit] = useState<Tariff | "new" | null>(null);
  const { data: tariffs = [] } = useQuery<Tariff[]>({ queryKey: ["/api/water-billing/tariffs"] });
  const { data: settings } = useQuery<any>({ queryKey: ["/api/water-billing/settings"] });
  const saveSettings = useMutation({
    mutationFn: async (patch: any) => (await apiRequest("PATCH", "/api/water-billing/settings", { waterBillSms: settings?.waterBillSms ?? 1, ...patch })).json(),
    onSuccess: (r) => { queryClient.setQueryData(["/api/water-billing/settings"], r); toast({ title: "Billing settings saved" }); },
    onError: (e) => toast({ title: "Couldn't save", description: errMsg(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (t: Tariff) => apiRequest("DELETE", `/api/water-billing/tariffs/${t.id}`),
    onSuccess: () => { invalidateAll(); toast({ title: "Tariff deleted" }); },
    onError: (e) => toast({ title: "Couldn't delete", description: errMsg(e), variant: "destructive" }),
  });
  const bandText = (t: Tariff) => { let from = 0; return t.bands.map((b) => { const s = b.upTo === null ? (from === 0 ? `KES ${b.rate}/m³` : `above ${from} m³: KES ${b.rate}`) : `${from}–${b.upTo} m³: KES ${b.rate}`; from = b.upTo ?? from; return s; }).join(" · "); };
  return (
    <div className="space-y-4">
      <WaitingChanges type="price_change" target="tariff" />
      <Card className="p-4 flex flex-wrap items-end gap-4">
        <div className="text-sm font-medium w-full sm:w-auto">Billing settings</div>
        <p className="text-sm text-muted-foreground" data-testid="text-water-due-rule">Bills are due on the 1st of the month after the reading month.</p>
        <label className="flex items-center gap-2 text-sm"><Switch checked={!!settings?.waterBillSms} onCheckedChange={(v) => saveSettings.mutate({ waterBillSms: v ? 1 : 0 })} data-testid="switch-water-sms" />SMS each bill to the customer</label>
        {settings && !settings.smsEnabled && <p className="text-xs text-muted-foreground w-full">SMS is turned off in Settings → SMS confirmations, so bills will only be emailed.</p>}
      </Card>
      <RemindersCard settings={settings} />
      <DisconnectCard settings={settings} />
      <DepositAccountsCard />
      <PhotoReadingCard settings={settings} />
      <div className="flex justify-end"><Button onClick={() => setEdit("new")} data-testid="button-new-tariff"><Plus className="h-4 w-4 mr-1" />Add tariff</Button></div>
      {tariffs.length === 0 ? <Card className="p-8 text-center text-sm text-muted-foreground">No tariffs yet. A tariff sets the price per m³ (optionally in bands), a monthly service charge and a minimum bill.</Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {tariffs.map((t) => (
            <Card key={t.id} className="p-4 space-y-2" data-testid={`card-tariff-${t.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div><div className="font-medium">{t.name}</div><div className="text-xs text-muted-foreground">{t.customers ?? 0} customer(s)</div></div>
                <div className="flex items-center gap-1">{!t.active && <Badge variant="outline">Inactive</Badge>}
                  <Button size="icon" variant="ghost" onClick={() => setEdit(t)} data-testid={`button-edit-tariff-${t.id}`}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => remove.mutate(t)} data-testid={`button-delete-tariff-${t.id}`}><Trash2 className="h-4 w-4" /></Button></div>
              </div>
              <div className="text-sm">{bandText(t)}</div>
              <div className="text-xs text-muted-foreground">Service charge {formatKES(t.serviceCharge)} / month · Minimum bill {formatKES(t.minimumCharge)} · prices include tax</div>
            </Card>
          ))}
        </div>
      )}
      {edit && <TariffDialog tariff={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function PhotoReadingCard({ settings }: { settings: any }) {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const canSet = may(me, "SYS019");
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  useEffect(() => { if (settings) { setProvider(settings.visionProvider || ""); setModel(settings.visionModel || ""); } }, [settings]);
  const save = useMutation({
    mutationFn: async (patch: any) => (await apiRequest("PATCH", "/api/water-billing/settings", patch)).json(),
    onSuccess: (r) => { queryClient.setQueryData(["/api/water-billing/settings"], r); setKey(""); toast({ title: r.visionReady ? "Photo reading is on" : "Photo reading saved", description: r.visionReady ? "Camera buttons now appear on the Readings tab." : undefined }); },
    onError: (e) => toast({ title: "Couldn't save", description: errMsg(e), variant: "destructive" }),
  });
  if (!settings) return null;
  return (
    <Card className="p-4 space-y-3" data-testid="card-photo-reading">
      <div className="flex flex-wrap items-center gap-2"><div className="text-sm font-medium">Photo reading (optional)</div>
        <Badge variant={settings.visionReady ? "secondary" : "outline"} data-testid="badge-vision-status">{settings.visionReady ? `On · ${settings.visionProvider === "gemini" ? "Google Gemini" : "OpenAI"} · key ${settings.visionKeyHint}` : "Off"}</Badge></div>
      <p className="text-xs text-muted-foreground">Lets staff photograph a meter: an AI reader picks out the meter number and reading, the meter number is matched to the registered customer, and staff confirm before saving. Typing readings always works without it. Each photo costs well under KES 1 on the provider's account.</p>
      {!canSet ? <p className="text-xs text-muted-foreground">You can see this but not change it.</p> : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5"><Label>Provider</Label>
            <Select value={provider || "none"} onValueChange={(v) => setProvider(v === "none" ? "" : v)}>
              <SelectTrigger className="w-44" data-testid="select-vision-provider"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">Off</SelectItem><SelectItem value="gemini">Google Gemini</SelectItem><SelectItem value="openai">OpenAI</SelectItem></SelectContent>
            </Select></div>
          <div className="space-y-1.5"><Label htmlFor="vision-key">API key</Label><Input id="vision-key" type="password" autoComplete="off" className="w-64" placeholder={settings.visionKeySet ? `Saved ${settings.visionKeyHint}` : "Paste the key"} value={key} onChange={(e) => setKey(e.target.value)} data-testid="input-vision-key" /></div>
          <div className="space-y-1.5"><Label htmlFor="vision-model">Model <span className="text-muted-foreground font-normal">(optional)</span></Label><Input id="vision-model" className="w-44" placeholder={provider === "openai" ? "gpt-4o-mini" : "gemini-3.5-flash"} value={model} onChange={(e) => setModel(e.target.value)} data-testid="input-vision-model" /></div>
          <Button disabled={save.isPending || (provider !== "" && !settings.visionKeySet && !key.trim())} onClick={() => save.mutate({ visionProvider: provider, visionModel: model, ...(key.trim() ? { visionApiKey: key.trim() } : {}) })} data-testid="button-save-vision">Save</Button>
          {settings.visionKeySet && <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ clearVisionKey: true, visionProvider: "" })}>Remove key</Button>}
        </div>
      )}
    </Card>
  );
}

function TariffDialog({ tariff, onClose }: { tariff: Tariff | null; onClose: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState(tariff?.name ?? "");
  const [bands, setBands] = useState<{ upTo: string; rate: string }[]>(tariff ? tariff.bands.map((b) => ({ upTo: b.upTo === null ? "" : String(b.upTo), rate: String(b.rate) })) : [{ upTo: "", rate: "" }]);
  const [service, setService] = useState(String(tariff?.serviceCharge ?? 0));
  const [minimum, setMinimum] = useState(String(tariff?.minimumCharge ?? 0));
  const [active, setActive] = useState(tariff ? !!tariff.active : true);
  const [notes, setNotes] = useState(tariff?.notes ?? "");
  const [test, setTest] = useState("10");
  const parsed = useMemo(() => ({ name, bands: bands.map((b, i) => ({ upTo: i === bands.length - 1 || b.upTo === "" ? null : Number(b.upTo), rate: Number(b.rate) })), serviceCharge: Number(service || 0), minimumCharge: Number(minimum || 0) }), [name, bands, service, minimum]);
  const err = !name.trim() ? "Enter a tariff name." : bands.some((b) => b.rate === "") ? "Enter a price per m³." : bands.slice(0, -1).some((b) => b.upTo === "") ? "Fill in \"Up to\" on every band except the last." : validateTariff(parsed);
  const sample = !err ? calcWaterCharge(Number(test || 0), parsed) : null;
  const save = useMutation({
    mutationFn: async () => (await apiRequest(tariff ? "PATCH" : "POST", tariff ? `/api/water-billing/tariffs/${tariff.id}` : "/api/water-billing/tariffs", { ...parsed, active: active ? 1 : 0, notes: notes || null })).json(),
    onSuccess: () => { invalidateAll(); toast({ title: tariff ? "Tariff updated" : "Tariff added", description: tariff ? "New prices apply to bills raised from now on." : undefined }); onClose(); },
    onError: (e) => toast({ title: "Couldn't save", description: errMsg(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{tariff ? "Edit tariff" : "New tariff"}</DialogTitle><DialogDescription>Prices are in KES per m³ and include tax (Settings → Taxes, water).</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="tf-name">Name<Req /></Label><Input id="tf-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Domestic" data-testid="input-tariff-name" /></div>
          <div className="space-y-2">
            <Label>{bands.length === 1 ? "Price per m³" : "Price bands"}<Req /></Label>
            {bands.map((b, i) => {
              const last = i === bands.length - 1;
              const from = i === 0 ? 0 : Number(bands[i - 1].upTo || 0);
              return (
                <div key={i} className="flex items-end gap-2">
                  {last ? (
                    <div className="space-y-1 w-28"><span className="text-xs text-muted-foreground">Units</span><div className="h-9 flex items-center text-sm" data-testid={`text-band-range-${i}`}>{bands.length === 1 ? "All units" : `Above ${from} m³`}</div></div>
                  ) : (
                    <div className="space-y-1"><span className="text-xs text-muted-foreground">{i === 0 ? "First (m³)" : `${from} m³ up to`}</span><Input type="number" min="0" className="w-28" value={b.upTo} onChange={(e) => setBands((x) => x.map((y, j) => (j === i ? { ...y, upTo: e.target.value } : y)))} data-testid={`input-band-upto-${i}`} /></div>
                  )}
                  <div className="space-y-1"><span className="text-xs text-muted-foreground">KES per m³</span><Input type="number" min="0" step="0.01" className="w-28" value={b.rate} onChange={(e) => setBands((x) => x.map((y, j) => (j === i ? { ...y, rate: e.target.value } : y)))} data-testid={`input-band-rate-${i}`} /></div>
                  {bands.length > 1 && <Button size="icon" variant="ghost" onClick={() => setBands((x) => x.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}
                </div>
              );
            })}
            <Button variant="outline" size="sm" onClick={() => setBands((x) => [...x, { upTo: "", rate: "" }])} data-testid="button-add-band"><Plus className="h-4 w-4 mr-1" />{bands.length === 1 ? "Add a higher price band" : "Add band"}</Button>
            <p className="text-xs text-muted-foreground">{bands.length === 1 ? "One price for every m³. Add a band only if heavier use is charged at a different price." : "The last band always covers everything above the band before it."}</p>
            {err && <p className="text-sm text-destructive" data-testid="text-tariff-form-error">{err}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="tf-svc">Monthly service charge</Label><Input id="tf-svc" type="number" min="0" value={service} onChange={(e) => setService(e.target.value)} data-testid="input-tariff-service" /></div>
            <div className="space-y-1.5"><Label htmlFor="tf-min">Minimum monthly bill</Label><Input id="tf-min" type="number" min="0" value={minimum} onChange={(e) => setMinimum(e.target.value)} data-testid="input-tariff-minimum" /></div>
          </div>
          <label className="flex items-center gap-2 text-sm"><Switch checked={active} onCheckedChange={setActive} />Active (can be given to customers)</label>
          <div className="space-y-1.5"><Label htmlFor="tf-notes">Notes</Label><Textarea id="tf-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          <div className="rounded-md bg-muted p-3 text-sm space-y-1">
            <div className="flex items-center gap-2"><span>Try it: a customer using</span><Input type="number" className="w-20 h-8" value={test} onChange={(e) => setTest(e.target.value)} data-testid="input-tariff-test" /><span>m³ pays</span></div>
            {err ? <p className="text-destructive text-xs" data-testid="text-tariff-error">{err}</p> : sample && (
              <div className="tabular-nums" data-testid="text-tariff-sample">
                {sample.lines.map((l, i) => <div key={i} className="flex justify-between text-xs"><span>{l.label}: {l.units} × {l.rate}</span><span>{formatKES(l.amount)}</span></div>)}
                {sample.serviceCharge > 0 && <div className="flex justify-between text-xs"><span>Service charge</span><span>{formatKES(sample.serviceCharge)}</span></div>}
                {sample.minimumTopUp > 0 && <div className="flex justify-between text-xs"><span>Minimum bill adjustment</span><span>{formatKES(sample.minimumTopUp)}</span></div>}
                <div className="flex justify-between font-semibold pt-1"><span>Total</span><span>{formatKES(sample.total)}</span></div>
              </div>
            )}
          </div>
        </div>
        {err && <p className="text-sm text-destructive text-right">{err}</p>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!!err || save.isPending} onClick={() => save.mutate()} data-testid="button-save-tariff">{save.isPending ? "Saving…" : "Save tariff"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Deposits ---------------- */
type DepositRow = { id: number; amount: number; paid_on: string; payment_method: string; payment_reference: string | null; void_reference: string | null; bank_name: string | null; entry_number: string | null; reversal_number: string | null; status: string; cancel_reason: string | null; recorded_by: string | null; document_id: number | null };
const METHOD_LABEL: Record<string, string> = { mpesa: "M-Pesa", cash: "Cash", card: "Card", bank_transfer: "Bank transfer" };
const DEPOSIT_METHOD_LABEL: Record<string, string> = { ...METHOD_LABEL, applied: "Applied to unpaid bills" };

/** "Deposit Ksh 1,500 · paid" when receipted and in Finance; "not receipted" when only typed in by hand; "No deposit yet" otherwise. */
function DepositStatus({ c }: { c: Customer }) {
  const total = c.depositAmount || 0, posted = c.depositPosted ?? 0;
  const paid = posted > 0.5 && total - posted < 0.5;
  return (
    <div className={`text-xs font-normal whitespace-nowrap ${paid ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}`} data-testid={`text-deposit-${c.id}`}>
      {(c.depositToReinstate ?? 0) > 0.5 ? <span className="text-destructive" data-testid={`text-reinstate-${c.id}`}>Deposit to reinstate {formatKES(c.depositToReinstate!)}</span> : total < 0.5 ? "No deposit yet" : paid ? <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />Deposit {formatKES(total)} paid</span> : `Deposit ${formatKES(total)} · not receipted`}
    </div>
  );
}

function DepositDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const { data, isLoading } = useQuery<{ deposits: DepositRow[]; posted: number; total: number; handEntered: number }>({ queryKey: [`/api/water-billing/customers/${customer.id}/deposits`] });
  const { data: acc } = useQuery<{ liabilities: any[]; banks: any[]; depositAccountId: number | null; depositBankAccountId: number | null }>({ queryKey: ["/api/water-billing/deposit-accounts"] });
  const [f, setF] = useState({ amount: "", paymentMethod: "mpesa", paymentReference: "", paidOn: todayISO(), bankAccountId: "" });
  const [replaces, setReplaces] = useState(false);
  const [another, setAnother] = useState(false);
  const [sms, setSms] = useState("");
  const [smsAccount, setSmsAccount] = useState<string | null>(null);
  const [cancel, setCancel] = useState<DepositRow | null>(null);
  const [reason, setReason] = useState("");
  // The SMS names the receiving account (e.g. "***9914"): pick that bank once the list has loaded.
  useEffect(() => { const b = acc && bankFromSmsAccount(acc.banks ?? [], smsAccount); if (b) setF((x) => ({ ...x, bankAccountId: String(b.id) })); }, [acc, smsAccount]);
  useEffect(() => { if (acc && !f.bankAccountId && acc.depositBankAccountId) setF((x) => ({ ...x, bankAccountId: String(acc.depositBankAccountId) })); }, [acc]);
  const refresh = () => { queryClient.invalidateQueries({ queryKey: [`/api/water-billing/customers/${customer.id}/deposits`] }); queryClient.invalidateQueries({ queryKey: ["/api/water-billing/customers"] }); queryClient.invalidateQueries({ queryKey: ["/api/documents"] }); };
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/water-billing/customers/${customer.id}/deposits`, {
      amount: Number(f.amount), paymentMethod: f.paymentMethod, paymentReference: f.paymentReference.trim() || null, paidOn: f.paidOn,
      bankAccountId: f.bankAccountId ? Number(f.bankAccountId) : null, replacesHandEntered: replaces })).json(),
    onSuccess: (r: any) => {
      refresh();
      toast({ title: `Deposit ${formatKES(r.amount)} recorded`, description: `Receipt ${r.receiptNo} · journal ${r.entryNumber} · SMS ${r.sms} · email ${r.email ?? "—"}. Total deposit held ${formatKES(r.total)}.` });
      setF((x) => ({ ...x, amount: "", paymentReference: "" })); setReplaces(false); setSms(""); setSmsAccount(null); setAnother(false);
    },
    onError: (e) => toast({ title: "Couldn't record the deposit", description: errMsg(e), variant: "destructive" }),
  });
  const doCancel = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/water-billing/deposits/${cancel!.id}/cancel`, { reason }),
    onSuccess: () => { refresh(); toast({ title: "Deposit cancelled", description: "The journal was reversed and the reference can be used again." }); setCancel(null); setReason(""); },
    onError: (e) => toast({ title: "Couldn't cancel", description: errMsg(e), variant: "destructive" }),
  });
  const notSetUp = acc && !acc.depositAccountId;
  const set = (k: keyof typeof f) => (e: any) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const valid = Number(f.amount) > 0 && !!f.bankAccountId && (f.paymentMethod !== "mpesa" || f.paymentReference.trim().length > 0);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Water deposit — {customer.name} ({customer.accountNo})</DialogTitle>
          <DialogDescription>Money held for the customer, not income: it goes into the chosen bank account and the deposits held account in Finance. The customer gets a receipt by SMS{customer.email ? " and email" : ""}.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-3 gap-3 text-sm">
          <Card className="p-3"><div className="text-xs text-muted-foreground">Total deposit held</div><div className="font-semibold tabular-nums" data-testid="text-deposit-total">{data ? formatKES(data.total) : "…"}</div></Card>
          <Card className="p-3"><div className="text-xs text-muted-foreground">Receipted &amp; in Finance</div><div className="font-semibold tabular-nums" data-testid="text-deposit-posted">{data ? formatKES(data.posted) : "…"}</div></Card>
          <Card className="p-3"><div className="text-xs text-muted-foreground">Typed in by hand only</div><div className="font-semibold tabular-nums" data-testid="text-deposit-hand">{data ? formatKES(data.handEntered) : "…"}</div></Card>
        </div>
        {data && !notSetUp && data.posted > 0.5 && data.handEntered < 0.5 && !another ? (
          <div className="rounded-md border border-emerald-600/30 bg-emerald-600/5 p-3 flex flex-wrap items-center justify-between gap-3" data-testid="box-deposit-paid">
            <div className="text-sm">
              <div className="font-medium flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />Deposit paid — {formatKES(data.posted)}</div>
              <div className="text-muted-foreground text-xs mt-0.5">{data.deposits.filter((d) => d.status === "posted").map((d) => `${formatKES(d.amount)} on ${d.paid_on}${d.payment_reference ? ` (${d.payment_reference})` : ""}`).join(" · ")}. Receipted and posted to Finance — nothing more to record.</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => setAnother(true)} data-testid="button-deposit-another">Record another deposit</Button>
          </div>
        ) : notSetUp ? (
          <p className="text-sm text-destructive" data-testid="text-deposit-not-setup">Choose the deposits held account first: Water sales → Metered → Tariffs → Deposits{me?.isAdmin ? "" : " (an admin must do this)"}.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 border rounded-md p-3">
            <div className="sm:col-span-2"><PaymentSmsPaste value={sms} onChange={setSms} testId="deposit-sms" onRead={(d) => {
              setSmsAccount(d.account);
              setF((x) => ({ ...x, ...(d.amount != null ? { amount: String(d.amount) } : {}), ...(d.code ? { paymentReference: d.code, paymentMethod: "mpesa" } : {}),
                ...(d.paidOn && d.paidOn <= todayISO() ? { paidOn: d.paidOn } : {}) }));
            }} /></div>
            <div className="space-y-1.5"><Label htmlFor="dep-amt">Amount received (KES)<Req /></Label><Input id="dep-amt" type="number" min="0" value={f.amount} onChange={set("amount")} data-testid="input-deposit-amount" /></div>
            <div className="space-y-1.5"><Label>How they paid<Req /></Label>
              <Select value={f.paymentMethod} onValueChange={set("paymentMethod")}><SelectTrigger data-testid="select-deposit-method"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(METHOD_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="dep-ref">{f.paymentMethod === "mpesa" ? "M-Pesa code" : "Reference (optional)"}{f.paymentMethod === "mpesa" && <Req />}</Label><Input id="dep-ref" value={f.paymentReference} onChange={set("paymentReference")} className="uppercase" data-testid="input-deposit-reference" /></div>
            <div className="space-y-1.5"><Label htmlFor="dep-date">Date paid<Req /></Label><Input id="dep-date" type="date" max={todayISO()} value={f.paidOn} onChange={set("paidOn")} data-testid="input-deposit-date" /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Paid into<Req /></Label>
              <Select value={f.bankAccountId} onValueChange={set("bankAccountId")}><SelectTrigger data-testid="select-deposit-bank"><SelectValue placeholder="Choose bank / cash account" /></SelectTrigger>
                <SelectContent>{(acc?.banks ?? []).map((b: any) => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}</SelectContent></Select></div>
            {(data?.handEntered ?? 0) > 0.5 && (
              <label className="flex items-start gap-2 text-sm sm:col-span-2"><Checkbox checked={replaces} onCheckedChange={(v) => setReplaces(!!v)} data-testid="checkbox-deposit-replaces" />
                <span>This payment is the {formatKES(data!.handEntered)} already typed in by hand — replace that figure instead of adding to it.</span></label>
            )}
            <div className="sm:col-span-2 flex justify-end"><Button disabled={!valid || save.isPending} onClick={() => save.mutate()} data-testid="button-save-deposit">{save.isPending ? "Recording…" : "Record deposit"}</Button></div>
          </div>
        )}
        <div>
          <div className="text-sm font-medium mb-2">Deposits recorded</div>
          {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !data?.deposits.length ? <p className="text-sm text-muted-foreground">None yet.</p> : (
            <div className="overflow-x-auto"><Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Paid by</TableHead><TableHead className="hidden sm:table-cell">Finance</TableHead><TableHead className="text-right"></TableHead></TableRow></TableHeader>
              <TableBody>{data.deposits.map((d) => (
                <TableRow key={d.id} data-testid={`row-deposit-${d.id}`}>
                  <TableCell className="text-sm whitespace-nowrap">{d.paid_on}<div className="text-xs text-muted-foreground">{customer.accountNo}-D{d.id}</div></TableCell>
                  <TableCell className={`text-right tabular-nums text-sm ${d.status === "cancelled" ? "line-through text-muted-foreground" : ""}`}>{formatKES(d.amount)}</TableCell>
                  <TableCell className="text-sm">{d.amount < 0 && d.payment_method !== "applied" ? "Refund, " : ""}{DEPOSIT_METHOD_LABEL[d.payment_method] ?? d.payment_method}{(d.payment_reference || d.void_reference) ? ` · ${d.payment_reference || d.void_reference}` : ""}<div className="text-xs text-muted-foreground">{d.bank_name}</div></TableCell>
                  <TableCell className="hidden sm:table-cell text-xs">{d.entry_number}{d.status === "cancelled" ? <div className="text-muted-foreground">Cancelled{d.reversal_number ? ` (${d.reversal_number})` : ""}: {d.cancel_reason}</div> : null}</TableCell>
                  <TableCell className="text-right">{d.status === "posted" && d.payment_method !== "applied" && <Button size="sm" variant="ghost" onClick={() => setCancel(d)} data-testid={`button-cancel-deposit-${d.id}`}><Ban className="h-4 w-4 mr-1" />Cancel</Button>}</TableCell>
                </TableRow>))}</TableBody>
            </Table></div>
          )}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
        <Dialog open={!!cancel} onOpenChange={(o) => { if (!o) { setCancel(null); setReason(""); } }}>
          <DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Cancel deposit {cancel ? formatKES(cancel.amount) : ""}?</DialogTitle>
            <DialogDescription>Only for a deposit entered by mistake. The Finance entry is reversed today and the payment reference can be used again.</DialogDescription></DialogHeader>
            <div className="space-y-1.5"><Label htmlFor="dep-reason">Reason<Req /></Label><Textarea id="dep-reason" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-cancel-deposit-reason" /></div>
            <DialogFooter><Button variant="outline" onClick={() => setCancel(null)}>Keep</Button><Button variant="destructive" disabled={reason.trim().length < 3 || doCancel.isPending} onClick={() => doCancel.mutate()} data-testid="button-confirm-cancel-deposit">Cancel deposit</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

function DepositAccountsCard() {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const { data } = useQuery<{ liabilities: any[]; banks: any[]; depositAccountId: number | null; depositBankAccountId: number | null }>({ queryKey: ["/api/water-billing/deposit-accounts"] });
  const save = useMutation({
    mutationFn: async (patch: any) => apiRequest("PATCH", "/api/water-billing/deposit-accounts", patch),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/water-billing/deposit-accounts"] }); toast({ title: "Deposit accounts saved" }); },
    onError: (e) => toast({ title: "Couldn't save", description: errMsg(e), variant: "destructive" }),
  });
  if (!data) return null;
  return (
    <Card className="p-4 flex flex-wrap items-end gap-4" data-testid="card-deposit-accounts">
      <div className="w-full"><div className="text-sm font-medium">Deposits</div><p className="text-xs text-muted-foreground">Where customer meter deposits post in Finance. Deposits are held for the customer, so they go to a liability account, not income.</p></div>
      <div className="space-y-1.5 min-w-[16rem]"><Label>Deposits held account (liability)</Label>
        <Select disabled={!may(me, "SYS019")} value={data.depositAccountId ? String(data.depositAccountId) : ""} onValueChange={(v) => save.mutate({ depositAccountId: Number(v) })}>
          <SelectTrigger data-testid="select-deposit-liability"><SelectValue placeholder="Choose account" /></SelectTrigger>
          <SelectContent>{data.liabilities.map((a: any) => <SelectItem key={a.id} value={String(a.id)}>{a.code} · {a.name}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1.5 min-w-[14rem]"><Label>Usually paid into</Label>
        <Select disabled={!may(me, "SYS019")} value={data.depositBankAccountId ? String(data.depositBankAccountId) : ""} onValueChange={(v) => save.mutate({ depositBankAccountId: Number(v) })}>
          <SelectTrigger data-testid="select-deposit-default-bank"><SelectValue placeholder="Choose bank / cash account" /></SelectTrigger>
          <SelectContent>{data.banks.map((b: any) => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}</SelectContent></Select></div>
      {!may(me, "SYS019") && <p className="text-xs text-muted-foreground w-full">You can see these but not change them.</p>}
      {data.liabilities.length === 0 && <p className="text-xs text-destructive w-full">No liability accounts yet. Add one in Finance &amp; Accounting → Chart of Accounts (e.g. 2150 Deposits).</p>}
    </Card>
  );
}

export type Check = { key: string; label: string; ok: boolean; block?: boolean; detail: string };
export function CheckList({ checks, testId }: { checks: Check[]; testId?: string }) {
  return (
    <ul className="space-y-1 text-sm" data-testid={testId}>
      {checks.map((c) => (
        <li key={c.key} className="flex items-start gap-2">
          {c.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" /> : c.block ? <XCircle className="h-4 w-4 mt-0.5 shrink-0 text-destructive" /> : <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />}
          <span><span className="font-medium">{c.label}</span> <span className="text-muted-foreground">· {c.detail}</span></span>
        </li>
      ))}
    </ul>
  );
}

/** How a payment is applied: pending bills first, then the deposit still to reinstate, then the rest as an advance. */
function paymentSplit(amount: number, balance: number, deposit: number) {
  const bills = Math.min(Math.max(0, amount), Math.max(0, balance)), dep = Math.min(amount - bills, Math.max(0, deposit)), adv = Math.max(0, amount - bills - dep);
  return [bills > 0.004 && `${formatKES(bills)} to bills`, dep > 0.004 && `${formatKES(dep)} to deposit`, adv > 0.004 && `${formatKES(adv)} advance`].filter(Boolean).join(" · ");
}
const postedText = (r: any) => [r.amount - (r.advance ?? 0) > 0.004 && `${formatKES(r.amount - (r.advance ?? 0))} to bills`, r.depositAmount > 0.004 && `${formatKES(r.depositAmount)} to deposit`, r.advance > 0.004 && `${formatKES(r.advance)} advance`].filter(Boolean).join(" · ");
type PaymentClaim = { id: number; customerId: number; customerName: string; accountNo: string; message: string; reference: string; amount: number; paidAt: number | null; payerName: string | null; status: string; submittedBy: string; submittedAt: number; balance: number; depositToReinstate?: number; checks: Check[] };
/** Office: paste a customer's M-Pesa or bank message; it is checked and posted straight away (oldest bill first). */
function PastePaymentCard() {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [find, setFind] = useState("");
  const [sms, setSms] = useState("");
  const [amount, setAmount] = useState("");
  const [check, setCheck] = useState<{ code: string | null; amount: number | null; balance: number | null; depositToReinstate?: number; method: string; checks: any[]; blocked: boolean } | null>(null);
  const { data: customers = [] } = useQuery<Customer[]>({ queryKey: ["/api/water-billing/customers"] });
  const list = [...customers].sort((a, b) => a.name.localeCompare(b.name)).filter((c) => !find || `${c.name} ${c.accountNo} ${c.meterNumber ?? ""} ${c.location ?? ""}`.toLowerCase().includes(find.toLowerCase()));
  const chosen = customers.find((c) => String(c.id) === customerId);
  useEffect(() => {
    if (!sms.trim()) { setCheck(null); return; }
    const t = setTimeout(async () => {
      try {
        const r = await (await apiRequest("POST", "/api/water-billing/payment-message/check", { customerId: Number(customerId) || null, message: sms })).json();
        setCheck(r);
        if (r.amount != null) setAmount(String(r.amount));
      } catch { setCheck(null); }
    }, 400);
    return () => clearTimeout(t);
  }, [sms, customerId]);
  const reset = () => { setSms(""); setCheck(null); setAmount(""); };
  const post = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/water-billing/payment-message/post", { customerId: Number(customerId), message: sms, amount: Number(amount) })).json(),
    onSuccess: (r: any) => { invalidateAll(); queryClient.invalidateQueries({ queryKey: ["/api/water-billing/payment-claims"] }); toast({ title: "Payment posted", description: `${r.reference} for ${chosen?.name}: ${postedText(r)}. ${r.balance > 0.5 ? `Balance ${formatKES(r.balance)}.` : r.balance < -0.5 ? `Credit ${formatKES(-r.balance)}.` : "Account fully paid."} Receipt sent.` }); reset(); },
    onError: (e) => toast({ title: "Couldn't post", description: errMsg(e), variant: "destructive" }),
  });
  const amt = Number(amount);
  const bal = Math.max(0, check?.balance ?? 0), dep = check?.depositToReinstate ?? 0;
  const over = check?.amount != null && amt > check.amount + 0.5;
  return (
    <Card className="p-4 space-y-3" data-testid="card-paste-payment">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><div className="text-sm font-medium flex items-center gap-2"><Smartphone className="h-4 w-4" />Paste a payment message</div>
          <p className="text-xs text-muted-foreground mt-0.5">Paste a customer's M-Pesa or bank message. It is checked, then posted to their oldest bills first and a receipt is sent.</p></div>
        <Button size="sm" variant={open ? "ghost" : "outline"} onClick={() => setOpen(!open)} data-testid="button-toggle-paste-payment">{open ? "Close" : "Paste message"}</Button>
      </div>
      {open && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="pp-find">Find customer</Label><Input id="pp-find" placeholder="Name, account or meter no." value={find} onChange={(e) => setFind(e.target.value)} data-testid="input-paste-find" /></div>
          <div className="space-y-1.5"><Label>Customer<Req /></Label>
            <Select value={customerId} onValueChange={setCustomerId}><SelectTrigger data-testid="select-paste-customer"><SelectValue placeholder="Choose customer" /></SelectTrigger>
              <SelectContent>{list.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name} · {c.accountNo}</SelectItem>)}{list.length === 0 && <div className="px-2 py-1.5 text-sm text-muted-foreground">No match</div>}</SelectContent></Select></div>
        </div>
        {chosen && <p className="text-xs text-muted-foreground -mt-1" data-testid="text-paste-balance">{[chosen.accountNo, chosen.meterNumber && `Meter ${chosen.meterNumber}`, `Balance ${formatKES(chosen.balance)}`].filter(Boolean).join(" · ")}</p>}
        <PaymentSmsPaste value={sms} onChange={setSms} onRead={() => {}} testId="paste-payment-sms" />
        {check && <div className="rounded-md border p-3 space-y-2"><div className="text-sm font-medium">Checks</div><CheckList checks={check.checks} testId="list-paste-checks" /></div>}
        {check && !check.blocked && <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1.5"><Label htmlFor="pp-amount">Amount to post (KES)<Req /></Label><Input id="pp-amount" type="number" inputMode="decimal" className="w-40" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-paste-amount" />
            {over && <p className="text-xs text-destructive">More than the message amount of {formatKES(check.amount!)}.</p>}
            {!over && amt > 0 && check.balance != null && <p className="text-xs text-muted-foreground" data-testid="text-paste-split">{paymentSplit(amt, bal, dep)}</p>}</div>
          <Button disabled={!customerId || !(amt > 0) || over || post.isPending} onClick={() => post.mutate()} data-testid="button-paste-post"><CheckCircle2 className="h-4 w-4 mr-1" />{post.isPending ? "Posting…" : `Post ${amt > 0 ? formatKES(amt) : "payment"}`}</Button>
        </div>}
      </>}
    </Card>
  );
}

/** M-Pesa messages pasted by meter readers. The office confirms (posts the payment) or rejects; reminders pause meanwhile. */
function PaymentClaimsCard() {
  const { toast } = useToast();
  const { data: claims = [] } = useQuery<PaymentClaim[]>({ queryKey: ["/api/water-billing/payment-claims", "pending"], queryFn: async () => (await apiRequest("GET", "/api/water-billing/payment-claims?status=pending")).json(), refetchInterval: 60000 });
  const [confirm, setConfirm] = useState<PaymentClaim | null>(null);
  const [reject, setReject] = useState<PaymentClaim | null>(null);
  const [amount, setAmount] = useState(""); const [reason, setReason] = useState("");
  const refresh = () => { invalidateAll(); queryClient.invalidateQueries({ queryKey: ["/api/water-billing/payment-claims"] }); };
  const doConfirm = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/water-billing/payment-claims/${confirm!.id}/confirm`, { amount: Number(amount) })).json(),
    onSuccess: (r: any) => { refresh(); toast({ title: "Payment posted", description: `${postedText(r)}. ${r.balance > 0.5 ? `Balance ${formatKES(r.balance)}.` : r.balance < -0.5 ? `Credit ${formatKES(-r.balance)}.` : "Account fully paid."} Receipt sent.` }); setConfirm(null); },
    onError: (e) => toast({ title: "Couldn't post", description: errMsg(e), variant: "destructive" }),
  });
  const doReject = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/water-billing/payment-claims/${reject!.id}/reject`, { reason })).json(),
    onSuccess: () => { refresh(); toast({ title: "Payment rejected", description: "Reminders to this customer resume." }); setReject(null); setReason(""); },
    onError: (e) => toast({ title: "Couldn't reject", description: errMsg(e), variant: "destructive" }),
  });
  if (!claims.length) return (
    <Card className="p-4" data-testid="card-payment-claims">
      <div className="text-sm font-medium flex items-center gap-2"><Smartphone className="h-4 w-4" />Payments to check (0)</div>
      <p className="text-xs text-muted-foreground mt-0.5" data-testid="text-no-payment-claims">Nothing waiting. M-Pesa and bank messages pasted by meter readers appear here for you to confirm or reject.</p>
    </Card>
  );
  return (
    <Card className="p-4 space-y-3 border-amber-500/50" data-testid="card-payment-claims">
      <div><div className="text-sm font-medium flex items-center gap-2"><Smartphone className="h-4 w-4" />Payments to check ({claims.length})</div>
        <p className="text-xs text-muted-foreground mt-0.5">M-Pesa and bank messages pasted by meter readers. Check each against your M-Pesa / bank statement, then confirm to post it. Reminders and penalties for these customers are paused until you decide.</p></div>
      {claims.map((c) => {
        const warn = c.checks.filter((x) => !x.ok).length;
        return (
          <div key={c.id} className="rounded-md border p-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] md:items-start" data-testid={`row-payment-claim-${c.id}`}>
            <div className="min-w-0 text-sm">
              <div className="font-medium truncate">{c.customerName} <span className="text-xs text-muted-foreground font-normal">{c.accountNo}</span></div>
              <div><span className="font-medium">{formatKES(c.amount)}</span> · {c.reference}</div>
              <div className="text-xs text-muted-foreground">Balance {formatKES(c.balance)}{(c.depositToReinstate ?? 0) > 0.5 ? ` · deposit to reinstate ${formatKES(c.depositToReinstate!)}` : ""} · pasted by {c.submittedBy}, {new Date(c.submittedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
              <Badge variant={warn ? "default" : "secondary"} className="mt-1">{warn ? `${warn} check${warn === 1 ? "" : "s"} need attention` : "All checks passed"}</Badge>
            </div>
            <div className="space-y-2 min-w-0"><CheckList checks={c.checks} testId={`list-payment-claim-checks-${c.id}`} />
              <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Pasted message</summary><p className="mt-1 whitespace-pre-wrap break-words">{c.message}</p></details></div>
            <div className="flex gap-2 md:flex-col">
              <Button size="sm" onClick={() => { setConfirm(c); setAmount(String(c.amount)); }} data-testid={`button-confirm-claim-${c.id}`}><CheckCircle2 className="h-4 w-4 mr-1" />Confirm &amp; post</Button>
              <Button size="sm" variant="outline" onClick={() => { setReject(c); setReason(""); }} data-testid={`button-reject-claim-${c.id}`}><XCircle className="h-4 w-4 mr-1" />Reject</Button>
            </div>
          </div>
        );
      })}
      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Post {confirm?.reference}?</DialogTitle>
            <DialogDescription>Only confirm once you have seen this payment on the M-Pesa or bank statement. It clears {confirm?.customerName}'s pending bills first, then any deposit to reinstate; the rest is kept as an advance. A receipt is sent.</DialogDescription></DialogHeader>
          <div className="space-y-1.5"><Label htmlFor="pc-amount">Amount to post (KES)<Req /></Label><Input id="pc-amount" type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-claim-amount" />
            {confirm && (Number(amount) > confirm.amount + 0.5 ? <p className="text-xs text-destructive">More than the message amount of {formatKES(confirm.amount)}.</p>
              : Number(amount) > 0 && <p className="text-xs text-muted-foreground" data-testid="text-claim-split">{paymentSplit(Number(amount), confirm.balance, confirm.depositToReinstate ?? 0)}</p>)}</div>
          <DialogFooter><Button variant="outline" onClick={() => setConfirm(null)}>Back</Button><Button disabled={!(Number(amount) > 0) || (!!confirm && Number(amount) > confirm.amount + 0.5) || doConfirm.isPending} onClick={() => doConfirm.mutate()} data-testid="button-confirm-claim-post">{doConfirm.isPending ? "Posting…" : "Confirm & post"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!reject} onOpenChange={(o) => !o && setReject(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Reject {reject?.reference}?</DialogTitle>
            <DialogDescription>Nothing is posted and payment reminders to {reject?.customerName} resume. {reject?.submittedBy} is told why.</DialogDescription></DialogHeader>
          <div className="space-y-1.5"><Label htmlFor="pc-reason">Reason<Req /></Label><Textarea id="pc-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Not on the M-Pesa statement" data-testid="input-claim-reject-reason" /></div>
          <DialogFooter><Button variant="outline" onClick={() => setReject(null)}>Back</Button><Button variant="destructive" disabled={reason.trim().length < 3 || doReject.isPending} onClick={() => doReject.mutate()} data-testid="button-confirm-claim-reject">Reject</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
