// On the room bookings page: rooms taken on Booking.com, Airbnb and the like that still need a guest's details.
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { formatDate } from "@/lib/format";
import type { OutsideDates } from "@shared/booking-sites";

export function OutsideDatesCard({ className = "" }: { className?: string }) {
  const { data: user } = useCurrentUser(), { data = [] } = useQuery<OutsideDates[]>({ queryKey: ["/api/booking-sites/dates"], refetchInterval: 60_000 }), rows = data.filter((d) => !d.guest || d.clash);
  if (!rows.length) return null;
  return <Card className={`p-4 ${className}`} data-testid="card-outside-dates"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Booked on other sites</h2>{may(user, "ACC029") && <Button size="sm" variant="outline" asChild><Link href="/booking-sites">Open Booking sites</Link></Button>}</div>
    <ul className="space-y-1 text-sm">{rows.slice(0, 8).map((d) => <li key={d.id}><span className="font-medium">{d.room}</span>, {formatDate(d.start)} to {formatDate(d.end)}, {d.site}{d.clash && <span className="text-destructive">. Double booking with {d.clash}</span>}</li>)}{rows.length > 8 && <li className="text-muted-foreground">and {rows.length - 8} more</li>}</ul></Card>;
}
