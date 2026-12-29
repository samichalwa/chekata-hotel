// The movie room seen from above, drawn from the seat plan: the screen in front, then the rows. Used by guests, reception and the set-up.
import { DoorOpen } from "lucide-react";
import { formatKES } from "@/lib/format";
import { type MovieSetup, seatPrice } from "@shared/movies";

const ScreenBar = () => (
  <div aria-hidden className="mx-auto w-full max-w-xs text-center"><div className="h-9 rounded-t-[50%] border-t-[6px] border-primary bg-gradient-to-b from-primary/25 to-transparent pt-2 text-sm font-semibold uppercase tracking-[0.3em]">Screen</div><p className="pb-1 text-xs text-muted-foreground">Front, nearest the screen</p></div>
);
const LOOK = { free: "border-input bg-background hover:border-primary", on: "border-primary bg-primary text-primary-foreground", taken: "cursor-not-allowed border-border bg-muted text-muted-foreground/50 line-through", held: "cursor-not-allowed border-dashed border-amber-500 bg-amber-500/10 text-muted-foreground", closed: "border-dashed border-border bg-transparent text-muted-foreground/40" };
const Door = () => <span role="img" aria-label="Entrance" title="Entrance" className="flex h-9 w-8 shrink-0 flex-col items-center justify-center rounded-md bg-primary/15 text-primary" data-testid="seat-plan-door"><DoorOpen className="h-4 w-4" /><span className="text-[9px] font-semibold leading-none">DOOR</span></span>;
const Key = ({ look, children }: { look: keyof typeof LOOK; children: string }) => <span className="flex items-center gap-1"><span className={`h-3 w-3 rounded-sm border ${LOOK[look]}`} />{children}</span>;

export function SeatPlan({ plan, base, taken = [], held = [], selected, onToggle, setup = false }: { plan: MovieSetup; /** The show's ticket price, for the prices of each area. */ base?: number; taken?: string[]; held?: string[]; selected: string[]; onToggle: (seat: string) => void; /** Shows closed seats, so they can be opened again. */ setup?: boolean }) {
  const wide = Math.max(...plan.rows.map((r) => r.seats)) > 9, box = wide || plan.door ? "h-8 w-8 sm:h-9 sm:w-9" : "h-9 w-9";
  // Both sides keep the same room, so the seats stay in line and centred under the screen.
  const side = (row: string, at: "left" | "right") => !plan.door ? null : plan.door.row === row && plan.door.side === at ? <Door /> : <span className={`w-8 shrink-0 ${plan.door.side === at ? "" : "hidden sm:block"}`} />;
  return (
    <div className="space-y-3">
      <ScreenBar />
      <div className="overflow-x-auto pb-1"><div className="mx-auto w-fit space-y-1.5" aria-label="Seat map">
        {plan.rows.map((r, i) => (
          <div key={r.row} className="space-y-1.5">
            {r.area && r.area !== plan.rows[i - 1]?.area && <p className="pt-1 text-center text-xs font-medium">{r.area}{base !== undefined ? ` · ${formatKES(seatPrice(plan, base, `${r.row}1`))}` : ""}</p>}
            {!r.area && plan.rows[i - 1]?.area && <p className="pt-1 text-center text-xs font-medium">Standard{base !== undefined ? ` · ${formatKES(base)}` : ""}</p>}
            <div className="flex items-center justify-center gap-1.5">{side(r.row, "left")}<span className="w-4 shrink-0 text-xs font-semibold text-muted-foreground">{r.row}</span>
              {Array.from({ length: r.seats }, (_, k) => k + 1).map((num) => {
                const key = `${r.row}${num}`, look = plan.closed.includes(key) ? "closed" : taken.includes(key) ? "taken" : selected.includes(key) ? "on" : held.includes(key) ? "held" : "free", word = { free: "free", on: "selected", taken: "taken", held: "being paid for", closed: "closed" }[look], gap = r.aisleAfter === num ? "mr-5" : "";
                if (look === "closed" && !setup) return <span key={key} className={`${box} ${gap} shrink-0`} />;
                return <button key={key} type="button" disabled={look === "taken" || look === "held"} onClick={() => onToggle(key)} aria-pressed={look === "on"} aria-label={`Seat ${key}, ${word}`} title={`${key}, ${word}`} className={`${box} ${gap} shrink-0 rounded-md border text-xs font-medium transition-colors ${LOOK[look]}`} data-testid={`seat-${key}`}>{num}</button>;
              })}<span className={`w-4 shrink-0 ${plan.door ? "hidden sm:block" : ""}`} />{side(r.row, "right")}</div>
          </div>))}
      </div></div>
      <p className="text-center text-xs text-muted-foreground">Back, furthest from the screen</p>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">{plan.door && <span className="flex items-center gap-1"><DoorOpen className="h-3.5 w-3.5 text-primary" />Entrance</span>}<Key look="free">{setup ? "Open" : "Free"}</Key>{setup ? <Key look="closed">Closed</Key> : <><Key look="on">Selected</Key><Key look="taken">Taken</Key>{held.length > 0 && <Key look="held">Being paid for</Key>}</>}</div>
    </div>
  );
}
