import { Link } from "wouter";
import { mayOpen, useCurrentUser } from "@/hooks/use-auth";
/** Where a rate shown on this screen is changed. */
export function RateNote({ className = "" }: { className?: string }) {
  const { data: user } = useCurrentUser();
  return <p className={`text-xs text-muted-foreground ${className}`}>Rates are set under {mayOpen(user, "/settings/rates") ? <Link href="/settings/rates" className="underline underline-offset-2">Rates</Link> : "Rates"}.</p>;
}
