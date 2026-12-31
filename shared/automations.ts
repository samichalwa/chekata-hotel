import { z } from "zod";

// Settings for the Automations screen. Everything is off until switched on there, except the staff-only review, loan, supplier bill and late delivery alerts.
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM");
const text = z.string().trim().min(10, "The message is too short").max(480, "The message is too long");

// ---------- room cleaning ----------
export const CLEAN_GROUPS = { linen: "Linen", toiletries: "Toiletries", cleaning: "Cleaning", tidiness: "Tidiness", working: "Everything working" } as const;
export type CleanGroup = keyof typeof CLEAN_GROUPS;
/** One line of the cleaning checklist. Pieces: linen changed, or toiletries normally put out. A linked stock item is what the app requests when a toiletry is used. Linen is changed, not used up, so it never has one. */
export const cleanItemSchema = z.object({
  id: z.string().min(1).max(40), group: z.enum(["linen", "toiletries", "cleaning", "tidiness", "working"]), name: z.string().trim().min(2, "Name every checklist item").max(80),
  daily: z.boolean().default(true), pieces: z.number().int("Pieces must be a whole number").min(1, "Pieces must be 1 or more").max(50).default(1), itemId: z.number().int().positive().nullable().default(null),
}).transform((i) => i.group === "toiletries" ? i : { ...i, itemId: null });
export type CleanItem = z.infer<typeof cleanItemSchema>;
const line = (group: CleanGroup, name: string, daily = true, pieces = 1): CleanItem => ({ id: `${group}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, group, name, daily, pieces, itemId: null });
export const DEFAULT_CHECKLIST: CleanItem[] = [
  line("linen", "Bed sheets", true, 2), line("linen", "Pillowcases", true, 2), line("linen", "Bath towels", true, 2),
  line("toiletries", "Soap"), line("toiletries", "Toilet paper"), line("toiletries", "Drinking water", true, 2),
  line("cleaning", "Bathroom"), line("cleaning", "Floor"), line("cleaning", "Surfaces"), line("cleaning", "Windows", false), line("cleaning", "Bins"),
  line("tidiness", "Bed made"), line("tidiness", "Furniture in place"), line("tidiness", "Nothing left behind", false),
  line("working", "Lights"), line("working", "TV", false), line("working", "Sockets", false), line("working", "Shower"), line("working", "Toilet"), line("working", "Door lock", false), line("working", "Wi-Fi", false),
];
/** Set under Housekeeping, Setup. The rest of the Automations screen leaves these alone. */
export const cleaningSetupShape = {
  hkCheckOn: z.boolean().default(true), // a second person passes each room
  hkDailyOn: z.boolean().default(true),
  hkDailyTime: time.default("08:00"),
  hkLinenNights: z.number().int("Enter whole nights").min(1, "Enter 1 to 14 nights").max(14, "Enter 1 to 14 nights").default(3),
  hkLaundryOn: z.boolean().default(true),
  hkStoreId: z.number().int().positive().nullable().default(null),
  hkExpenseAccountId: z.number().int().positive().nullable().default(null),
  hkChecklist: z.array(cleanItemSchema).min(1, "Keep at least one checklist item").max(60).default(DEFAULT_CHECKLIST),
};
export const cleaningSetupSchema = z.object(cleaningSetupShape);
export type CleaningSetup = z.infer<typeof cleaningSetupSchema>;

export type CleanKind = "checkout" | "vacant" | "daily" | "request";
export const CLEAN_KIND: Record<CleanKind, string> = { checkout: "Guest checked out", vacant: "Full clean", daily: "Daily clean", request: "Guest request" };
export type CleanStage = "to_clean" | "cleaning" | "to_check" | "passed" | "declined" | "missed" | "cancelled";
export const CLEAN_STAGE: Record<CleanStage, string> = { to_clean: "To clean", cleaning: "Cleaning", to_check: "To check", passed: "Ready", declined: "Guest declined", missed: "Missed", cancelled: "Cancelled" };
/** What was recorded for one checklist line. Used: toiletries put in the room. Replace: linen pieces that were torn or missing. New ones are asked for on an ordinary internal requisition. */
export type CleanResult = { id: string; group: CleanGroup; name: string; done: boolean; note: string | null; pieces: number; itemId: number | null; used: number; replace: number; replaceWhy: string | null; issueId: number | null };

/** The lines that apply to one clean. A daily clean skips linen until it is due, and a guest request only covers toiletries put out. */
export const linesFor = (list: CleanItem[], kind: CleanKind, linenDue: boolean) =>
  list.filter((i) => kind === "request" ? i.group === "toiletries" : kind === "daily" ? (i.group === "linen" ? linenDue : i.daily) : true);

export const automationSettingsSchema = z.object({
  ...cleaningSetupShape,
  arrivalOn: z.boolean().default(false),
  arrivalTime: time.default("10:00"),
  arrivalText: text.default("Hi {name}, your stay at The Chekata starts tomorrow, {date}. Check-in is from {time}. {balance}"),
  checkoutOn: z.boolean().default(false),
  checkoutTime: time.default("08:00"),
  checkoutText: text.default("Hi {name}, check-out at The Chekata is today by {time}. {balance} Please leave your key at reception."),
  thanksOn: z.boolean().default(false),
  thanksHours: z.number().min(0).max(24).default(2),
  thanksText: text.default("Hi {name}, thank you for staying at The Chekata. Please tell us how it went: {link}"),
  reviewLink: z.string().trim().max(200).default(""),
  reviewCodesOn: z.boolean().default(false), // a one-time review code on paid bar and restaurant bills and movie tickets; on once the reviews server accepts them
  reviewAlertsOn: z.boolean().default(true),
  reviewAlertPhones: z.string().trim().max(200).default(""),
  reviewAlertUsers: z.array(z.number().int().positive()).max(200).default([]), // staff to alert; empty means everyone with the Guest Reviews right
  reviewAlertOffice: z.boolean().default(true), // also email the office alert address
  housekeepingOn: z.boolean().default(false),
  housekeepingPhones: z.string().trim().max(200).default(""),
  reorderOn: z.boolean().default(false),
  reorderFactor: z.number().min(1.1, "Top-up must be above the reorder level").max(10).default(2),
  reorderSubmit: z.boolean().default(true),
  maintenanceOn: z.boolean().default(false),
  expiryOn: z.boolean().default(false),
  expiryDays: z.string().regex(/^\s*\d{1,3}(\s*,\s*\d{1,3})*\s*$/, "Enter days separated by commas, e.g. 60, 30, 7").default("60, 30, 7"),
  loanOn: z.boolean().default(true),
  loanDaysBefore: z.number().int("Enter whole days").min(0, "Enter 0 to 14 days before").max(14, "Enter 0 to 14 days before").default(1), // 0 = no reminder before the day itself
  loanRepeatDays: z.number().int("Enter whole days").min(1, "Enter 1 to 30 days between reminders").max(30, "Enter 1 to 30 days between reminders").default(1),
  billOn: z.boolean().default(true),
  billDaysBefore: z.number().int("Enter whole days").min(0, "Enter 0 to 14 days before").max(14, "Enter 0 to 14 days before").default(3),
  billRepeatDays: z.number().int("Enter whole days").min(1, "Enter 1 to 30 days between reminders").max(30, "Enter 1 to 30 days between reminders").default(7),
  deliveryOn: z.boolean().default(true),
  deliveryRepeatDays: z.number().int("Enter whole days").min(1, "Enter 1 to 30 days between reminders").max(30, "Enter 1 to 30 days between reminders").default(3),
  dailyTime: time.default("08:00"), // stock, maintenance, expiry, loan, supplier bill and delivery checks
});
export type AutomationSettings = z.infer<typeof automationSettingsSchema>;

// The hotel's own review site. Guests get a personal link there; any other review link is sent as typed.
export const REVIEWS_STAFF_URL = "https://reviews.thechekata.com/staff";
export const isReviewSite = (link: string) => /^https:\/\/reviews\.thechekata\.com(\/|$)/i.test(link);

// Guest texts only ever go out between these Nairobi times.
export const GUEST_SMS_FROM = "08:00";
export const GUEST_SMS_TO = "20:00";

export function fillMessage(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m).replace(/[ \t]{2,}/g, " ").trim();
}

export const PLAN_UNITS = ["day", "week", "month", "year"] as const;
export type PlanUnit = typeof PLAN_UNITS[number];

/** The k-th due date of a series. Counted from the first date, so the 31st doesn't drift after February. */
export function planDate(first: string, every: number, unit: PlanUnit, k: number): string {
  const [y, m, d] = first.split("-").map(Number);
  if (unit === "day" || unit === "week") return new Date(Date.UTC(y, m - 1, d + k * every * (unit === "week" ? 7 : 1))).toISOString().slice(0, 10);
  const months = m - 1 + k * every * (unit === "year" ? 12 : 1);
  const last = new Date(Date.UTC(y, months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, months, Math.min(d, last))).toISOString().slice(0, 10);
}
/** First due date in the series after `after`. */
export function nextPlanDate(first: string, every: number, unit: PlanUnit, after: string): string {
  let k = 0;
  while (planDate(first, every, unit, k) <= after) k++;
  return planDate(first, every, unit, k);
}

export const EXPIRY_KINDS: Record<string, string> = { permit: "Business permit", licence: "Licence", certificate: "Certificate", insurance: "Insurance", other: "Other" };
