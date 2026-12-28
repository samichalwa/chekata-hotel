// Shared "Issue Credit Note" dialog used on Accommodation, Facilities, Movie Room,
// and Bar & Restaurant record rows. Credit notes are always tied to an existing
// invoice/receipt (they reduce that document's outstanding balance) — never
// standalone. Each module's own POST /credit-note route enforces this (returns a
// 400 if no billing document exists yet for the record) and is gated purely by
// that record's existing operational module permission (requireModule), matching
// the confirmed design: no separate "Credit Notes" permission checkbox anywhere.
import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Undo2, MessageCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MoneyRoute, moneyBody, moneyReady, NO_MONEY, type Money } from "@/components/money-route";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser } from "@/hooks/use-auth";
import { formatKES } from "@/lib/format";
import { buildWhatsAppLink, buildDocumentPdfUrl } from "@/lib/whatsapp";
import { firstName } from "@shared/names";

function extractErrorMessage(raw: string): string {
  const match = raw.match(/^\d+:\s*([\s\S]*)$/);
  const body = match ? match[1] : raw;
  try {
    const parsed = JSON.parse(body);
    if (parsed?.error) return parsed.error;
  } catch {
    // not JSON, fall through
  }
  return body;
}

interface IssuedCreditNote {
  id: number;
  publicToken: string;
  status: string;
  errorMessage?: string | null;
}

interface CreditNoteDialogProps {
  /** e.g. `/api/accommodation-bookings/42/credit-note` */
  endpoint: string;
  /** Query keys to invalidate on success, e.g. [["/api/accommodation-bookings"], ["/api/documents"]] */
  invalidateKeys: string[][];
  /** Remaining creditable balance (totalAmount/ticketPrice minus amountPaid credits already issued) — used to cap and pre-fill the amount field. */
  maxAmount: number;
  /** What the customer has paid so far. Anything above the reduced bill is refunded or kept as a deposit. */
  paid: number;
  recipientName: string;
  recipientPhone?: string | null;
  /** Filled in when it opens: on a cancelled booking, the credit that leaves only what the hotel keeps. */
  suggest?: number;
  trigger: React.ReactNode;
}

export function CreditNoteDialog({ endpoint, invalidateKeys, maxAmount, paid, recipientName, recipientPhone, suggest, trigger }: CreditNoteDialogProps) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState<string>("");
  const [reason, setReason] = useState("");
  const [issued, setIssued] = useState<IssuedCreditNote | null>(null);
  const [keep, setKeep] = useState(""), [money, setMoney] = useState<Money>(NO_MONEY);
  const back = Math.max(0, Math.round((paid - (maxAmount - (Number(amount) || 0))) * 100) / 100);
  const refundDue = Number(amount) > 0 && back > 0.004;
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", endpoint, { amount: Number(amount), reason: reason || undefined, ...(refundDue ? { refund: keep === "refund" ? { kind: "refund", ...moneyBody(money) } : { kind: keep } } : {}) });
      return res.json();
    },
    onSuccess: (data: IssuedCreditNote) => {
      invalidateKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: key }));
      queryClient.invalidateQueries({ queryKey: ["/api/guest-deposits"] });
      toast({ title: "Credit note issued", description: refundDue ? (keep === "refund" ? `${formatKES(back)} refunded.` : `${formatKES(back)} kept as a deposit.`) : undefined });
      if (data?.status === "sent") {
        toast({ title: "Credit note emailed", description: "Sent to the customer's email address." });
      } else if (data?.status === "failed") {
        toast({ title: "Email not sent", description: data.errorMessage ?? "Check your Settings.", variant: "destructive" });
      }
      setIssued(data);
    },
    onError: (err: Error) => toast({ title: "Could not issue credit note", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const reset = () => {
    setAmount("");
    setReason("");
    setKeep(""); setMoney(NO_MONEY);
    setIssued(null);
  };

  const pdfUrl = issued ? buildDocumentPdfUrl(issued.id, issued.publicToken) : null;
  const whatsappLink = pdfUrl
    ? buildWhatsAppLink(
        recipientPhone,
        `Hi ${firstName(recipientName)}, a credit note has been issued for your account at The Chekata. View/download it here: ${pdfUrl}`,
        currentUser?.environment,
      )
    : null;

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); else if (suggest) { setAmount(String(suggest)); setReason("Booking cancelled"); } }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {issued ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-primary" /> Credit note issued</DialogTitle>
              <DialogDescription>The bill has been reduced. Send the credit note PDF to {recipientName} via WhatsApp, if needed.</DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:justify-between">
              <Button
                type="button"
                variant="outline"
                disabled={!whatsappLink}
                onClick={() => { if (whatsappLink) window.open(whatsappLink, "_blank"); }}
                data-testid="button-send-whatsapp-credit-note"
              >
                <MessageCircle className="h-4 w-4 mr-1.5" /> WhatsApp
              </Button>
              <Button onClick={() => setOpen(false)} data-testid="button-close-credit-note">Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Issue credit note</DialogTitle>
              <DialogDescription>
                Reduces {recipientName}'s bill. The most you can credit is {formatKES(Math.max(0, maxAmount))}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="credit-note-amount">Amount (KES)<Req /></Label>
                <Input
                  id="credit-note-amount"
                  type="number"
                  min={0}
                  max={Math.max(0, maxAmount)}
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={String(Math.max(0, maxAmount))}
                  data-testid="input-credit-note-amount"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="credit-note-reason">Reason (optional)</Label>
                <Textarea
                  id="credit-note-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Service issue, overcharge correction, goodwill adjustment"
                  data-testid="input-credit-note-reason"
                />
              </div>
              {refundDue && (
                <div className="space-y-3 rounded-md border border-border p-3" data-testid="box-credit-refund">
                  <p className="text-sm">{recipientName} has already paid <span className="font-medium">{formatKES(back)}</span> more than the reduced bill.</p>
                  <div className="space-y-1.5"><Label>What to do with it<Req /></Label>
                    <Select value={keep} onValueChange={setKeep}><SelectTrigger data-testid="select-credit-refund"><SelectValue placeholder="Choose" /></SelectTrigger>
                      <SelectContent><SelectItem value="refund">Refund it</SelectItem><SelectItem value="deposit">Keep it as a deposit</SelectItem></SelectContent></Select></div>
                  {keep === "refund" && <MoneyRoute value={money} onChange={setMoney} />}
                </div>
              )}
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button
                onClick={() => mutation.mutate()}
                disabled={mutation.isPending || !amount || Number(amount) <= 0 || (refundDue && (!keep || (keep === "refund" && !moneyReady(money))))}
                data-testid="button-confirm-credit-note"
              >
                <Undo2 className="h-4 w-4 mr-1.5" /> {mutation.isPending ? "Issuing..." : "Issue credit note"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
