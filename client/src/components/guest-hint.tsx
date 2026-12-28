// Under the phone number on a new booking: fills in the name and email of a guest who came before, and shows the notes kept about them.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { phoneKey, type GuestHint as Hint } from "@shared/guests";

export function GuestHint({ phone, name, email, onFill }: { phone?: string | null; name?: string | null; email?: string | null; onFill: (v: { name?: string; email?: string }) => void }) {
  const [key, setKey] = useState<string | null>(null), filled = useRef({ name: "", email: "" }), typed = phoneKey(phone);
  useEffect(() => { const t = setTimeout(() => setKey(typed), 300); return () => clearTimeout(t); }, [typed]);
  const { data } = useQuery<Hint | null>({ queryKey: ["/api/guests/lookup", key], enabled: !!key, staleTime: 30_000, queryFn: async () => (await apiRequest("GET", `/api/guests/lookup?phone=${key}`)).json() });
  const g = key === typed ? data : null;
  // Only an empty box, or one filled here before, is filled. What staff typed stays.
  useEffect(() => {
    if (!g) return;
    const v: { name?: string; email?: string } = {}, nameNow = name?.trim() ?? "", mailNow = email?.trim() ?? "";
    if (g.name !== nameNow && (!nameNow || nameNow === filled.current.name)) v.name = g.name;
    if ((g.email ?? "") !== mailNow && (!mailNow || mailNow === filled.current.email)) v.email = g.email ?? "";
    filled.current = { name: v.name ?? (nameNow === g.name ? g.name : ""), email: v.email ?? (mailNow === g.email ? mailNow : "") };
    if (v.name !== undefined || v.email !== undefined) onFill(v);
  }, [g?.id]);
  if (!g) return null;
  const other = g.name.trim().toLowerCase() !== (name ?? "").trim().toLowerCase();
  return <div className="space-y-1 text-xs text-muted-foreground" data-testid="text-guest-hint">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span>{other ? `This number belongs to ${g.name}.` : g.visits ? `Came ${g.visits === 1 ? "once" : `${g.visits} times`} before.` : "Known guest."}</span>
      {other && <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => { filled.current = { name: g.name, email: g.email ?? "" }; onFill({ name: g.name, ...(g.email ? { email: g.email } : {}) }); }} data-testid="button-use-guest">Use this name</Button>}</div>
    {g.notes && <p className="whitespace-pre-line text-foreground">{g.notes}</p>}
  </div>;
}
