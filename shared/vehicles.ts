import type { CardRows } from "./item-card";
export type RecordFile = { id: number; label: string; url: string; by: string; at: number };
export const COST_KINDS: Record<string, string> = { fuel: "Fuel", service: "Service", repair: "Repair", tyres: "Tyres", insurance: "Insurance and licences", other: "Other" };
export const TRIP_STATUS: Record<string, string> = { waiting: "Waiting for approval", ready: "Ready to go", out: "On the road", done: "Back", cancelled: "Cancelled", rejected: "Rejected" };
export const CLAIM_STATUS: Record<string, string> = { none: "No claim", reported: "Reported to the insurer", paid: "Paid", refused: "Refused" };
export type VehicleSettings = { fuelDrop: number; serviceKm: number; serviceDays: number; maxJump: number; lateMinutes: number };
export type Vehicle = {
  id: number; plate: string; make: string; ownership: "owned" | "assigned"; owner: string | null; assetId: number | null; asset: string | null; driverId: number | null; driver: string | null; seats: number | null;
  lastKm: number; lastKmAt: number | null; expectedKml: number | null; insuranceOn: string | null; inspectionOn: string | null; licenceOn: string | null; everyKm: number | null; everyMonths: number | null; servicedKm: number | null; servicedOn: string | null;
  dueKm: number | null; dueOn: string | null; service: "ok" | "soon" | "due" | null; jobId: number | null; active: boolean; sold: boolean; notes: string | null; out: boolean; files: RecordFile[];
};
export type Driver = { id: number; staffId: number; name: string; licenceNo: string; licenceOn: string; active: boolean };
export type VehicleHome = { vehicles: Vehicle[]; drivers: Driver[]; settings: VehicleSettings; tripApproval: boolean; reader: boolean };
export type Trip = {
  id: number; number: string; vehicleId: number; plate: string; driverId: number | null; driver: string; purpose: string; from: string; to: string; day: string; time: string | null; passengers: number | null; status: string;
  outKm: number | null; outAt: number | null; outPhoto: string | null; backKm: number | null; backAt: number | null; backPhoto: string | null; gap: number; note: string | null; by: string; shuttle: boolean; mismatch: boolean;
};
export type VehicleCost = { id: number; vehicleId: number; plate: string; day: string; kind: string; what: string; amount: number; supplier: string | null; km: number | null; photo: string | null; litres: number | null; full: boolean; kml: number | null; low: boolean; voucherId: number | null; voucher: string | null; by: string; files: RecordFile[] };
export type VoucherChoice = { id: number; number: string; payee: string; day: string; left: number };
export type Accident = { id: number; number: string; vehicleId: number; plate: string; driver: string | null; day: string; place: string; what: string; others: string | null; police: string | null; claim: string; claimNo: string | null; cost: number | null; issueId: number | null; open: boolean; outcome: string | null; by: string; files: RecordFile[] };
export type ShuttleTime = { id: number; vehicleId: number; plate: string; driverId: number | null; driver: string | null; from: string; to: string; depart: string; days: string; seats: number; active: boolean };
export type ShuttleSeat = { id: number; name: string; phone: string | null; seats: number; note: string | null; boarded: boolean; by: string };
export type ShuttleRun = ShuttleTime & { trip: Trip | null; booked: ShuttleSeat[]; left: number; state: "coming" | "late" | "out" | "done" | "cancelled" };
export type VehicleReport = { id: number; plate: string; km: number; gap: number; trips: number; runs: number; passengers: number; litres: number; kml: number | null; costs: Record<string, number>; total: number; perKm: number | null; months: { month: string; km: number; total: number }[] }[];
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export type AssetBooks = { id: number; number: string; name: string; category: string; bought: string; supplier: string | null; cost: number; accumulated: number; bookValue: number; salvage: number; months: number; monthly: number; status: string; soldFor: number | null; gain: number | null; costAccount: string | null; accumAccount: string | null; expenseAccount: string | null; schedule: { month: string; amount: number; accumulated: number; book: number; journal: string | null }[] };
export type VehicleCard = {
  v: Vehicle; books: { asset: AssetBooks | null } | { needs: string }; accounts: { account: string; count: number; amount: number }[]; year: { km: number; total: number | null; perKm: number | null }; kml: number | null;
  trips: CardRows<Trip>; shuttle: CardRows<Trip>; fuel: CardRows<VehicleCost>; costs: CardRows<VehicleCost>; accidents: CardRows<Accident>; jobs: CardRows<{ id: number; title: string; status: string; priority: string; to: string | null; at: number }>;
  readings: { id: number; km: number; delta: number; photo: string; photoKm: number | null; source: string; by: string; at: number }[];
};
