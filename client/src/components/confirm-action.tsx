// A small icon button that asks first, then does it: undo a check-in, cancel a seat, bring a booking back.
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useSend } from "@/components/form-parts";
export function ConfirmAction({ title, text, icon: Icon, url, body, method = "PATCH", ok, refresh, testId, done }: { title: string; text: string; icon: React.ElementType; url: string; body?: unknown; method?: "PATCH" | "DELETE"; ok: string; refresh: RegExp; testId: string; /** What to say when guests were texted. */ done?: (reply: any) => void }) {
  const send = useSend(refresh, done);
  return <AlertDialog><AlertDialogTrigger asChild><Button size="icon" variant="ghost" title={title} aria-label={title} disabled={send.isPending} data-testid={testId}><Icon className="h-4 w-4" /></Button></AlertDialogTrigger>
    <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{title}?</AlertDialogTitle><AlertDialogDescription>{text}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Go back</AlertDialogCancel><AlertDialogAction onClick={() => send.mutate({ method, url, body, ok })} data-testid={`${testId}-yes`}>{title}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>;
}
