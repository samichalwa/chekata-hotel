// Online booking: confirms the guest's mobile number with a code sent by SMS. One confirmation serves every tab of the page.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Req } from "@/components/required";
import { publicApi } from "@/components/public-booking-parts";

type Proof = { proof: string; until: number };
const KEEP = "chekata.phone-proof";
const read = (): Record<string, Proof> => { try { return JSON.parse(sessionStorage.getItem(KEEP) ?? "{}"); } catch { return {}; } };
let memory: Record<string, Proof> = read();
const keyOf = (phone: string) => { const s = phone.replace(/[\s-]/g, ""); return /^(?:\+?254|0)?[17]\d{8}$/.test(s) ? s.slice(-9) : ""; };

/** `ok` once the number is confirmed (or no code is needed); send `proof` with the booking. */
export function usePhoneCode(needed: boolean, phone: string) {
  const [, again] = useState(0), key = keyOf(phone), p = memory[key], live = !!p && p.until > Date.now() + 60_000;
  const keep = (x: Proof | null) => { memory = { ...memory }; if (x) memory[key] = x; else delete memory[key]; try { sessionStorage.setItem(KEEP, JSON.stringify(memory)); } catch { /* private window */ } again((n) => n + 1); };
  return { needed, key, ok: !needed || live, proof: live ? p.proof : undefined, keep };
}

export function PhoneCode({ c, phone }: { c: ReturnType<typeof usePhoneCode>; phone: string }) {
  const [sentTo, setSentTo] = useState(""), [code, setCode] = useState(""), [err, setErr] = useState("");
  const fail = (e: Error) => setErr(e.message);
  const send = useMutation({ mutationFn: () => publicApi("POST", "/api/public/phone-code", { phone }), onSuccess: () => { setSentTo(c.key); setCode(""); setErr(""); }, onError: fail });
  const check = useMutation({ mutationFn: () => publicApi<Proof>("POST", "/api/public/phone-code/check", { phone, code }), onSuccess: (p) => { c.keep(p); setErr(""); setSentTo(""); setCode(""); }, onError: fail });
  if (!c.needed || !c.key) return null;
  if (c.ok) return <p className="flex items-center gap-1.5 text-sm" data-testid="text-phone-confirmed"><CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />Mobile number confirmed</p>;
  const waiting = sentTo === c.key;
  return (
    <div className="space-y-3 rounded-md border border-border bg-muted/40 p-4 text-sm" data-testid="box-phone-code">
      <p>{waiting ? "We sent a 6-digit code to your phone. It lasts 10 minutes." : "Confirm your mobile number before you pay or book. We send you a code by SMS."}</p>
      {waiting && <div className="space-y-1.5"><Label htmlFor="g-code">Code from the SMS<Req /></Label>
        <div className="flex gap-2"><Input id="g-code" className="max-w-40" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && code.replace(/\D/g, "").length === 6 && !check.isPending) check.mutate(); }} data-testid="input-phone-code" />
          <Button disabled={code.replace(/\D/g, "").length !== 6 || check.isPending} onClick={() => check.mutate()} data-testid="button-check-code">Confirm</Button></div></div>}
      {err && <p className="flex items-start gap-1 text-destructive" role="alert" data-testid="text-phone-code-error"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{err}</p>}
      <Button variant={waiting ? "ghost" : "default"} size={waiting ? "sm" : "default"} className={waiting ? "-ml-3" : ""} disabled={send.isPending} onClick={() => send.mutate()} data-testid="button-send-code">{send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{waiting ? "Send a new code" : "Send code"}</Button>
    </div>
  );
}
