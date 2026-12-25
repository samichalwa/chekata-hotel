import { z } from "zod";

// Settings for the Automations screen. Everything is off until switched on there, except the staff-only review, loan, supplier bill and late delivery alerts.
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM");
const text = z.string().trim().min(10, "The message is too short").max(480, "The message is too long");

export const automationSettingsSchema = z.object({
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
