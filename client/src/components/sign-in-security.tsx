// Settings > Users & Access: how many wrong passwords are allowed before sign-in pauses.
import { Req } from "@/components/required";
import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Save, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Settings } from "@shared/schema";

export function SignInSecurityCard() {
  const { toast } = useToast();
  const { data } = useQuery<Settings>({ queryKey: ["/api/settings"] });
  const [max, setMax] = useState("");
  const [minutes, setMinutes] = useState("");
  useEffect(() => { if (data) { setMax(String(data.loginMaxAttempts ?? 5)); setMinutes(String(data.loginLockMinutes ?? 15)); } }, [data]);
  const whole = (v: string, lo: number, hi: number) => v.trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi;
  const bad = !data ? "" : !whole(max, 3, 50) ? "Wrong passwords allowed must be a whole number from 3 to 50." : !whole(minutes, 1, 1440) ? "Waiting time must be a whole number from 1 to 1440 minutes." : "";
  const dirty = !!data && (Number(max) !== data.loginMaxAttempts || Number(minutes) !== data.loginLockMinutes);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/settings", { loginMaxAttempts: Number(max), loginLockMinutes: Number(minutes) })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/settings"] }); toast({ title: "Sign-in security saved" }); },
    onError: (e: any) => toast({ title: "Couldn't save", description: e?.message, variant: "destructive" }),
  });
  return (
    <Card className="p-5 space-y-4 mb-4" data-testid="card-sign-in-security">
      <div>
        <h2 className="text-sm font-semibold flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Sign-in security</h2>
        <p className="text-xs text-muted-foreground mt-1">After too many wrong passwords, that person must wait before trying again. Anyone already signed in is not affected.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="login-max">Wrong passwords allowed<Req /></Label><Input id="login-max" type="number" min={3} max={50} step={1} value={max} onChange={(e) => setMax(e.target.value)} data-testid="input-login-max-attempts" /></div>
        <div className="space-y-1.5"><Label htmlFor="login-min">Waiting time (minutes)<Req /></Label><Input id="login-min" type="number" min={1} max={1440} step={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} data-testid="input-login-lock-minutes" /></div>
      </div>
      {bad && <p className="text-xs text-destructive">{bad}</p>}
      <Button size="sm" disabled={!dirty || !!bad || save.isPending} onClick={() => save.mutate()} data-testid="button-save-sign-in-security"><Save className="h-4 w-4 mr-1" />{save.isPending ? "Saving…" : "Save"}</Button>
    </Card>
  );
}
