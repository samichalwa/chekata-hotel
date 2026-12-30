// Settings → Stamps and signatures: the stamp printed on documents, and which documents carry it.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RotateCcw, Save, Stamp, Upload } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { STAMP_DOCS, type StampDoc, type StampSettings } from "@shared/stamp";

const KEY = ["/api/settings/document-stamp"];
const say = (e: unknown) => { const t = String((e as Error)?.message ?? e).replace(/^\d+:\s*/, ""); try { return JSON.parse(t).error as string; } catch { return t; } };

export function StampSettingsCard() {
  const { toast } = useToast();
  const { data } = useQuery<StampSettings>({ queryKey: KEY });
  const [docs, setDocs] = useState<StampDoc[]>([]);
  // undefined = leave the picture as it is, null = go back to the Chekata stamp
  const [image, setImage] = useState<string | null | undefined>(undefined);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (data) { setDocs(data.docs); setImage(undefined); } }, [data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", KEY[0], { docs, ...(image === undefined ? {} : { image }) })).json(),
    onSuccess: (r) => { queryClient.setQueryData(KEY, r); toast({ title: "Stamp settings saved" }); },
    onError: (e) => toast({ title: "Couldn't save", description: say(e), variant: "destructive" }),
  });
  if (!data) return null;
  const pick = (f?: File) => {
    if (!f) return;
    if (!["image/png", "image/jpeg"].includes(f.type) || f.size > 2 * 1024 * 1024) { toast({ title: "Choose a PNG or JPG picture, 2 MB or smaller", variant: "destructive" }); return; }
    const r = new FileReader(); r.onload = () => setImage(String(r.result)); r.readAsDataURL(f);
  };
  const dirty = image !== undefined || docs.length !== data.docs.length || docs.some((d) => !data.docs.includes(d));
  return (
    <Card className="space-y-4 p-4" data-testid="card-document-stamp">
      <div>
        <h3 className="flex items-center gap-2 font-semibold"><Stamp className="h-4 w-4" />Document stamp</h3>
        <p className="text-sm text-muted-foreground">Printed with signature lines at the end of the documents ticked here. Drafts, rejected and cancelled documents, receipts and payslips never carry it.</p>
      </div>
      <div className="flex flex-wrap gap-6">
        <div className="w-44 space-y-2">
          <div className="flex h-44 w-44 items-center justify-center rounded-md border border-border bg-white p-2">
            {image === null ? <p className="px-2 text-center text-sm text-neutral-600">The Chekata stamp will be used</p> : <img src={image ?? data.preview} alt="Stamp" onError={() => { if (image) { setImage(undefined); toast({ title: "That picture can't be read. Choose another PNG or JPG.", variant: "destructive" }); } }} className="max-h-full max-w-full object-contain" data-testid="img-stamp" />}
          </div>
          <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-stamp-file" />
          <Button size="sm" variant="outline" className="w-full" onClick={() => file.current?.click()} data-testid="button-replace-stamp"><Upload className="mr-1 h-4 w-4" />Replace picture</Button>
          {(image ? true : image === undefined && data.custom) && <Button size="sm" variant="ghost" className="w-full" onClick={() => setImage(data.custom ? null : undefined)} data-testid="button-reset-stamp"><RotateCcw className="mr-1 h-4 w-4" />Use Chekata stamp</Button>}
        </div>
        <div className="grid min-w-0 flex-1 basis-64 content-start gap-x-6 gap-y-3 sm:grid-cols-2">
          {STAMP_DOCS.map((d) => (
            <label key={d.key} className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={docs.includes(d.key)} onCheckedChange={(c) => setDocs(c === true ? [...docs, d.key] : docs.filter((k) => k !== d.key))} data-testid={`checkbox-stamp-${d.key}`} />
              <span><span className="font-medium">{d.label}</span><span className="block text-xs text-muted-foreground">{d.when}</span></span>
            </label>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()} data-testid="button-save-stamp"><Save className="mr-1 h-4 w-4" />Save</Button>
        {data.updatedAt && <p className="text-xs text-muted-foreground">Last changed by {data.updatedBy}, {new Date(data.updatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>}
      </div>
    </Card>
  );
}
