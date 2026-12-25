// Keeps stock for the hotel's own use apart from stock for sale. An item is always one or the other; only internal stock can be loaned.
import { Checkbox } from "@/components/ui/checkbox";

export type Use = { internalUse: boolean; loanable: boolean };

/** `internal`: true = internal use, false = for sale, null = not chosen yet. */
export function StockUse({ internal, loanable, onChange, disabled = false, id }: { internal: boolean | null; loanable: boolean; onChange: (use: Use) => void; disabled?: boolean; id: string }) {
  const tick = (key: string, label: string, checked: boolean, off: boolean, change: () => void) => (
    <label htmlFor={`${id}-${key}`} className={`flex items-center gap-2 whitespace-nowrap text-[13px] font-medium ${off ? "text-muted-foreground" : "cursor-pointer"}`}>
      <Checkbox id={`${id}-${key}`} checked={checked} disabled={off} onCheckedChange={change} data-testid={`checkbox-${id}-${key}`} />{label}
    </label>
  );
  return (
    <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-8" role="group" aria-label="What this stock is for" data-testid={`${id}-use`}>
      {/* Ticking one of the first two clears the other; the ticked one stays until the other is chosen. */}
      {tick("sale", "For sale", internal === false, disabled, () => internal !== false && onChange({ internalUse: false, loanable: false }))}
      {tick("internal", "Internal use", internal === true, disabled, () => internal !== true && onChange({ internalUse: true, loanable: false }))}
      {tick("loan", "Can be loaned", loanable, disabled || !internal, () => onChange({ internalUse: true, loanable: !loanable }))}
    </div>
  );
}
