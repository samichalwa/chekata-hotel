/** Marks a field that must be filled in. Goes straight after the field's name. */
export const Req = () => <span className="text-destructive" title="Required"><span aria-hidden="true"> *</span><span className="sr-only"> (required)</span></span>;

/** Beside a greyed-out button: names what is still missing. Shows nothing once the form is complete. */
export function StillNeeded({ fields }: { fields: (string | false | null | undefined | "" | 0)[] }) {
  const left = fields.filter(Boolean) as string[];
  if (!left.length) return null;
  return <p className="mr-auto self-center text-left text-sm text-muted-foreground" role="status" data-testid="text-still-needed">Still needed: {left.join(", ")}</p>;
}
