// Every rate a booking uses. They are changed on the Rates page only; other screens show them.
import type { ExtraKind } from "./booking-lines";
export const HALL_RATES = { hourly: "By the hour", daily: "By the day", flat: "One fee" } as const;
export type RateExtra = { id: number; name: string; kind: ExtraKind; price: number };
export type RatesHome = {
  rooms: { id: number; name: string; type: string; rate: number }[]; halls: { id: number; name: string; rate: number; rateType: string }[];
  ticketPrice: number; shows: { id: number; name: string; showDate: string; startTime: string; ticketPrice: number }[]; extras: RateExtra[];
};
