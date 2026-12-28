import { Link } from "wouter";
import { UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { may, useCurrentUser } from "@/hooks/use-auth";

/** On a room or hall that belongs to a group: the payment is taken on the group. */
export function GroupLink({ id }: { id: number }) {
  const { data: user } = useCurrentUser();
  return may(user, "ACC014") ? <Button size="sm" variant="outline" className="h-8 px-2" asChild><Link href={`/groups?open=${id}`} data-testid={`link-group-${id}`}><UsersRound className="mr-1 h-4 w-4" />Open group</Link></Button> : null;
}
