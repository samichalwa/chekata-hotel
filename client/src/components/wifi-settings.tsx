import { WaitingChanges } from "@/components/waiting-changes";
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Wifi, Save } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { refreshSettings, sectionUrl, useSection } from "@/lib/settings-section";
import { errText } from "@/lib/api-error";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

const KEYS = ["wifiPricePerMb", "wifiVoucherDays", "wifiVoucherDevices", "wifiPatronHours", "wifiPatronDevices", "wifiStaffHours", "wifiStaffDevices", "wifiGuestDevices", "wifiGuestEndTime", "wifiNetworkName", "wifiPortalUrl"] as const;
type F = Record<(typeof KEYS)[number], string>;

/** Guest Wi-Fi limits: how long patrons and staff stay online, and how many devices each kind of user may connect. */
export function WifiSettingsCard() {
  const { toast } = useToast();
  const { data } = useSection("wifi");
  const load = (s: any): F => Object.fromEntries(KEYS.map((k) => [k, s?.[k] == null ? "" : String(s[k])])) as F;
  const [f, setF] = useState<F>(load(null));
  useEffect(() => { if (data) setF(load(data)); }, [data]);
  const dirty = !!data && KEYS.some((k) => f[k] !== load(data)[k]);
  const num = (v: string) => Number(v);
  const bad =
    !(num(f.wifiPricePerMb) > 0) ? "Price per MB must be more than 0." :
    !(num(f.wifiVoucherDays) > 0) ? "Voucher days must be more than 0." :
    !(num(f.wifiPatronHours) > 0) || !(num(f.wifiStaffHours) > 0) ? "Hours must be more than 0." :
    [f.wifiPatronDevices, f.wifiStaffDevices, f.wifiGuestDevices, f.wifiVoucherDevices].some((v) => !Number.isInteger(num(v)) || num(v) < 1 || num(v) > 10) ? "Devices must be a whole number from 1 to 10." :
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(f.wifiGuestEndTime) ? "Check-out time must be like 11:00." :
    f.wifiPortalUrl && !/^https?:\/\/\S+$/.test(f.wifiPortalUrl) ? "Login page address must start with http:// or https://" : "";
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", sectionUrl("wifi"), {
      wifiPricePerMb: num(f.wifiPricePerMb), wifiVoucherDays: num(f.wifiVoucherDays), wifiVoucherDevices: num(f.wifiVoucherDevices),
      wifiPatronHours: num(f.wifiPatronHours), wifiPatronDevices: num(f.wifiPatronDevices), wifiStaffHours: num(f.wifiStaffHours), wifiStaffDevices: num(f.wifiStaffDevices),
      wifiGuestDevices: num(f.wifiGuestDevices), wifiGuestEndTime: f.wifiGuestEndTime, wifiNetworkName: f.wifiNetworkName.trim() || null, wifiPortalUrl: f.wifiPortalUrl.trim() || null,
    })).json(),
    onSuccess: () => { void refreshSettings(); queryClient.invalidateQueries({ queryKey: ["/api/wifi/options"] }); toast({ title: "Wi-Fi settings saved" }); },
    onError: (e: any) => toast({ title: "Couldn't save", description: errText(e), variant: "destructive" }),
  });
  const field = (k: keyof F, label: string, props: any = {}) => (
    <div className="space-y-1.5"><Label htmlFor={`wifi-${k}`}>{label}</Label><Input id={`wifi-${k}`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} data-testid={`input-${k}`} {...props} /></div>
  );
  return (
    <Card className="p-5 space-y-4" data-testid="card-wifi-settings">
      <div>
        <h2 className="text-sm font-semibold flex items-center gap-2"><Wifi className="h-4 w-4" /> Wi-Fi hotspot</h2>
        <p className="text-xs text-muted-foreground mt-1">Limits for the guest Wi-Fi login. When a patron's or staff member's time runs out they can sign in again. For a voucher sold by amount, the data is the amount paid divided by the price per MB.</p>
      </div>
      <WaitingChanges type="price_change" target="wifi" />
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {field("wifiPricePerMb", "Voucher price per MB (KES)", { type: "number", min: "0.01", step: "0.01" })}
        {field("wifiVoucherDays", "Use voucher data within (days)", { type: "number", min: "1", step: "1" })}
        {field("wifiVoucherDevices", "Voucher devices", { type: "number", min: "1", max: "10" })}
        {field("wifiPatronHours", "Patron hours", { type: "number", min: "0.5", step: "0.5" })}
        {field("wifiPatronDevices", "Patron devices", { type: "number", min: "1", max: "10" })}
        {field("wifiStaffHours", "Staff hours", { type: "number", min: "0.5", step: "0.5" })}
        {field("wifiStaffDevices", "Staff devices", { type: "number", min: "1", max: "10" })}
        {field("wifiGuestDevices", "Hotel guest devices", { type: "number", min: "1", max: "10" })}
        {field("wifiGuestEndTime", "Guest access ends on check-out day at", { placeholder: "11:00" })}
        {field("wifiNetworkName", "Wi-Fi network name", { placeholder: "e.g. Chekata WiFi" })}
        <div className="col-span-2">{field("wifiPortalUrl", "Login page address", { placeholder: "e.g. http://wifi.thechekata.com/login" })}</div>
      </div>
      {bad ? <p className="text-xs text-destructive">{bad}</p> : <p className="text-xs text-muted-foreground">The login page address is printed in the table QR codes.</p>}
      <Button size="sm" disabled={!dirty || !!bad || save.isPending} onClick={() => save.mutate()} data-testid="button-save-wifi-settings"><Save className="h-4 w-4 mr-1" />{save.isPending ? "Saving…" : "Save"}</Button>
    </Card>
  );
}
