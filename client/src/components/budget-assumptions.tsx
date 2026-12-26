import { useState } from "react";
import { BedDouble, Building2, CalendarRange, ChartLine, Receipt, Store, Users, UtensilsCrossed, Waves, Plus, Trash2, type LucideIcon } from "lucide-react";
import { isAppStream, periodOf, periodSum, type Assumptions, type Budget, type DriverSection, COST_CODES, BUDGET_MONTHS, addMonths } from "@shared/budget-model";
import { monthName, MonthBox, NumberBox, NumberField } from "@/components/budget-fields";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatKES } from "@/lib/format";

type Section = "dates" | "staff" | "rooms" | "food" | "shops" | "streams" | "costs" | "season" | "assets";
const n = (v: number | null) => v ?? 0;
const newId = (p: string, rows: { id: string }[]) => { let i = rows.length + 1; while (rows.some((r) => r.id === `${p}${i}`)) i++; return `${p}${i}`; };
const count = (v: number, one: string, many = `${one}s`) => `${v.toLocaleString("en-KE")} ${v === 1 ? one : many}`;
const COST_NAME = { utilities: "Utilities", maintenance: "Maintenance", marketing: "Marketing", insurance: "Insurance and licences", admin: "Administration" };

export function AssumptionCards({ value: a, budget, at, editable, onChange }: { value: Assumptions; budget: Budget; at: number; editable: boolean; onChange: (a: Assumptions) => void }) {
  const [open, setOpen] = useState<Section | null>(null);
  const lines = (codes: (c: string) => boolean) => periodSum(budget.months.map((_, i) => budget.lines.reduce((t, l) => t + (codes(l.code) ? l.amounts[i] : 0), 0)), at), m = monthName(budget.months[at]);
  const later = (p: { ytd: number; year: number }) => `YTD ${formatKES(p.ytd)}, full year ${formatKES(p.year)}`;
  const pay = lines((c) => c === "payroll"), food = lines((c) => ["restaurant", "bar", "movie_seats", "conference"].includes(c)), rent = periodSum(budget.parts.shop_rent, at), other = periodSum(budget.months.map((_, i) => a.streams.reduce((t, s) => t + (budget.parts[`s_${s.id}`]?.[i] ?? 0), 0)), at), costs = lines((c) => (COST_CODES as readonly string[]).includes(c));
  const occ = budget.drivers.find((d) => d.key === "occupancy")!, o = periodOf(occ, at), pc = (v: number) => `${Math.round(v * 10) / 10}%`;
  const cards: { key: Section; title: string; icon: LucideIcon; main: string; more: string }[] = [
    { key: "dates", title: "Dates", icon: CalendarRange, main: `Hotel opens ${monthName(a.openingMonth)}`, more: `Budget years ${a.startMonth.slice(0, 4)} to ${Number(a.startMonth.slice(0, 4)) + 2}` },
    { key: "staff", title: "Staffing", icon: Users, main: `${count(budget.people[at], "person", "people")}, ${formatKES(pay.month)} in ${m}`, more: later(pay) },
    { key: "rooms", title: "Rooms and occupancy", icon: BedDouble, main: occ.closed[at] ? `Not open in ${m}` : `${pc(o.month)} occupied in ${m}`, more: `YTD ${pc(o.ytd)}, full year ${pc(o.year)}` },
    { key: "food", title: "Restaurant, bar and events", icon: UtensilsCrossed, main: `${formatKES(food.month)} in ${m}`, more: later(food) },
    { key: "shops", title: "Shop rent", icon: Store, main: `${formatKES(rent.month)} in ${m}`, more: later(rent) },
    { key: "streams", title: "Other income", icon: Waves, main: `${formatKES(other.month)} in ${m}`, more: later(other) },
    { key: "costs", title: "Running costs", icon: Receipt, main: `${formatKES(costs.month)} in ${m}`, more: later(costs) },
    { key: "season", title: "Busy and quiet months", icon: ChartLine, main: `Busiest: ${longMonth(a.season.indexOf(Math.max(...a.season)))}`, more: `Quietest: ${longMonth(a.season.indexOf(Math.min(...a.season)))}` },
    { key: "assets", title: "Buildings, equipment and loan", icon: Building2, main: `Loan ${formatKES(a.loan.amount)}`, more: `${a.loan.rate}% a year over ${count(a.loan.years, "year")}` },
  ];
  const now = cards.find((c) => c.key === open), own = budget.drivers.reduce((t, d) => t + (d.section === (open as DriverSection) ? d.byHand.filter(Boolean).length : 0), 0);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <Card key={c.key} className="flex items-start gap-3 p-4" data-testid={`card-assumption-${c.key}`}>
            <c.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0 flex-1"><p className="text-xs text-muted-foreground">{c.title}</p><p className="mt-0.5 text-sm font-medium">{c.main}</p><p className="mt-0.5 text-xs text-muted-foreground">{c.more}</p></div>
            <Button variant="outline" size="sm" onClick={() => setOpen(c.key)} aria-label={`${editable ? "Change" : "View"} ${c.title.toLowerCase()}`} data-testid={`button-assumption-${c.key}`}>{editable ? "Change" : "View"}</Button>
          </Card>
        ))}
      </div>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-4xl">
          <DialogHeader><DialogTitle className="px-5 sm:px-0">{now?.title}</DialogTitle><DialogDescription>{open && HELP[open]}{own > 0 && ` ${count(own, "monthly value")} set in the table ${own === 1 ? "stays" : "stay"} as entered.`}</DialogDescription></DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-0.5 pb-1"><fieldset disabled={!editable} className="min-w-0">{open && <Fields section={open} a={a} set={(part) => onChange({ ...a, ...part })} editable={editable} />}</fieldset></div>
          <DialogFooter><Button onClick={() => setOpen(null)} data-testid="button-assumption-done">{editable ? "Done" : "Close"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const HELP: Record<Section, string> = {
  dates: "Rooms, restaurant, bar, events and running costs start in the opening month. Rent and other income follow their own start months.",
  staff: "Set the number, monthly salary and start month for each position. Leave the start month blank to start at opening.",
  rooms: "Year 1 to 3 run from the opening month. Occupancy moves evenly from the first month to the last month of each year.",
  food: "Restaurant sales come from seats filled plus meals for guests staying in the rooms.",
  shops: "A shop's rent counts from its start month. Leave the month blank until a start is agreed.",
  streams: "A line counts from its start month once price and units a month are both entered. A line you add counts under Other.",
  costs: "Yearly amounts from opening, spread evenly over the months. The last box is for each month before opening.",
  season: "1 is an average month, 1.18 is 18% busier. The yearly average occupancy stays as entered.",
  assets: "Depreciation and loan payments start in the opening month.",
};
const longMonth = (i: number) => new Date(Date.UTC(2026, i, 15)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
const two = "grid grid-cols-2 gap-3 sm:grid-cols-3";
/** One box on a phone's row or one cell of a wide row: the heading shows above it on phones only. */
const Cell = ({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) => <div className={`min-w-0 ${className}`}><span className="mb-1 block text-xs text-muted-foreground sm:hidden">{label}</span>{children}</div>;
const Heads = ({ grid, names }: { grid: string; names: string[] }) => <div className={`hidden gap-2 pb-1 text-xs text-muted-foreground sm:grid ${grid}`}>{names.map((h, i) => <span key={i} className={i ? "" : "text-left"}>{h}</span>)}</div>;

function Fields({ section, a, set, editable }: { section: Section; a: Assumptions; set: (p: Partial<Assumptions>) => void; editable: boolean }) {
  const row = <K extends "rooms" | "staff" | "shops" | "streams" | "assets">(k: K, i: number, part: Partial<Assumptions[K][number]>) => set({ [k]: a[k].map((x, j) => (j === i ? { ...x, ...part } : x)) } as any);
  // A removed row takes its monthly values with it, so a new row can't pick them up.
  const drop = (k: "rooms" | "staff" | "shops" | "streams" | "assets", i: number) => set({ [k]: a[k].filter((_, j) => j !== i), ...(a.monthly ? { monthly: Object.fromEntries(Object.entries(a.monthly).filter(([key]) => !key.startsWith(`${k}.${a[k][i].id}.`))) } : {}) } as any);
  const add = (k: "rooms" | "staff" | "shops" | "streams" | "assets", x: object, p: string) => set({ [k]: [...a[k], { id: newId(p, a[k]), ...x }] } as any);
  const Add = ({ k, x, p, children }: { k: "rooms" | "staff" | "shops" | "streams" | "assets"; x: object; p: string; children: string }) => (editable ? <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => add(k, x, p)} data-testid={`button-add-${k}`}><Plus className="mr-1 h-4 w-4" />{children}</Button> : null);
  const bin = (k: "rooms" | "staff" | "shops" | "streams" | "assets", i: number, name: string) => (editable ? <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${name}`} onClick={() => drop(k, i)} data-testid={`button-remove-${k}-${i}`}><Trash2 className="h-4 w-4" /></Button> : <span />);
  const nameBox = (k: "rooms" | "staff" | "shops" | "streams" | "assets", i: number, v: string, field: "name" | "position" = "name", label = "Name") => <Input aria-label={label} maxLength={80} value={v} className={v.trim() ? "" : "border-destructive"} onChange={(e) => row(k, i, { [field]: e.target.value } as any)} data-testid={`input-${k}-name-${i}`} />;
  const line = "gap-2 border-b border-border py-3 last:border-0 sm:items-center sm:py-1.5";

  switch (section) {
    case "dates": return (
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label>First financial year</Label>
          <Select value={a.startMonth.slice(0, 4)} onValueChange={(y) => set({ startMonth: `${y}-01` })}>
            <SelectTrigger aria-label="First financial year" data-testid="select-start-year"><SelectValue /></SelectTrigger>
            <SelectContent>{Array.from({ length: 7 }, (_, i) => String(Number(a.startMonth.slice(0, 4)) - 3 + i)).map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">The budget covers three financial years, January to December.</p></div>
        <div className="space-y-1.5"><Label>Hotel opens</Label><MonthBox required label="Hotel opens" value={a.openingMonth} onChange={(v) => v && set({ openingMonth: v })} testId="input-opening-month" />{(a.openingMonth < a.startMonth || a.openingMonth > addMonths(a.startMonth, BUDGET_MONTHS - 1)) && <p className="text-xs text-destructive">Choose a month inside the budget years.</p>}</div>
      </div>
    );
    case "staff": {
      const g = "sm:grid-cols-[minmax(0,1fr)_5rem_8rem_10rem_2.25rem]";
      return (
        <div>
          <Heads grid={g} names={["Position", "Number", "Monthly salary", "Start month", ""]} />
          {a.staff.map((s, i) => (
            <div key={s.id} className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] ${line} ${g}`} data-testid={`row-staff-${i}`}>
              <Cell label="Position" className="col-span-2 sm:col-span-1">{nameBox("staff", i, s.position, "position", "Position")}</Cell>
              <div className="self-end sm:order-last">{bin("staff", i, s.position)}</div>
              <Cell label="Number"><NumberBox label={`Number of ${s.position}`} value={s.count} max={1000} onChange={(v) => row("staff", i, { count: n(v) })} testId={`input-staff-count-${i}`} /></Cell>
              <Cell label="Monthly salary"><NumberBox label={`Monthly salary for ${s.position}`} value={s.salary} onChange={(v) => row("staff", i, { salary: n(v) })} testId={`input-staff-salary-${i}`} /></Cell>
              <Cell label="Start month (blank: at opening)" className="col-span-2 sm:col-span-1"><MonthBox label={`Start month for ${s.position}`} value={s.start} onChange={(v) => row("staff", i, { start: v })} testId={`input-staff-start-${i}`} /></Cell>
            </div>
          ))}
          <Add k="staff" p="p" x={{ position: "New position", count: 1, salary: 0, start: null }}>Add position</Add>
          <div className={`${two} mt-5`}>
            <NumberField label="Yearly pay rise %" value={a.payroll.raise} max={100} onChange={(v) => set({ payroll: { ...a.payroll, raise: n(v) } })} />
            <NumberField label="Employer contributions %" value={a.payroll.benefits} max={100} onChange={(v) => set({ payroll: { ...a.payroll, benefits: n(v) } })} />
            <NumberField label="NITA levy per person" value={a.payroll.nita} onChange={(v) => set({ payroll: { ...a.payroll, nita: n(v) } })} />
          </div>
        </div>
      );
    }
    case "rooms": {
      const g = "sm:grid-cols-[minmax(0,1fr)_6rem_9rem_2.25rem]";
      return (
        <div className="space-y-6">
          <div>
            <Heads grid={g} names={["Room type", "Rooms", "Rate a night", ""]} />
            {a.rooms.map((r, i) => (
              <div key={r.id} className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] ${line} ${g}`}>
                <Cell label="Room type" className="col-span-2 sm:col-span-1">{nameBox("rooms", i, r.name, "name", "Room type")}</Cell>
                <div className="self-end sm:order-last">{bin("rooms", i, r.name)}</div>
                <Cell label="Rooms"><NumberBox label={`Number of ${r.name}`} value={r.count} max={1000} onChange={(v) => row("rooms", i, { count: n(v) })} testId={`input-room-count-${i}`} /></Cell>
                <Cell label="Rate a night"><NumberBox label={`Rate for ${r.name}`} value={r.rate} onChange={(v) => row("rooms", i, { rate: n(v) })} testId={`input-room-rate-${i}`} /></Cell>
              </div>
            ))}
            <Add k="rooms" p="r" x={{ name: "New room type", count: 1, rate: 0 }}>Add room type</Add>
          </div>
          <div className="space-y-3">
            {a.occupancy.map((o, i) => (
              <div key={i} className="grid grid-cols-3 items-end gap-3">
                <NumberField label={`Year ${i + 1}: first month %`} value={o.from} max={100} onChange={(v) => set({ occupancy: a.occupancy.map((x, j) => (j === i ? { ...x, from: n(v) } : x)) })} testId={`input-occupancy-from-${i}`} />
                <NumberField label="Last month %" value={o.to} max={100} onChange={(v) => set({ occupancy: a.occupancy.map((x, j) => (j === i ? { ...x, to: n(v) } : x)) })} testId={`input-occupancy-to-${i}`} />
                <NumberField label="Day-use %" value={a.dayUse[i]} max={100} onChange={(v) => set({ dayUse: a.dayUse.map((x, j) => (j === i ? n(v) : x)) as any })} />
              </div>
            ))}
            <div className="grid grid-cols-1 sm:grid-cols-3"><NumberField label="Day-use rate, % of room rate" value={a.dayUseRate} max={100} onChange={(v) => set({ dayUseRate: n(v) })} /></div>
          </div>
        </div>
      );
    }
    case "food": {
      const block = (title: string, k: "restaurant" | "bar" | "movie" | "conference", fields: [string, string, number?][]) => (
        <section><h3 className="mb-2 text-sm font-semibold">{title}</h3><div className={two + " items-end"}>{fields.map(([f, label, max]) => <NumberField key={f} label={label} max={max} value={(a[k] as any)[f]} onChange={(v) => set({ [k]: { ...a[k], [f]: n(v) } } as any)} testId={`input-${k}-${f}`} />)}</div></section>
      );
      return (
        <div className="space-y-6">
          {block("Restaurant", "restaurant", [["seats", "Seats", 1000], ["sittings", "Sittings a day", 20], ["share", "Seats filled %", 100], ["perNight", "Meals per occupied room-night", 20], ["spend", "Spend per meal (KES)"], ["foodCost", "Food cost, % of sales", 100]])}
          {block("Bar", "bar", [["patrons", "Customers a day", 10000], ["spend", "Spend each (KES)"], ["markup", "Markup on cost %", 1000]])}
          {block("Movie room", "movie", [["seatsSold", "Seats sold per show", 1000], ["shows", "Shows per weekend day", 20], ["price", "Ticket price (KES)"]])}
          {block("Conference", "conference", [["events", "Events a month", 100], ["delegates", "Guests per event", 10000], ["minimum", "Minimum guests charged", 10000], ["rate", "Rate per guest (KES)"]])}
        </div>
      );
    }
    case "shops": {
      const g = "sm:grid-cols-[minmax(0,1fr)_10rem_11rem_2.25rem]";
      return (
        <div>
          <Heads grid={g} names={["Shop", "Monthly rent (KES)", "Start month", ""]} />
          {a.shops.map((s, i) => (
            <div key={s.id} className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] ${line} ${g}`} data-testid={`row-shop-${i}`}>
              <Cell label="Shop">{nameBox("shops", i, s.name, "name", "Shop")}</Cell>
              <Cell label="Monthly rent (KES)"><NumberBox label={`Rent for ${s.name}`} value={s.rent} onChange={(v) => row("shops", i, { rent: n(v) })} testId={`input-shop-rent-${i}`} /></Cell>
              <div className="self-end sm:order-last">{bin("shops", i, s.name)}</div>
              <Cell label="Start month" className="col-span-2 sm:col-span-1"><MonthBox label={`Start month for ${s.name}`} value={s.start} onChange={(v) => row("shops", i, { start: v })} testId={`input-shop-start-${i}`} /></Cell>
            </div>
          ))}
          <Add k="shops" p="shop-" x={{ name: "New shop", rent: 0, start: null }}>Add shop</Add>
        </div>
      );
    }
    case "streams": {
      const g = "sm:grid-cols-[minmax(0,1fr)_6.5rem_6rem_9.5rem_4.5rem_2.25rem]";
      return (
        <div>
          <Heads grid={g} names={["Income", "Price (KES)", "Units a month", "Start month", "Cost %", ""]} />
          {a.streams.map((s, i) => (
            <div key={s.id} className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] ${line} ${g}`} data-testid={`row-stream-${i}`}>
              <Cell label="Income" className="col-span-2 sm:col-span-1">{isAppStream(s.id) ? <span className="block text-sm">{s.name}</span> : nameBox("streams", i, s.name, "name", "Income")}{s.unit && <span className="mt-0.5 block text-xs text-muted-foreground">Unit: {s.unit}</span>}</Cell>
              <div className="self-end sm:order-last sm:self-center">{!isAppStream(s.id) && bin("streams", i, s.name)}</div>
              <Cell label="Price (KES)"><NumberBox empty label={`Price for ${s.name}`} value={s.price} onChange={(v) => row("streams", i, { price: v })} testId={`input-stream-price-${s.id}`} /></Cell>
              <Cell label="Units a month"><NumberBox empty label={`Units a month for ${s.name}`} value={s.volume} max={100000} onChange={(v) => row("streams", i, { volume: v })} testId={`input-stream-volume-${s.id}`} /></Cell>
              <Cell label="Start month" className="col-start-1 sm:col-start-auto"><MonthBox label={`Start month for ${s.name}`} value={s.start} onChange={(v) => row("streams", i, { start: v })} testId={`input-stream-start-${s.id}`} /></Cell>
              <Cell label="Cost %"><NumberBox label={`Direct cost % for ${s.name}`} value={s.costPct} max={100} onChange={(v) => row("streams", i, { costPct: n(v) })} /></Cell>
            </div>
          ))}
          <Add k="streams" p="x" x={{ name: "New income", unit: "", price: null, volume: null, start: null, costPct: 0 }}>Add income</Add>
        </div>
      );
    }
    case "costs": {
      const g = "sm:grid-cols-[minmax(0,1fr)_7.5rem_7.5rem_7.5rem_8rem]";
      return (
        <div>
          <Heads grid={g} names={["Cost", "Year 1", "Year 2", "Year 3", "Before opening"]} />
          {COST_CODES.map((c) => {
            const v = a.costs[c], put = (part: Partial<typeof v>) => set({ costs: { ...a.costs, [c]: { ...v, ...part } } });
            return (
              <div key={c} className={`grid grid-cols-2 ${line} ${g}`}>
                <span className="col-span-2 text-sm font-medium sm:col-span-1 sm:font-normal">{COST_NAME[c]}</span>
                {[0, 1, 2].map((y) => <Cell key={y} label={`Year ${y + 1}`}><NumberBox label={`${COST_NAME[c]}, year ${y + 1}`} value={v.annual[y]} onChange={(x) => put({ annual: v.annual.map((o, j) => (j === y ? n(x) : o)) as any })} testId={`input-cost-${c}-${y}`} /></Cell>)}
                <Cell label="Each month before opening"><NumberBox label={`${COST_NAME[c]}, each month before opening`} value={v.before} onChange={(x) => put({ before: n(x) })} testId={`input-cost-${c}-before`} /></Cell>
              </div>
            );
          })}
          <div className="mt-5 grid grid-cols-2 items-end gap-3">
            <NumberField label="Booking commission %" value={a.commission.rate} max={100} onChange={(v) => set({ commission: { ...a.commission, rate: n(v) } })} />
            <NumberField label="Rooms booked through agents %" value={a.commission.share} max={100} onChange={(v) => set({ commission: { ...a.commission, share: n(v) } })} />
          </div>
        </div>
      );
    }
    case "season": return <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{a.season.map((s, i) => <NumberField key={i} label={longMonth(i)} value={s} max={5} onChange={(v) => set({ season: a.season.map((x, j) => (j === i ? n(v) : x)) })} testId={`input-season-${i}`} />)}</div>;
    case "assets": {
      const g = "sm:grid-cols-[minmax(0,1fr)_11rem_7rem_2.25rem]";
      return (
        <div>
          <Heads grid={g} names={["Asset", "Cost (KES)", "Years of use", ""]} />
          {a.assets.map((x, i) => (
            <div key={x.id} className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] ${line} ${g}`}>
              <Cell label="Asset" className="col-span-2 sm:col-span-1">{nameBox("assets", i, x.name, "name", "Asset")}</Cell>
              <div className="self-end sm:order-last">{bin("assets", i, x.name)}</div>
              <Cell label="Cost (KES)"><NumberBox label={`Cost of ${x.name}`} value={x.cost} onChange={(v) => row("assets", i, { cost: n(v) })} /></Cell>
              <Cell label="Years of use"><NumberBox label={`Years of use for ${x.name}`} value={x.years} max={50} onChange={(v) => row("assets", i, { years: Math.max(1, n(v)) })} /></Cell>
            </div>
          ))}
          <Add k="assets" p="a" x={{ name: "New asset", cost: 0, years: 5 }}>Add asset</Add>
          <div className={`${two} mt-5 items-end`}>
            <NumberField label="Loan (KES)" value={a.loan.amount} onChange={(v) => set({ loan: { ...a.loan, amount: n(v) } })} testId="input-loan-amount" />
            <NumberField label="Interest % a year" value={a.loan.rate} max={100} onChange={(v) => set({ loan: { ...a.loan, rate: n(v) } })} />
            <NumberField label="Years to repay" value={a.loan.years} max={40} onChange={(v) => set({ loan: { ...a.loan, years: Math.max(0.5, n(v)) } })} />
          </div>
        </div>
      );
    }
  }
}
