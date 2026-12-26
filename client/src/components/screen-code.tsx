import { useLocation } from "wouter";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { screenAt } from "@shared/access-codes";

/** The code of the screen, at its bottom right. It has a row of its own, so it never covers the page, and stays readable while a form is open. */
export function ScreenCode() {
  const [location] = useLocation();
  const { toast } = useToast();
  const s = screenAt(location);
  if (!s) return null;
  const copy = () => {
    const done = (title: string) => toast({ title, description: s.name });
    navigator.clipboard?.writeText(s.code).then(() => done(`${s.code} copied`), () => done(s.code)) ?? done(s.code);
  };
  return (
    <div className="flex h-6 shrink-0 items-center justify-end bg-background px-3 print:hidden">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" onClick={copy} aria-label={`Screen code ${s.code}, ${s.name}. Copy`} data-testid="screen-code"
            className="relative z-[60] rounded border border-border bg-card px-1.5 font-mono text-[11px] leading-[18px] text-muted-foreground hover:text-foreground">
            {s.code}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" align="end">{s.name}</TooltipContent>
      </Tooltip>
    </div>
  );
}
