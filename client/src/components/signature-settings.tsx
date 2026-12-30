// Settings → Stamps and signatures: each person's signature, and the logo on printed documents.
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Image as Picture, RotateCcw, Save, Signature, Trash2, Upload, UserPlus, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cleanSignature } from "@/lib/clean-picture";
import { useToast } from "@/hooks/use-toast";
import chekataLogo from "@/assets/chekata-logo.jpg";
import { SIGNATURE_MIN, type SignatureSettings } from "@shared/stamp";

const KEY = ["/api/settings/signatures"], TYPES = ["image/png", "image/jpeg"];
const say = (e: unknown) => { const t = String((e as Error)?.message ?? e).replace(/^\d+:\s*/, ""); try { return JSON.parse(t).error as string; } catch { return t; } };
const when = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function useImages() {
  const { toast } = useToast();
  const { data } = useQuery<SignatureSettings>({ queryKey: KEY });
  const save = useMutation({
    mutationFn: async (v: { url: string; image: string | null; done: string }) => (await apiRequest("PUT", v.url, { image: v.image })).json(),
    onSuccess: (r, v) => { queryClient.setQueryData(KEY, r); toast({ title: v.done }); },
    onError: (e) => toast({ title: "Couldn't save", description: say(e), variant: "destructive" }),
  });
  const refuse = (title: string) => toast({ title, variant: "destructive" });
  const fits = (f: File, mb: number) => { if (TYPES.includes(f.type) && f.size <= mb * 1024 * 1024) return true; refuse(`Choose a PNG or JPG picture, ${mb} MB or smaller`); return false; };
  return { data, save, refuse, fits };
}

