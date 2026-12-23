import { Building2, FileSignature, Link2, PiggyBank, Receipt, Store, Users, Wallet, Zap } from "lucide-react";

export type TenancySlug = "" | "list" | "shops" | "leases" | "invoices" | "payments" | "deposits" | "readings" | "shpms-link";
/** The pages of the Tenants menu. One access right ("tenants") covers them all. */
export const TENANCY_SECTIONS: readonly { slug: TenancySlug; title: string; icon: any; description?: string }[] = [
  { slug: "", title: "Overview", icon: Building2, description: "What each tenant pays, has paid and still owes." },
  { slug: "list", title: "Tenant list", icon: Users },
  { slug: "shops", title: "Shops", icon: Store },
  { slug: "leases", title: "Leases", icon: FileSignature },
  { slug: "invoices", title: "Rent & electricity invoices", icon: Receipt },
  { slug: "payments", title: "Payments", icon: Wallet },
  { slug: "deposits", title: "Deposits", icon: PiggyBank, description: "Shop deposits tenants have paid. They are held, not counted as income." },
  { slug: "readings", title: "Electricity readings", icon: Zap },
  { slug: "shpms-link", title: "SHPMS link", icon: Link2 },
];
export const tenancyUrl = (slug: string) => (slug ? `/tenants/${slug}` : "/tenants");
