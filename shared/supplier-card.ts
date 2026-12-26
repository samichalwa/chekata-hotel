import type { CardRows } from "./item-card";

export const SUPPLIER_STATUSES = [["active", "Active"], ["on_hold", "On hold"], ["inactive", "Inactive"], ["blacklisted", "Blacklisted"]] as const;
export const SUPPLIER_TYPES = [["inventory", "Inventory"], ["service", "Service"], ["both", "Both"]] as const;
export const PAYMENT_TERMS = ["COD", "Net 15", "Net 30", "Net 60"] as const;
const label = (list: readonly (readonly [string, string])[], v: string | null | undefined) => list.find(([k]) => k === v)?.[1] ?? v ?? "";
export const supplierStatus = (v: string | null | undefined) => label(SUPPLIER_STATUSES, v ?? "active");
export const supplierType = (v: string | null | undefined) => label(SUPPLIER_TYPES, v ?? "both");
/** Stock orders need a supplier of goods, direct expense orders one of services. */
export const supplies = (type: string | null | undefined, order: string) => !type || type === "both" || type === (order === "stock" ? "inventory" : "service");

export type SupplierBank = { name: string | null; branch: string | null; accountName: string | null; accountNumber: string | null };
export type SupplierCard = {
  id: number; code: string | null; name: string; type: string; category: string | null; status: string; registrationNumber: string | null; kraPin: string | null; notes: string | null;
  contact: string | null; phone: string | null; email: string | null; address: string | null; paymentTerms: string | null; leadDays: number | null;
  expenseAccountId: number | null; payableAccountId: number | null; expenseAccount: string | null; payableAccount: string | null;
  /** Bank details and money owed need the right to see supplier bills. */
  bank: { details: SupplierBank; needs?: undefined } | { needs: string; details?: undefined };
  money: { balance: number; overdue: number; year: number; total: number; credit: number; needs?: undefined } | { needs: string };
  orders: CardRows<{ number: string; at: number; type: string; status: string; amount: number; received: number }>;
  bills: CardRows<{ number: string; invoice: string; date: string; due: string; status: string; total: number; balance: number }>;
  /** Items linked by hand, with this supplier's own code, plus anything ordered from them. */
  items: { itemId: number; code: string; name: string; unit: string; sku: string | null; linked: boolean; lastPrice: number | null; lastAt: number | null }[];
};
export type SupplierOptions = {
  categories: { code: string; label: string; active: number; expenseId?: number | null; payableId?: number | null }[]; expense: { id: number; code: string; name: string }[]; payable: { id: number; code: string; name: string }[]; items: { id: number; code: string; name: string }[];
};
