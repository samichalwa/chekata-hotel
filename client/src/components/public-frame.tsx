// The heading and width of pages guests open without signing in.
import chekataLogo from "@/assets/chekata-logo.jpg";
import { Card } from "@/components/ui/card";
export const inTest = () => /[?&]env=test\b/.test(window.location.hash);
/** Adds the Test mark to an address when the link belongs to Test. */
export const envUrl = (url: string) => (inTest() ? `${url}${url.includes("?") ? "&" : "?"}env=test` : url);
export function PublicFrame({ hotel, title, children }: { hotel?: string; title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card"><div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
        <img src={chekataLogo} alt="" className="h-10 w-10 rounded-md object-cover" />
        <div className="leading-tight"><p className="font-semibold">{hotel ?? "The Chekata"}{inTest() ? " · Test" : ""}</p><p className="text-xs text-muted-foreground">{title}</p></div>
      </div></header>
      <main className="mx-auto max-w-xl space-y-4 px-4 py-5">{children}</main>
    </div>
  );
}
export const PublicError = ({ e }: { e: unknown }) => <Card className="p-6 text-sm text-destructive" data-testid="text-public-error">{(e as Error).message}</Card>;
