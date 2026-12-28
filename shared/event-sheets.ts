export type Meal = { time: string; what: string; quantity: string; note: string };
export type Task = { time: string; what: string; team: string };
export type Equipment = { item: string; quantity: string };
export type SheetData = { guests: string; layout: string; contact: string; phone: string; lead: string; notes: string; meals: Meal[]; tasks: Task[]; equipment: Equipment[] };
export type EventSheet = {
  id: number; hall: string; capacity: number | null; client: string; group: string | null; date: string; startTime: string | null; endTime: string | null; status: string; data: SheetData;
  saved: boolean; savedBy: string | null; sentAt: number | null; sentBy: string | null; changed: boolean;
};
export type SheetChoices = { layouts: string[]; equipment: string[]; teams: string[]; dishes: string[] };
export const EMPTY_SHEET: SheetData = { guests: "", layout: "", contact: "", phone: "", lead: "", notes: "", meals: [], tasks: [], equipment: [] };
