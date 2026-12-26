// Take a payment for a shop sale or online order, and the receipt buttons shown afterwards.
import { Req } from "@/components/required";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Banknote, BedDouble, CreditCard, FileText, Loader2, MessageCircle, Printer, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PaymentSmsPaste } from "@/components/payment-sms-paste";
import { useCurrentUser } from "@/hooks/use-auth";
import { buildDocumentPdfUrl, buildWhatsAppLink } from "@/lib/whatsapp";
import { kes, printReceipt, type TillSetup } from "@/lib/shop";
import type { ShopOrder } from "@shared/shop";

export type Payment = { paymentMethod: string; paymentReference?: string; smsAmount?: number | null; tendered?: string; bookingId?: number | null; customerName?: string; phone?: string };
type GuestRow = { bookingId: number; name: string; room: string };
const METHODS = [{ id: "cash", label: "Cash", icon: Banknote }, { id: "mpesa", label: "M-Pesa", icon: Smartphone }, { id: "card", label: "Card", icon: CreditCard }, { id: "room", label: "Charge to room", icon: BedDouble }];
const notes = (total: number) => Array.from(new Set([total, ...[50, 100, 200, 500, 1000].map((n) => Math.ceil(total / n) * n)])).sort((a, b) => a - b).slice(0, 4);

