// What a store can still issue: its stock less what is already promised.
export type Available = {
  storeId: number; itemId: number; inStock: number;
  /** On approved requisitions the storekeeper has not issued yet. */
  booked: number;
  /** On Hotel Shop orders that are not paid yet. */
  shop: number;
  available: number;
};
const q = (v: number) => (Math.round(v * 100) / 100).toLocaleString("en-KE");
/** "20 in stock, 8 booked on approved requisitions". Empty when nothing is promised. */
export const whyLess = (a: Available) => (a.booked || a.shop ? [`${q(a.inStock)} in stock`, a.booked ? `${q(a.booked)} booked on approved requisitions` : "", a.shop ? `${q(a.shop)} on shop orders` : ""].filter(Boolean).join(", ") : "");
export const qtyText = q;
