import { may, useCurrentUser } from "@/hooks/use-auth";

/** Shows its contents to everyone who can open the screen; without the change right nothing in it can be edited. */
export function ChangeWith({ code, children, className = "space-y-4" }: { code: string; children: React.ReactNode; className?: string }) {
  const { data: user } = useCurrentUser(), can = may(user, code);
  return (
    <fieldset disabled={!can} className={`min-w-0 border-0 p-0 ${className}`}>
      {!can && <p className="text-sm text-muted-foreground" data-testid={`text-view-only-${code}`}>View only. Changes need {code}.</p>}
      {children}
    </fieldset>
  );
}