export function SignaturesCard() {
  const { data, save, refuse, fits } = useImages();
  const file = useRef<HTMLInputElement>(null), target = useRef(0);
  const [draft, setDraft] = useState<{ id: number; image: string } | null>(null), [removing, setRemoving] = useState<{ id: number; name: string } | null>(null);
  const [adding, setAdding] = useState(false), [added, setAdded] = useState<number | null>(null);
  if (!data) return null;
  // Only people someone has chosen to add are listed. The picker offers the rest.
  const listed = data.people.filter((p) => p.image || p.id === added), others = data.people.filter((p) => !p.image && p.id !== added);
  const choose = async (f?: File) => {
    if (!f || !fits(f, 10)) return;
    try {
      const image = await cleanSignature(f), size = new Image(); size.src = image; await size.decode();
      if (size.naturalWidth < SIGNATURE_MIN.width || size.naturalHeight < SIGNATURE_MIN.height) return refuse("The signature is too small in that picture. Take it closer");
      setDraft({ id: target.current, image });
    } catch { refuse("No signature could be read in that picture. Use dark ink on plain white paper"); }
  };
  return (
    <Card className="space-y-4 p-4" data-testid="card-signatures">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold"><Signature className="h-4 w-4" />Staff signatures</h3>
          {!adding && others.length > 0 && <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="button-add-signer"><UserPlus className="mr-1 h-4 w-4" />Add person</Button>}
        </div>
        <p className="text-sm text-muted-foreground">A person's signature prints on the purchase orders, payment vouchers and picking slips that person approves after it is saved here. Documents already approved don't change. For the best result, sign in dark ink on plain white paper and take a clear photo.</p>
      </div>
      <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-signature-file" />
      {adding && <div className="flex flex-wrap items-center gap-2">
        <Select onValueChange={(v) => { setAdded(Number(v)); setDraft(null); setAdding(false); }}>
          <SelectTrigger className="w-full sm:w-80" aria-label="Person to add" data-testid="select-signer"><SelectValue placeholder="Choose a person" /></SelectTrigger>
          <SelectContent>{others.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name} ({p.username})</SelectItem>)}</SelectContent>
        </Select>
        <Button size="sm" variant="ghost" onClick={() => setAdding(false)}><X className="mr-1 h-4 w-4" />Cancel</Button>
      </div>}
      {!listed.length && !adding && <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground" data-testid="text-no-signers">Nobody added yet. Press Add person to choose who signs.</p>}
      {listed.length > 0 && <div className="divide-y divide-border rounded-md border border-border">
        {listed.map((p) => {
          const mine = draft?.id === p.id ? draft.image : null, image = mine ?? p.image;
          return (
            <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-3" data-testid={`row-signature-${p.id}`}>
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-medium">{p.name}</p>
                <p className="text-xs text-muted-foreground">{mine ? "Check it, then press Save" : p.at ? `Uploaded by ${p.by}, ${when(p.at)}` : "Press Upload to add the signature"}</p>
              </div>
              {image && <div className="flex h-14 w-40 items-center justify-center rounded-md border border-border bg-white p-1"><img src={image} alt={`Signature of ${p.name}`} className="max-h-full max-w-full" data-testid={`img-signature-${p.id}`} /></div>}
              <div className="flex gap-2">
                {mine ? <>
                  <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ url: `${KEY[0]}/${p.id}`, image: mine, done: `${p.name}'s signature saved` }, { onSuccess: () => { setDraft(null); setAdded(null); } })} data-testid={`button-save-signature-${p.id}`}><Save className="mr-1 h-4 w-4" />Save</Button>
                  <Button size="sm" variant="ghost" onClick={() => setDraft(null)} data-testid={`button-cancel-signature-${p.id}`}><X className="mr-1 h-4 w-4" />Cancel</Button>
                </> : <>
                  <Button size="sm" variant="outline" onClick={() => { target.current = p.id; file.current?.click(); }} data-testid={`button-upload-signature-${p.id}`}><Upload className="mr-1 h-4 w-4" />{p.image ? "Replace" : "Upload"}</Button>
                  {p.image && <Button size="sm" variant="ghost" onClick={() => setRemoving(p)} data-testid={`button-remove-signature-${p.id}`}><Trash2 className="mr-1 h-4 w-4" />Remove</Button>}
                  {!p.image && <Button size="sm" variant="ghost" onClick={() => setAdded(null)} data-testid={`button-drop-signer-${p.id}`}><X className="mr-1 h-4 w-4" />Cancel</Button>}
                </>}
              </div>
            </div>
          );
        })}
      </div>}
      <AlertDialog open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>They come off this list. Documents they approve from now on will print a blank line to sign by hand. Documents already approved keep their signature.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && save.mutate({ url: `${KEY[0]}/${removing.id}`, image: null, done: `${removing.name} removed` })} data-testid="button-confirm-remove-signature">Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function LogoCard() {
  const { data, save, refuse, fits } = useImages();
  const file = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  if (!data) return null;
  const url = "/api/settings/document-logo";
  const choose = (f?: File) => { if (!f || !fits(f, 2)) return; const r = new FileReader(); r.onload = () => setDraft(String(r.result)); r.readAsDataURL(f); };
  return (
    <Card className="space-y-4 p-4" data-testid="card-document-logo">
      <div>
        <h3 className="flex items-center gap-2 font-semibold"><Picture className="h-4 w-4" />Logo on documents</h3>
        <p className="text-sm text-muted-foreground">Printed at the top of invoices, receipts, orders, statements and reports. A square picture fits best.</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-24 w-24 items-center justify-center rounded-md border border-border bg-white p-1"><img src={draft ?? data.logo?.image ?? chekataLogo} alt="Logo" className="max-h-full max-w-full" onError={() => { if (draft) { setDraft(null); refuse("That picture can't be read. Choose another one"); } }} data-testid="img-document-logo" /></div>
        <div className="space-y-2">
          <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-logo-file" />
          <div className="flex flex-wrap gap-2">
            {draft ? <>
              <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ url, image: draft, done: "Logo saved" }, { onSuccess: () => setDraft(null) })} data-testid="button-save-logo"><Save className="mr-1 h-4 w-4" />Save</Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}><X className="mr-1 h-4 w-4" />Cancel</Button>
            </> : <>
              <Button size="sm" variant="outline" onClick={() => file.current?.click()} data-testid="button-replace-logo"><Upload className="mr-1 h-4 w-4" />Replace</Button>
              {data.logo && <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ url, image: null, done: "The Chekata logo is back in use" })} data-testid="button-reset-logo"><RotateCcw className="mr-1 h-4 w-4" />Use Chekata logo</Button>}
            </>}
          </div>
          <p className="text-xs text-muted-foreground">{draft ? "Check it, then press Save" : data.logo ? `Last changed by ${data.logo.by}, ${when(data.logo.at)}` : "The Chekata logo is in use"}</p>
        </div>
      </div>
    </Card>
  );
}
