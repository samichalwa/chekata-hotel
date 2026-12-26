import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AccessLog as Log } from "@shared/access-types";
import { CodeNames, found, useRegister } from "@/components/access/parts";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const when = (at: number) => new Date(at).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const MISSING: Record<string, string> = { access: "User access", permission: "Permission", both: "User access and permission" };
export function AccessLogList() {
  const { data, isLoading } = useQuery<Log>({ queryKey: ["/api/access/log"], refetchOnMount: "always" }), { names } = useRegister(), [search, setSearch] = useState("");
  const changes = (data?.changes ?? []).filter((c) => found(search, c.by, c.target, c.code, c.change)), denials = (data?.denials ?? []).filter((d) => found(search, d.person, d.access, d.permission));
  const none = (n: number, cols: number, text: string) => !isLoading && !n && <TableRow><TableCell colSpan={cols} className="text-center text-muted-foreground">{text}</TableCell></TableRow>;
  return (
    <Card className="space-y-3 p-3 sm:p-4">
      <Tabs defaultValue="changes" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2"><TabsList><TabsTrigger value="changes" data-testid="tab-access-changes">Changes</TabsTrigger><TabsTrigger value="refused" data-testid="tab-access-refused">Refused</TabsTrigger></TabsList>
          <Input className="w-full sm:w-64" placeholder="Search by person or code" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-log" /></div>
        <CodeNames names={names} idle="The latest 200 of each. Point at or tap a code to see its name.">
          <TabsContent value="changes" className="mt-0"><Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Person or role</TableHead><TableHead>Code</TableHead><TableHead>Change</TableHead><TableHead>By</TableHead></TableRow></TableHeader>
            <TableBody>{changes.map((c) => <TableRow key={c.id} data-code={c.code} data-testid={`row-change-${c.id}`}><TableCell className="whitespace-nowrap">{when(c.at)}</TableCell><TableCell>{c.target}</TableCell><TableCell className="font-mono">{c.code === "-" ? "" : c.code}</TableCell><TableCell>{c.change}</TableCell><TableCell>{c.by}</TableCell></TableRow>)}{none(changes.length, 5, "No changes.")}</TableBody>
          </Table></TabsContent>
          <TabsContent value="refused" className="mt-0"><Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Person</TableHead><TableHead>User access</TableHead><TableHead>Permission</TableHead><TableHead>Missing</TableHead></TableRow></TableHeader>
            <TableBody>{denials.map((d) => <TableRow key={d.id} data-code={d.permission} data-testid={`row-refused-${d.id}`}><TableCell className="whitespace-nowrap">{when(d.at)}</TableCell><TableCell>{d.person}</TableCell><TableCell className="font-mono">{d.access}</TableCell><TableCell className="font-mono">{d.permission}</TableCell><TableCell>{MISSING[d.missing] ?? d.missing}</TableCell></TableRow>)}{none(denials.length, 5, "Nobody has been refused.")}</TableBody>
          </Table></TabsContent>
        </CodeNames>
      </Tabs>
    </Card>
  );
}
