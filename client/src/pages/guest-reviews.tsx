import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { errText } from "@/lib/api-error";

/** Reviews are kept on their own site; this signs the staff member in there. */
export default function GuestReviewsPage() {
  const [error, setError] = useState("");
  const started = useRef(false);
  // The reviews site can't show inside a split screen, so there it opens in its own tab.
  const split = window.self !== window.top;
  const open = async () => {
    setError("");
    const tab = split ? window.open("", "_blank") : window;
    try { (tab ?? window.top!).location.replace((await (await apiRequest("GET", "/api/guest-reviews/open")).json()).url); }
    catch (e) { if (split) tab?.close(); setError(errText(e)); }
  };
  useEffect(() => { if (!split && !started.current) { started.current = true; void open(); } }, []);
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Guest Reviews" description={error ? "The reviews could not be opened." : split ? "Reviews open in a new tab." : "Opening reviews…"} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      {(error || split) && <Button size="sm" onClick={open}>{error ? "Try again" : "Open reviews"}</Button>}
    </div>
  );
}
