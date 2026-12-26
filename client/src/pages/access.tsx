import { useLocation } from "wouter";
import { AccessLogList } from "@/components/access/log";
import { PermissionMatrix } from "@/components/access/matrix";
import { UserAccess } from "@/components/access/people";
import { Roles } from "@/components/access/roles";
import { PageHeader } from "@/components/stat-card";
import { screenAt } from "@shared/access-codes";
import NotFound from "@/pages/not-found";

const PAGES: Record<string, () => JSX.Element> = { roles: Roles, matrix: PermissionMatrix, people: UserAccess, log: AccessLogList };
export default function AccessPage() {
  const [location] = useLocation(), Page = PAGES[location.split("/")[2]];
  if (!Page) return <NotFound />;
  return <div className="w-full space-y-4 p-4 sm:p-6"><PageHeader title={screenAt(location)!.name} /><Page /></div>;
}
