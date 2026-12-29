// Public booking page (no login): https://hms.thechekata.com/#/book
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { BedDouble, Film, Loader2, UtensilsCrossed } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import chekataLogo from "@/assets/chekata-logo.jpg";
import { type Info, publicApi } from "@/components/public-booking-parts";
import { MovieTab } from "@/components/public-movie-booking";
import { TableTab, StatusCheck } from "@/components/public-table-booking";
import { RoomTab } from "@/components/public-room-booking";

/** `movies`: the page behind the movie room QR code, with only the shows on it. */
export default function PublicBookPage({ movies = false }: { movies?: boolean }) {
  const { data: info, isLoading, error } = useQuery<Info>({ queryKey: ["public-booking-info"], queryFn: () => publicApi("GET", "/api/public/booking-info") });
  useEffect(() => { document.title = `${info?.hotelName ?? "The Chekata"} — ${movies ? "Book movie seats" : "Book rooms, movie seats & tables"}`; }, [info?.hotelName, movies]);
  const defaultTab = !info ? "room" : info.roomEnabled ? "room" : info.movieEnabled ? "movie" : info.tableEnabled ? "table" : "movie";

  const movie = info && <>{!info.movieEnabled && <p className="mb-3 text-sm text-muted-foreground">Online seat booking is closed at the moment. Shows are listed for information; please book at reception{info.hotelPhone ? ` or call ${info.hotelPhone}` : ""}.</p>}<MovieTab info={info} /></>;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <img src={chekataLogo} alt="" className="h-10 w-10 rounded-md object-cover" />
          <div className="leading-tight">
            <p className="font-semibold" data-testid="text-public-hotel-name">{info?.hotelName ?? "The Chekata"}</p>
            <p className="text-xs text-muted-foreground">{movies ? "Movie room: book your seat" : "Book rooms, movie seats and tables"}</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-5">
        {isLoading && <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
        {error && <Card className="p-6 text-sm text-destructive">{(error as Error).message}</Card>}
        {info && (
          <>
            {info.note && <p className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground" data-testid="text-public-note">{info.note}</p>}
            {movies ? movie : <Tabs defaultValue={defaultTab}>
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="room" data-testid="tab-public-room"><BedDouble className="h-4 w-4 mr-1.5 shrink-0" /> Rooms</TabsTrigger>
                <TabsTrigger value="movie" data-testid="tab-public-movie"><Film className="h-4 w-4 mr-1.5 shrink-0" /> Movies</TabsTrigger>
                <TabsTrigger value="table" data-testid="tab-public-table"><UtensilsCrossed className="h-4 w-4 mr-1.5 shrink-0" /> Tables</TabsTrigger>
              </TabsList>
              <TabsContent value="room" className="mt-4">
                {info.roomEnabled ? <RoomTab info={info} /> : <Card className="p-6 text-center text-sm text-muted-foreground">Online room booking is closed at the moment. Please call reception{info.hotelPhone ? ` on ${info.hotelPhone}` : ""}.</Card>}
              </TabsContent>
              <TabsContent value="movie" className="mt-4">
                {movie}
              </TabsContent>
              <TabsContent value="table" className="mt-4">
                {info.tableEnabled ? <TableTab info={info} /> : <Card className="p-6 text-center text-sm text-muted-foreground">Online table reservations are closed at the moment. Please call reception{info.hotelPhone ? ` on ${info.hotelPhone}` : ""}.</Card>}
              </TabsContent>
            </Tabs>}
            <StatusCheck />
            <p className="pb-6 text-center text-xs text-muted-foreground">{info.hotelName}{info.hotelPhone ? ` · ${info.hotelPhone}` : ""}{info.hotelEmail ? ` · ${info.hotelEmail}` : ""}</p>
          </>
        )}
      </main>
    </div>
  );
}