/** `order`: an online order being paid; its guest is already known. Otherwise a till sale. */
export function PaymentDialog({ total, order, allowRoom, busy, onPay, onClose }: { total: number; order?: ShopOrder; allowRoom: boolean; busy: boolean; onPay: (p: Payment) => void; onClose: () => void }) {
  const [method, setMethod] = useState("cash");
  const [tendered, setTendered] = useState("");
  const [ref, setRef] = useState("");
  const [sms, setSms] = useState("");
  const [smsAmount, setSmsAmount] = useState<number | null>(null);
  const [booking, setBooking] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const { data: guests = [] } = useQuery<GuestRow[]>({ queryKey: ["/api/shop/guests"], enabled: !order });
  const roomOk = allowRoom && (order ? !!order.bookingId : true);
  const given = tendered === "" ? total : Number(tendered) || 0;
  const short = method === "cash" && given < total, smsShort = method === "mpesa" && smsAmount != null && smsAmount + 0.5 < total;
  const ready = !short && !smsShort && (method === "cash" || (method === "room" ? !!order || !!booking : ref.trim().length >= 4));
  const pay = () => onPay({
    paymentMethod: method, ...(method === "mpesa" || method === "card" ? { paymentReference: ref } : {}), ...(method === "mpesa" ? { smsAmount } : {}), ...(method === "cash" && tendered ? { tendered } : {}),
    ...(order ? {} : { bookingId: booking && booking !== "none" ? Number(booking) : null, customerName: name, phone }),
  });
  const guestList = (optional: boolean) => (
    <div className="space-y-1.5"><Label htmlFor="pay-guest">{optional ? "Hotel guest (optional)" : "Guest and room"}</Label>
      <Select value={booking} onValueChange={setBooking}><SelectTrigger id="pay-guest" data-testid="select-shop-guest"><SelectValue placeholder={optional ? "Walk-in customer" : guests.length ? "Choose the room" : "No guests are checked in"} /></SelectTrigger>
        <SelectContent>{optional && <SelectItem value="none">Walk-in customer</SelectItem>}{guests.map((g) => <SelectItem key={g.bookingId} value={String(g.bookingId)}>{g.room} · {g.name}</SelectItem>)}</SelectContent></Select></div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Take payment: <span data-testid="text-pay-total">{kes(total)}</span></DialogTitle><DialogDescription>{order ? `${order.orderNo} · ${order.customerName ?? ""}` : "Choose how the customer is paying."}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {METHODS.filter((m) => m.id !== "room" || roomOk).map((m) => (
            <Button key={m.id} type="button" variant={method === m.id ? "default" : "outline"} aria-pressed={method === m.id} className="h-16 flex-col gap-1 whitespace-normal px-1 text-xs" onClick={() => { setMethod(m.id); setRef(""); if (m.id === "room" && booking === "none") setBooking(""); }} data-testid={`button-pay-${m.id}`}><m.icon className="h-5 w-5" />{m.label}</Button>
          ))}
        </div>
        {method === "cash" && (
          <div className="space-y-2">
            <Label htmlFor="pay-given">Cash given (leave empty if exact)</Label>
            <Input id="pay-given" type="number" inputMode="decimal" min={0} value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={String(total)} className="h-11 text-base" data-testid="input-tendered" />
            <div className="flex flex-wrap gap-2">{notes(total).map((n) => <Button key={n} type="button" size="sm" variant="secondary" onClick={() => setTendered(String(n))}>{kes(n)}</Button>)}</div>
            <p className={`text-sm font-medium ${short ? "text-destructive" : ""}`} data-testid="text-change">{short ? `${kes(total - given)} short` : `Change: ${kes(given - total)}`}</p>
          </div>
        )}
        {method === "mpesa" && (
          <div className="space-y-3">
            <PaymentSmsPaste value={sms} onChange={(v) => { setSms(v); if (!v.trim()) setSmsAmount(null); }} onRead={(d) => { if (d.code) setRef(d.code); setSmsAmount(d.amount); }} testId="shop-sms" />
            <div className="space-y-1.5"><Label htmlFor="pay-ref">M-Pesa code<Req /></Label><Input id="pay-ref" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} className="h-11 uppercase" autoComplete="off" data-testid="input-pay-ref" /></div>
            {smsShort && <p className="text-sm text-destructive">The message shows {kes(smsAmount!)}, but {kes(total)} is due.</p>}
          </div>
        )}
        {method === "card" && <div className="space-y-1.5"><Label htmlFor="pay-ref">Card slip number<Req /></Label><Input id="pay-ref" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} className="h-11" autoComplete="off" data-testid="input-pay-ref" /></div>}
        {method === "room" && (order ? <p className="text-sm">Goes on the bill of <b>{order.roomName}</b> ({order.customerName}).</p> : guestList(false))}
        {!order && method !== "room" && guestList(true)}
        {!order && (
          <div className="grid gap-3 sm:grid-cols-2">
            {method !== "room" && (!booking || booking === "none") && <div className="space-y-1.5"><Label htmlFor="pay-name">Name (optional)</Label><Input id="pay-name" value={name} onChange={(e) => setName(e.target.value)} data-testid="input-pay-name" /></div>}
            <div className="space-y-1.5"><Label htmlFor="pay-phone">Text the receipt to (optional)</Label><Input id="pay-phone" inputMode="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="input-pay-phone" /></div>
          </div>
        )}
        <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose} disabled={busy}>Back</Button><Button size="lg" disabled={!ready || busy} onClick={pay} data-testid="button-complete-sale">{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{method === "room" ? "Charge to room" : "Complete sale"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Print, PDF and WhatsApp for a finished sale. */
export function ReceiptButtons({ o, setup }: { o: ShopOrder; setup?: TillSetup }) {
  const { data: user } = useCurrentUser();
  const env = user?.environment ?? "live";
  const pdf = o.document?.token ? buildDocumentPdfUrl(o.document.id, o.document.token) : null;
  const wa = pdf ? buildWhatsAppLink(o.phone, `Hello${o.customerName ? ` ${o.customerName.split(" ")[0]}` : ""}, here is your ${o.payMethod === "room" ? "invoice" : "receipt"} from The Chekata Hotel Shop (${o.orderNo}, ${kes(o.total)}): ${pdf}`, env) : null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => setup && printReceipt(o, setup, env === "test")} disabled={!setup} data-testid="button-print-receipt"><Printer className="mr-1.5 h-4 w-4" />Print receipt</Button>
      {pdf && <Button variant="outline" asChild data-testid="button-pdf-receipt"><a href={pdf} target="_blank" rel="noreferrer"><FileText className="mr-1.5 h-4 w-4" />PDF</a></Button>}
      {wa && <Button variant="outline" asChild data-testid="button-whatsapp-receipt"><a href={wa} target="_blank" rel="noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</a></Button>}
    </div>
  );
}
