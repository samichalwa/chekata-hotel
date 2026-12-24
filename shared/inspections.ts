/** Health and safety inspection checklists. Each area gets the general checks plus those for its kind. */
export const INSPECTION_AREAS = {
  room: "Room", restaurant: "Restaurant", kitchen: "Kitchen", bar: "Bar", conference: "Conference & events", movie: "Movie room", reception: "Reception & offices",
  corridors: "Corridors & stairs", toilets: "Public toilets", laundry: "Laundry", stores: "Stores", staff: "Staff areas", shops: "Shops",
  walkways: "Walkways & paths", grounds: "Grounds & garden", parking: "Parking", gate: "Gate & fence", waste: "Waste area", plant: "Generator, pumps & water tanks", other: "Another area",
} as const;
export type InspectionArea = keyof typeof INSPECTION_AREAS;
export const INSPECTION_AREA_KEYS = Object.keys(INSPECTION_AREAS) as [InspectionArea, ...InspectionArea[]];
export type InspectionResult = "ok" | "fix" | "na";
export const INSPECTION_RESULTS: Record<InspectionResult, string> = { ok: "OK", fix: "Needs fixing", na: "Not applicable" };

type Check = { id: string; text: string; only?: InspectionArea[]; not?: InspectionArea[] };
const OUT: InspectionArea[] = ["walkways", "grounds", "parking", "gate", "waste"]; // outdoors
const FOOD: InspectionArea[] = ["kitchen", "restaurant", "bar"];
const CHECKS: { section: string; items: Check[] }[] = [
  { section: "Tidiness and cleanliness", items: [
    { id: "tidy", text: "Area is tidy, with everything in its place" },
    { id: "floors", text: "Floors, walls and ceiling are clean", not: OUT },
    { id: "surfaces", text: "Furniture, surfaces and windows are clean", not: OUT },
    { id: "bins", text: "Bins are covered, clean and not overflowing" },
    { id: "bedding", text: "Bed, mattress and linen are clean and in good condition", only: ["room"] },
    { id: "bathroom", text: "Toilet, shower and basin are clean and working", only: ["room", "toilets", "staff"] },
    { id: "tables", text: "Tables, chairs, menus and linen are clean", only: ["restaurant", "bar", "conference"] },
    { id: "seats", text: "Seats and carpets are clean and undamaged", only: ["movie", "conference"] },
    { id: "compound", text: "Ground is free of litter, long grass and standing water", only: OUT },
  ] },
  { section: "Fire safety", items: [
    { id: "exits", text: "Exits and escape routes are clear and unlocked" },
    { id: "extinguisher", text: "Fire extinguisher is in place, charged and in date" },
    { id: "smoke", text: "Smoke detector or fire alarm works", not: OUT },
    { id: "exit-signs", text: "Exit signs and evacuation instructions are displayed", not: OUT },
    { id: "fire-blanket", text: "Fire blanket is in place and reachable", only: ["kitchen"] },
    { id: "assembly", text: "Fire assembly point is marked and clear", only: ["grounds", "parking"] },
  ] },
  { section: "Electricity, gas and equipment", items: [
    { id: "sockets", text: "Sockets, switches and cables are safe, with no bare wires" },
    { id: "lights", text: "Lights work, including at night" },
    { id: "equipment", text: "Equipment and appliances are safe and working", not: ["toilets", "walkways", "parking", "corridors"] },
    { id: "generator", text: "Generator and pumps are guarded, with no fuel or oil leaks", only: ["plant"] },
    { id: "warning", text: "Danger signs are displayed and only allowed staff can enter", only: ["plant"] },
    { id: "gas", text: "Gas cylinders, hoses and valves are secure, with no leaks", only: ["kitchen", "restaurant", "grounds", "shops"] },
    { id: "hood", text: "Extractor hood and filters are clean and working", only: ["kitchen"] },
    { id: "guards", text: "Machines have guards and are switched off when not in use", only: ["kitchen", "laundry"] },
  ] },
  { section: "Slips, trips and building", items: [
    { id: "slips", text: "Floors and walkways are dry, level and free of obstacles" },
    { id: "building", text: "Doors, windows, locks and ceiling are safe and undamaged", not: OUT },
    { id: "furniture", text: "Furniture and fittings are stable, with no sharp edges", not: [...OUT, "stores", "plant"] },
    { id: "stairs", text: "Stairs, steps, ramps and handrails are safe" },
    { id: "shelves", text: "Shelves are stable and heavy items are stored low", only: ["stores", "kitchen", "laundry"] },
    { id: "wet-signs", text: "Wet floor signs are available and used", only: ["restaurant", "kitchen", "reception", "corridors", "toilets", "laundry"] },
    { id: "paths", text: "Paths, paving and kerbs are even, with no holes or loose stones", only: OUT },
    { id: "trees", text: "Trees, branches and structures are safe, with nothing likely to fall", only: ["walkways", "grounds", "parking"] },
    { id: "covers", text: "Manholes, drains and pits are covered", only: [...OUT, "plant"] },
    { id: "parking", text: "Vehicle routes are marked and kept apart from people walking", only: ["parking", "gate"] },
    { id: "fence", text: "Gate, fence and walls are secure and undamaged", only: ["gate", "grounds"] },
    { id: "tanks", text: "Water tanks are clean, covered and secure", only: ["plant"] },
  ] },
  { section: "Health and hygiene", items: [
    { id: "handwash", text: "Hand washing point has water, soap and towels or a dryer", not: [...OUT.filter((a) => a !== "waste"), "stores", "movie", "conference", "reception", "corridors", "plant"] },
    { id: "pests", text: "No sign of insects, rats or other pests" },
    { id: "air", text: "Air is fresh, with no damp, mould or bad smell", not: OUT },
    { id: "water", text: "Water supply and drains work, with no leaks", not: ["movie", "stores", "parking", "gate"] },
    { id: "chemicals", text: "Cleaning chemicals are labelled and locked away", not: ["movie", "conference", "walkways", "parking", "gate"] },
    { id: "sanitary", text: "Toilet paper and sanitary bins are available", only: ["room", "toilets", "staff"] },
  ] },
  { section: "Food safety", items: [
    { id: "food-stored", text: "Food is covered, labelled, in date and off the floor", only: [...FOOD, "stores"] },
    { id: "food-separate", text: "Raw and cooked food are kept apart", only: ["kitchen"] },
    { id: "fridge", text: "Fridge is at 5°C or below and freezer at -18°C or below", only: ["kitchen", "bar", "stores"] },
    { id: "hot-food", text: "Hot food is kept at 63°C or above", only: ["kitchen", "restaurant"] },
    { id: "utensils", text: "Utensils, boards and glasses are clean and undamaged", only: FOOD },
    { id: "food-staff", text: "Staff wear clean uniform and hair cover, and are fit for work", only: FOOD },
    { id: "food-certs", text: "Food handler medical certificates are valid", only: FOOD },
  ] },
  { section: "Emergency and security", items: [
    { id: "first-aid", text: "First aid kit is nearby, stocked and in date" },
    { id: "emergency-numbers", text: "Emergency phone numbers are displayed", not: ["walkways", "grounds", "parking", "waste"] },
    { id: "ppe", text: "Staff have and use gloves, aprons and other protection", only: ["kitchen", "laundry", "stores", "grounds", "waste", "plant", "staff"] },
    { id: "security", text: "Doors, keys, cameras and outside lights are secure and working" },
  ] },
];

/** The checklist for one kind of area. */
export const checklistFor = (area: InspectionArea) => CHECKS
  .map((s) => ({ section: s.section, items: s.items.filter((i) => (!i.only || i.only.includes(area)) && !i.not?.includes(area)).map(({ id, text }) => ({ id, text })) }))
  .filter((s) => s.items.length > 0);
