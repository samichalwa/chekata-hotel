import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bell, Save } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { refreshSettings, sectionUrl, useSection } from "@/lib/settings-section";
import { errText } from "@/lib/api-error";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const split = (v: string) => v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);

/** Who is emailed when staff send meter readings or pasted payments to the office (in-app and push alerts always go out). */
export function OfficeAlertsCard() {
  const { toast } = useToast();
  const { data } = useSection("hotel");
  const [emails, setEmails] = useState("");
  useEffect(() => { if (data) setEmails((data as any).officeAlertEmails ?? ""); }, [data?.officeAlertEmails]);
  const bad = split(emails).filter((e) => !EMAIL_RE.test(e));
  const dirty = !!data && split(emails).join(", ") !== split((data as any).officeAlertEmails ?? "").join(", ");
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", sectionUrl("hotel"), { officeAlertEmails: split(emails).join(", ") || null })).json(),
    onSuccess: () => { void refreshSettings(); toast({ title: "Office alerts saved" }); },
    onError: (e: any) => toast({ title: "Couldn't save", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="p-5 space-y-4" data-testid="card-office-alerts">
      <div>
        <h2 className="text-sm font-semibold flex items-center gap-2"><Bell className="h-4 w-4" /> Office alerts</h2>
        <p className="text-xs text-muted-foreground mt-1">When staff send meter readings or M-Pesa payments to the office from the Meter Readings screen, office users get an app alert and these addresses get an email.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="office-alert-emails">Email alerts to</Label>
        <Input id="office-alert-emails" placeholder="name@example.com, another@example.com" value={emails} onChange={(e) => setEmails(e.target.value)} data-testid="input-office-alert-emails" />
        {bad.length > 0 ? <p className="text-xs text-destructive">Not a valid email: {bad.join(", ")}</p> : <p className="text-xs text-muted-foreground">Separate several addresses with commas. Leave blank for app alerts only.</p>}
      </div>
      <Button size="sm" disabled={!dirty || bad.length > 0 || save.isPending} onClick={() => save.mutate()} data-testid="button-save-office-alerts"><Save className="h-4 w-4 mr-1" />{save.isPending ? "Saving…" : "Save"}</Button>
    </Card>
  );
}
