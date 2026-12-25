/** How far back each list on the item and store cards goes, in records. */
export const CARD_ROWS = 200;
export const ITEM_CODE_KINDS = ["Barcode", "Supplier code", "Part number", "Model number", "Other"] as const;

/** Rows, or the right someone needs to see them. */
export type CardRows<T> = { rows: T[]; needs?: undefined } | { needs: string; rows?: undefined };
export type ItemCard = {
  id: number; code: string; name: string; category: string | null; unit: string; active: boolean; /** Never sold by the Hotel Shop. */ internalUse: boolean; /** May go out on an approved loan. */ loanable: boolean; /** Issued on loan and not back yet. */ onLoan: number; /** Of those, past their return-by date. */ overdue: number; notes: string | null;
  barcode: string | null; codes: { kind: string; code: string }[];
  balance: number; value: number; cost: number; minLevel: number | null; maxLevel: number | null; reorderLevel: number; onOrder: number;
  sellingPrice: number | null; inShop: boolean; onSale: boolean; mayPrice: boolean; costLocked: boolean;
  stores: { storeId: number; store: string; location: string | null; shelf: string | null; bin: string | null; balance: number }[];
  lastPurchase: { at: number; price: number } | null; lastSale: { at: number; price: number } | null;
  gl: { assetId: number | null; expenseId: number | null; cogsId: number | null; asset: string | null; expense: string | null; cogs: string | null; shopCogs: string | null; income: string | null };
  purchaseOrders: CardRows<{ number: string; at: number; status: string; supplier: string | null; quantity: number; received: number; unitCost: number }>;
  purchaseRequisitions: CardRows<{ number: string; at: number; status: string; by: string; quantity: number; unitCost: number }>;
  internal: CardRows<{ number: string; at: number; status: string; type: string; by: string; department: string | null; store: string; requested: number; issued: number; returned: number; returnBy: string | null; daysLeft: number | null; unitCost: number | null }>;
  purchases: CardRows<{ number: string; at: number; supplier: string | null; order: string | null; store: string; quantity: number; unitCost: number }>;
  sales: CardRows<{ number: string; at: number; voided: boolean; customer: string | null; quantity: number; price: number; amount: number; cost: number }>;
  movements: CardRows<{ at: number; store: string; type: string; in: boolean; quantity: number; balance: number; unitCost: number; by: string; note: string | null }>;
};

export type StoreCard = {
  id: number; code: string | null; name: string; type: string | null; costCentre: string | null; storekeeperUserId: number | null; storekeeper: string | null; location: string | null; description: string | null; active: boolean; isShop: boolean;
  /** Items with a balance, their worth at purchase cost, and what needs attention. */
  summary: { items: number; value: number; low: number; noCost: number; lastMovement: number | null };
  byCategory: { category: string | null; items: number; value: number }[];
  /** The last 30 days, by kind of movement, at the cost recorded on each movement. */
  recent: { type: string; in: boolean; entries: number; value: number }[];
  items: { id: number; code: string; name: string; category: string | null; unit: string; shelf: string | null; bin: string | null; balance: number; cost: number; value: number; low: boolean }[];
  movements: CardRows<{ at: number; item: string; type: string; in: boolean; quantity: number; balance: number; unitCost: number; by: string }>;
};
