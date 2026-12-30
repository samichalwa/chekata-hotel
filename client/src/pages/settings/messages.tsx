// Settings → Email service, Transactional email, SMS configuration and SMS confirmations.
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { Save, Send } from "lucide-react";
import { Req } from "@/components/required";
import { Loading, Bad } from "@/components/page-parts";
import { ChangeWith } from "@/components/view-only";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { errText } from "@/lib/api-error";
import { refreshSettings, sectionUrl, useSection } from "@/lib/settings-section";
import { mayOpen, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { SETTINGS_SECTIONS, type SettingsSection } from "@shared/settings-sections";

const NONE = "none", EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_PROVIDERS: Record<string, string> = { resend: "Resend", sendgrid: "SendGrid", postmark: "Postmark", mailgun: "Mailgun" };
const SMS_PROVIDERS: Record<string, string> = { africastalking: "Africa's Talking" };
const link = "text-primary underline-offset-2 hover:underline";

/** The text fields of one section: loaded, edited, and saved together. A saved API key is never loaded, so its field starts empty. */
export function useTextFields(section: SettingsSection, done: string) {
  const { toast } = useToast(), { data, error } = useSection(section), keys = SETTINGS_SECTIONS[section].saves as readonly string[];
  const load = (d: any) => Object.fromEntries(keys.map((k) => [k, d?.[k] == null ? "" : String(d[k])])) as Record<string, string>;
  const [f, setF] = useState<Record<string, string>>(() => load(null));
  const seen = useRef(f);
  // New values from the server fill in what isn't being edited, so typing on this card survives a save on the next one.
  useEffect(() => { if (!data) return; const was = seen.current, now = load(data); seen.current = now; setF((x) => Object.fromEntries(keys.map((k) => [k, x[k] === was[k] ? now[k] : x[k]]))); }, [data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", sectionUrl(section), Object.fromEntries(keys.filter((k) => f[k] !== seen.current[k]).map((k) => [k, f[k].trim()])))).json(),
    onSuccess: (r) => { seen.current = load(r); setF(seen.current); queryClient.setQueryData([sectionUrl(section)], r); void refreshSettings(); toast({ title: done }); },
    onError: (e) => toast({ title: "Couldn't save", description: errText(e), variant: "destructive" }),
  });
  const was = load(data);
  return { data, error, f, save, dirty: !!data && keys.some((k) => f[k] !== was[k]), set: (k: string, v: string) => setF((x) => ({ ...x, [k]: v })) };
}
type Fields = ReturnType<typeof useTextFields>;
export function TextField({ of, name, label, req, ...props }: { of: Fields; name: string; label: string; req?: boolean } & React.ComponentProps<typeof Input>) {
  return <div className="space-y-1.5"><Label htmlFor={`set-${name}`}>{label}{req && <Req />}</Label><Input id={`set-${name}`} value={of.f[name]} onChange={(e) => of.set(name, e.target.value)} data-testid={`input-${name}`} {...props} /></div>;
}
export const SaveButton = ({ of, bad }: { of: Pick<Fields, "save" | "dirty">; bad?: string }) => <>
  {bad && <p className="text-sm text-destructive" data-testid="text-settings-problem">{bad}</p>}
  <Button size="sm" disabled={!of.dirty || !!bad || of.save.isPending} onClick={() => of.save.mutate()} data-testid="button-save-settings"><Save className="mr-1 h-4 w-4" />{of.save.isPending ? "Saving…" : "Save"}</Button>
</>;
function Provider({ of, name, list }: { of: Fields; name: string; list: Record<string, string> }) {
  return (
    <div className="space-y-1.5"><Label htmlFor={`set-${name}`}>Provider</Label>
      <Select value={of.f[name] || NONE} onValueChange={(v) => of.set(name, v === NONE ? "" : v)}>
        <SelectTrigger id={`set-${name}`} data-testid={`select-${name}`}><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value={NONE}>Not configured</SelectItem>{Object.entries(list).map(([v, t]) => <SelectItem key={v} value={v}>{t}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}
function KeyField({ of, name }: { of: Fields; name: string }) {
  const saved = !!of.data?.keySaved;
  return (
    <div className="space-y-1.5">
      <TextField of={of} name={name} label="API key" type="password" autoComplete="new-password" placeholder={saved ? "Paste a new key to replace it" : "Paste the key from your provider"} />
      <p className="text-xs text-muted-foreground" data-testid="text-key-saved">{saved ? "A key is saved. Leave this empty to keep it." : "No key saved yet."}</p>
    </div>
  );
}
/** Sends one test message with the saved settings. */
function TestSend({ kind, unsaved }: { kind: "email" | "sms"; unsaved: boolean }) {
  const { toast } = useToast(), [to, setTo] = useState(""), email = kind === "email", what = email ? "Test email" : "Test SMS";
  const send = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/settings/test-${kind}`, email ? { email: to.trim() } : { phone: to.trim() })).json(),
    onSuccess: () => toast({ title: `${what} sent`, description: `Check ${to.trim()} for the message.` }),
    onError: (e) => toast({ title: `${what} failed`, description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="space-y-2 p-5" data-testid={`card-test-${kind}`}>
      <Label htmlFor={`test-${kind}`}>{email ? "Send a test email" : "Send a test SMS"}</Label>
      <div className="flex gap-2">
        <Input id={`test-${kind}`} type={email ? "email" : "tel"} placeholder={email ? "you@example.com" : "07xx xxx xxx"} value={to} onChange={(e) => setTo(e.target.value)} data-testid={`input-test-${kind}`} />
        <Button variant="outline" className="shrink-0" disabled={!to.trim() || unsaved || send.isPending} onClick={() => send.mutate()} data-testid={`button-send-test-${kind}`}><Send className="mr-1 h-4 w-4" />{send.isPending ? "Sending…" : "Send test"}</Button>
      </div>
      {unsaved && <p className="text-xs text-muted-foreground">Save your changes first. The test uses the saved settings.</p>}
    </Card>
  );
}
/** A page name, as a link for those who can open it. */
export function PageLink({ to, children }: { to: string; children: string }) {
  const { data: user } = useCurrentUser();
  return mayOpen(user, to) ? <Link href={to} className={link}>{children}</Link> : <>{children}</>;
}

export function EmailServiceForm() {
  const s = useTextFields("email-service", "Email service saved"), { f } = s;
  if (!s.data) return s.error ? <Bad e={s.error} /> : <Loading />;
  const on = !!f.emailProvider;
  const bad = f.emailFrom && !EMAIL_RE.test(f.emailFrom.trim()) ? "Enter a valid From address."
    : on && !f.emailFrom.trim() ? "Enter the From address." : on && !s.data.keySaved && !f.emailApiKey.trim() ? "Paste the API key." : f.emailProvider === "mailgun" && !f.mailgunDomain.trim() ? "Enter the Mailgun sending domain." : "";
  return (
    <ChangeWith code="SYS045">
      <Card className="space-y-4 p-5" data-testid="card-email-service">
        <div className="grid gap-4 sm:grid-cols-2">
          <Provider of={s} name="emailProvider" list={EMAIL_PROVIDERS} />
          <KeyField of={s} name="emailApiKey" />
          <TextField of={s} name="emailFrom" label="From address" req={on} type="email" placeholder="billing@thechekata.com" />
          <TextField of={s} name="emailFromName" label="From name (optional)" placeholder="The Chekata" />
          {f.emailProvider === "mailgun" && <TextField of={s} name="mailgunDomain" label="Mailgun sending domain" req placeholder="mg.thechekata.com" />}
        </div>
        <SaveButton of={s} bad={s.dirty ? bad : ""} />
      </Card>
      <TestSend kind="email" unsaved={s.dirty} />
    </ChangeWith>
  );
}

export function SmsForm() {
  const s = useTextFields("sms", "SMS configuration saved"), { f } = s;
  if (!s.data) return s.error ? <Bad e={s.error} /> : <Loading />;
  const on = !!f.smsProvider, bad = on && !f.smsUsername.trim() ? "Enter the Africa's Talking username." : on && !s.data.keySaved && !f.smsApiKey.trim() ? "Paste the API key." : "";
  return (
    <>
      <ChangeWith code="SYS032">
        <Card className="space-y-4 p-5" data-testid="card-sms">
          <div className="grid gap-4 sm:grid-cols-2">
            <Provider of={s} name="smsProvider" list={SMS_PROVIDERS} />
            {on && <>
              <TextField of={s} name="smsUsername" label="Africa's Talking username" req placeholder="your_at_username" />
              <TextField of={s} name="smsSenderId" label="Sender ID (optional)" placeholder="THECHEKATA" />
              <KeyField of={s} name="smsApiKey" />
            </>}
          </div>
          <SaveButton of={s} bad={s.dirty ? bad : ""} />
        </Card>
        <TestSend kind="sms" unsaved={s.dirty} />
      </ChangeWith>
      <p className="text-sm text-muted-foreground">SMS is turned on or off under <PageLink to="/settings/sms-confirmations">SMS confirmations</PageLink>. Every SMS sent is listed in the <PageLink to="/message-log">Message log</PageLink>.</p>
    </>
  );
}

/** One on/off setting, saved with its button. */
function OnOff({ section, name, code, title, text, done, status }: { section: "transactional-email" | "sms-confirmations"; name: "invoicesEnabled" | "smsEnabled"; code: string; title: string; text: string; done: string; status: (d: any) => React.ReactNode }) {
  const { toast } = useToast(), { data, error } = useSection(section), [on, setOn] = useState(false);
  useEffect(() => { if (data) setOn(!!data[name]); }, [data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", sectionUrl(section), { [name]: on ? 1 : 0 })).json(),
    onSuccess: () => { void refreshSettings(); toast({ title: done }); },
    onError: (e) => toast({ title: "Couldn't save", description: errText(e), variant: "destructive" }),
  });
  if (!data) return error ? <Bad e={error} /> : <Loading />;
  return (
    <ChangeWith code={code}>
      <Card className="space-y-4 p-5" data-testid={`card-${section}`}>
        <div className="flex items-start justify-between gap-4">
          <div><Label htmlFor={`switch-${name}`} className="text-sm font-semibold">{title}</Label><p className="mt-1 text-sm text-muted-foreground">{text}</p></div>
          <Switch id={`switch-${name}`} checked={on} onCheckedChange={setOn} data-testid={`switch-${name}`} />
        </div>
        <p className="border-t border-border pt-4 text-sm" data-testid="text-sending-status">{status(data)}</p>
        <SaveButton of={{ save: save as any, dirty: on !== !!data[name] }} />
      </Card>
    </ChangeWith>
  );
}
export const TransactionalEmailForm = () => <>
  <OnOff section="transactional-email" name="invoicesEnabled" code="SYS047" title="Send invoices and receipts automatically" done="Transactional email saved"
    text="An invoice is emailed when a booking or order is made, and a receipt when a payment is recorded. When off, they are recorded but not emailed."
    status={(d) => d.emailProvider ? <>Sent through {EMAIL_PROVIDERS[d.emailProvider] ?? d.emailProvider}{d.emailFrom ? ` from ${d.emailFrom}` : ""}. Change this under <PageLink to="/settings/email-service">Email service</PageLink>.</> : <span className="text-destructive">No email can go out until a provider is set under <PageLink to="/settings/email-service">Email service</PageLink>.</span>} />
  <p className="text-sm text-muted-foreground">What has been emailed is listed under <PageLink to="/documents/log">Receipts sent</PageLink>.</p>
</>;
export const SmsConfirmationsForm = () => <>
  <OnOff section="sms-confirmations" name="smsEnabled" code="SYS049" title="Send SMS automatically" done="SMS confirmations saved"
    text="When a movie seat booking is paid for, the guest gets an SMS with the show, date, time and seat. This switch also controls every other SMS from the system, such as bills and reminders. Each SMS has a small fee."
    status={(d) => d.smsProvider ? <>Sent through {SMS_PROVIDERS[d.smsProvider] ?? d.smsProvider}{d.smsSenderId ? ` as ${d.smsSenderId}` : ""}. Change this under <PageLink to="/settings/sms">SMS configuration</PageLink>.</> : <span className="text-destructive">No SMS can go out until a provider is set under <PageLink to="/settings/sms">SMS configuration</PageLink>.</span>} />
  <p className="text-sm text-muted-foreground">Every SMS sent is listed in the <PageLink to="/message-log">Message log</PageLink>.</p>
</>;
