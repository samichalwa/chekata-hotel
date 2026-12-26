import { Input } from "@/components/ui/input";

/** "This to that": two dates or months that stay on one line, on phones too. */
export function DatePair({ type = "date", from, to, onFrom, onTo, ids }: { type?: "date" | "month"; from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void; ids: [string, string] }) {
  const box = "min-w-0 flex-1 px-2 text-sm sm:w-40 sm:flex-none sm:px-3"
    // A long month name leaves no room for the calendar picture on a phone, so the whole box opens the calendar instead.
    + (type === "month" ? " relative max-sm:[&::-webkit-calendar-picker-indicator]:absolute max-sm:[&::-webkit-calendar-picker-indicator]:inset-0 max-sm:[&::-webkit-calendar-picker-indicator]:h-full max-sm:[&::-webkit-calendar-picker-indicator]:w-full max-sm:[&::-webkit-calendar-picker-indicator]:opacity-0" : "");
  return (
    <div className="order-1 flex w-full items-center gap-2 sm:order-none sm:w-auto sm:gap-3">
      <Input type={type} aria-label="From" value={from} onChange={(e) => onFrom(e.target.value)} className={box} data-testid={ids[0]} />
      <span className="text-xs text-muted-foreground">to</span>
      <Input type={type} aria-label="To" value={to} onChange={(e) => onTo(e.target.value)} className={box} data-testid={ids[1]} />
    </div>
  );
}
