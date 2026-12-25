// Hotel Shop, staff side. Each tab is its own access right (shared/functions.ts).
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/stat-card";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { canAccess, permissionsOf, useCurrentUser } from "@/hooks/use-auth";
import { usePageTab } from "@/lib/page-tab";
import { Till } from "@/components/shop/till";
import { OnlineOrders } from "@/components/shop/orders";
import { Sales } from "@/components/shop/sales";
import { Products } from "@/components/shop/products";
import { Stock } from "@/components/shop/stock";
import { ShopReports } from "@/components/shop/reports";
import { Setup } from "@/components/shop/setup";

const TABS = [
  { id: "till", label: "Till", view: Till }, { id: "orders", label: "Online orders", view: OnlineOrders }, { id: "sales", label: "Sales", view: Sales }, { id: "products", label: "Items & services", view: Products },
  { id: "stock", label: "Stock & restocking", view: Stock }, { id: "reports", label: "Shop reports", view: ShopReports }, { id: "setup", label: "Shop setup", view: Setup },
];

export default function ShopPage() {
  const [tab, setTab] = usePageTab("/shop", "till");
  const { data: user } = useCurrentUser();
  const { data: waiting } = useQuery<{ count: number }>({ queryKey: ["/api/shop/orders/pending-count"], refetchInterval: 20_000, enabled: canAccess(user, "shop") || permissionsOf(user).includes("shop:orders") });
  const { data: store } = useQuery<{ allowed: boolean; message?: string }>({ queryKey: ["/api/shop/store-access"], refetchOnMount: "always" });
  if (store && !store.allowed) return <div className="space-y-4 p-4 md:p-6"><PageHeader title="Hotel Shop" /><Card className="p-6 text-sm" data-testid="text-no-store">{store.message}</Card></div>;
  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader title="Hotel Shop" />
      <Tabs page value={tab} onValueChange={setTab}>
        <TabsList className="h-auto flex-wrap">{TABS.map((t) => <TabsTrigger key={t.id} value={t.id} data-testid={`tab-shop-${t.id}`}>{t.label}{t.id === "orders" && !!waiting?.count && <Badge variant="destructive" className="ml-1.5" data-testid="badge-new-orders">{waiting.count}</Badge>}</TabsTrigger>)}</TabsList>
        {TABS.map((t) => <TabsContent key={t.id} value={t.id} className="pt-3"><t.view /></TabsContent>)}
      </Tabs>
    </div>
  );
}
