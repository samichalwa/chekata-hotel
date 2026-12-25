// Hotel Shop: goods, printing services, counter sales and online orders. One `shop_orders` row is either a
// counter sale (sold at once) or an online order (sold when it is paid or charged to a room).
export const SHOP_STAGES = ["new", "preparing", "ready", "completed", "cancelled"] as const;
export type ShopStage = typeof SHOP_STAGES[number];
export const SHOP_PAY_METHODS = ["cash", "mpesa", "card", "room"] as const;
export type ShopPayMethod = typeof SHOP_PAY_METHODS[number];
export const SHOP_METHOD_LABEL: Record<string, string> = { cash: "Cash", mpesa: "M-Pesa", card: "Card", room: "Charged to room" };
export const stageLabel = (s: ShopStage, fulfilment?: string) =>
  ({ new: "Pending", preparing: "Preparing", ready: fulfilment === "delivery" ? "Out for delivery" : "Ready for pickup", completed: fulfilment === "delivery" ? "Delivered" : "Collected", cancelled: "Cancelled" })[s];

export interface ShopSettings {
  storeId: number | null; // the store the shop sells from
  assetAccountId: number | null; // stock account given to new shop items
  cogsAccountId: number | null; // cost of goods sold; empty = the cost is not posted to Finance
  onlineOpen: boolean;
  onlineNote: string;
  hours: string;
  allowRoomCharge: boolean; // online orders
  allowPayOnCollection: boolean;
  roomChargeLimit: number; // most a guest may have unpaid on the room from the shop, 0 = no limit
  deliveryFee: number;
  keepFilesDays: number;
  maxOpenOrders: number; // unpaid online orders per phone number
  receiptWidth: 58 | 80;
  receiptFooter: string;
}
export const SHOP_DEFAULTS: ShopSettings = {
  storeId: null, assetAccountId: null, cogsAccountId: null, onlineOpen: false, onlineNote: "", hours: "", allowRoomCharge: true, allowPayOnCollection: true,
  roomChargeLimit: 0, deliveryFee: 0, keepFilesDays: 7, maxOpenOrders: 3, receiptWidth: 80, receiptFooter: "Thank you for shopping with us.",
};

export interface ShopProduct {
  id: number; kind: "goods" | "service"; name: string; category: string; sku: string | null; barcode: string | null; otherCodes: string[]; price: number; unit: string;
  cost?: number; description: string | null; imageUrl: string | null; online: boolean; quick: boolean; needsFile: boolean; active: boolean; /** The stock item is for internal use, so it is off sale. */ internalUse: boolean;
  inventoryItemId: number | null; reorderLevel: number; onHand: number | null; available: number | null; // null for services
}
export interface ShopLine { id: number; productId: number; name: string; kind: string; category: string; unit: string; quantity: number; unitPrice: number; amount: number; note: string | null; unitCost?: number }
export interface ShopFile { id: number; name: string; size: number; removed: boolean }
export interface ShopOrder {
  id: number; orderNo: string; channel: "counter" | "online"; stage: ShopStage; fulfilment: "counter" | "pickup" | "delivery";
  customerType: "guest" | "walk_in"; customerName: string | null; phone: string | null; email: string | null; bookingId: number | null; roomName: string | null;
  subtotal: number; deliveryFee: number; total: number; payChoice: string | null; payStatus: "unpaid" | "checking" | "paid" | "room" | "voided";
  payMethod: string | null; paymentReference: string | null; tendered: number | null; note: string | null; cancelReason: string | null;
  soldAt: number | null; soldBy: string | null; voidedAt: number | null; voidedBy: string | null; voidReason: string | null; createdAt: number;
  lines: ShopLine[]; files: ShopFile[]; document: { id: number; token: string | null } | null;
  mpesa?: { id: number; code: string; amount: number; payerName: string | null; recipientOk: boolean } | null;
}
export const SHOP_FILE_TYPES: Record<string, string> = { pdf: "PDF", jpg: "photo", jpeg: "photo", png: "photo", docx: "Word", xlsx: "Excel", pptx: "PowerPoint" };
export const SHOP_FILE_MAX = 10 * 1024 * 1024;
