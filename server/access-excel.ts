import type { Response } from "express";
import ExcelJS from "exceljs";
import { SCREEN_CODES } from "@shared/access-codes";
import { SET_APART, comesWith } from "@shared/access-grants";
import { AREA_OF } from "@shared/access-map";
import type { AccessRegister } from "@shared/access-types";
import { ELSEWHERE, PLACES } from "./access-definitions";
import { permissionsOfUser, usableCodes, type Access } from "./access-store";
import { styleHeaderRow } from "./reports-excel";

/** The two access downloads: what every permission code is for, and who has been given what. */
type Code = AccessRegister["codes"][number];
type Person = { id: number; fullName: string; username: string; isAdmin: number; active: number };
const SCREENS = new Map(SCREEN_CODES.map((s) => [s.code, s]));

const FONT = { name: "Calibri", size: 11 };
const now = () => new Date(Date.now() + 3 * 3600_000).toISOString(); // Nairobi time
const readAt = () => `${now().slice(8, 10)}/${now().slice(5, 7)}/${now().slice(0, 4)} at ${now().slice(11, 16)}`;

export async function sendExcel(res: Response, wb: ExcelJS.Workbook, name: string) {
  const file = Buffer.from(await wb.xlsx.writeBuffer());
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="Chekata-${name}-${now().slice(0, 10)}.xlsx"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(file);
}

function whereIs(c: Code): string {
  const s = SCREENS.get(c.screen ?? c.code);
  return ELSEWHERE[c.code] ?? (s?.url && PLACES[s.url]) ?? `Top of the menu → ${s?.name}`;
}
function howGiven(c: Code): string {
  if (c.screen) return SET_APART.has(c.code) ? "Ticked separately" : `Comes with ${c.screen}`;
  const brings = comesWith(c.code).filter((x) => x !== c.code);
  return brings.length ? `Also gives ${brings.join(", ")}` : "On its own";
}

function sheet(wb: ExcelJS.Workbook, name: string, title: string, note: string, cols: [string, number][], rows: (string | number)[][], shade?: (r: (string | number)[]) => boolean) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 4, xSplit: 2 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "4:4", margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } } });
  ws.headerFooter.oddFooter = "&CPage &P of &N";
  ws.columns = cols.map(([, width]) => ({ width }));
  ws.getCell("A1").value = title; ws.getCell("A1").font = { ...FONT, bold: true, size: 14, color: { argb: "FFB5502F" } };
  ws.getCell("A2").value = note; ws.getCell("A2").font = { ...FONT, size: 10, color: { argb: "FF6B6157" } };
  const head = ws.getRow(4);
  head.values = cols.map(([h]) => h); styleHeaderRow(head); head.height = 32;
  head.eachCell((c) => { c.alignment = { vertical: "middle", horizontal: "left", wrapText: true }; c.font = { ...FONT, ...c.font }; });
  for (const r of rows) {
    const row = ws.addRow(r), on = shade?.(r);
    // A row is as tall as its longest text, so nothing is cut off on screen or on paper.
    row.height = 4 + 15 * Math.max(...r.map((v, i) => Math.ceil(String(v).length / (cols[i][1] * 0.95)) || 1));
    row.eachCell({ includeEmpty: true }, (c) => {
      c.alignment = { vertical: "top", horizontal: "left", wrapText: true };
      c.border = { bottom: { style: "thin", color: { argb: "FFE4DDD2" } } };
      if (on) { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3EEE4" } }; }
      c.font = { ...FONT, bold: !!on && Number(c.col) < 3 };
    });
  }
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + rows.length, column: cols.length } };
}

export function codesWorkbook(reg: AccessRegister): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook(), groups = new Map(reg.prefixes.map((p) => [p.code, p.name]));
  sheet(wb, "Permission codes", "The Chekata Hotel: permission codes", `${reg.codes.length} codes, downloaded ${readAt()}. Shaded rows open a screen; the other rows are actions. Each person also needs the user access code. Administrators have every permission.`,
    [["Code", 10], ["Permission", 32], ["What it allows", 62], ["Where", 46], ["Type", 16], ["How it is given", 28], ["User access code", 13], ["Module", 24]],
    reg.codes.map((c) => [c.code, c.name, c.description || c.definition, whereIs(c), c.screen ? "Action" : SCREENS.get(c.code)?.url ? "Opens a screen" : "No screen", howGiven(c), c.area, groups.get(c.code.slice(0, 3)) ?? ""]), (r) => r[4] !== "Action");
  return wb;
}

export function registerWorkbook(reg: AccessRegister, a: Access, users: Person[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook(), people: (string | number)[][] = [], held: (string | number)[][] = [], all = reg.codes.length;
  const list = [...users].sort((x, y) => Number(y.active) - Number(x.active) || Number(y.isAdmin) - Number(x.isAdmin) || x.fullName.localeCompare(y.fullName));
  for (const u of list) {
    const roles = (a.rolesOf.get(u.id) ?? []).map((r) => a.roles.get(r)!), account = u.active ? "Active" : "Not active", names = roles.map((r) => `${r.name}${r.active ? "" : " (off)"}`).join(", ") || "None";
    if (u.isAdmin) {
      people.push([u.fullName, u.username, account, "Administrator", names, u.active ? all : 0, u.active ? 0 : all, 0, "All"]);
      held.push([u.fullName, "All", "Every permission", `Administrators have all ${all} permissions.`, "All screens", "Administrator", u.active ? "Working" : "Account not active", ""]);
      continue;
    }
    const own = new Map((a.own.get(u.id) ?? []).map((o) => [o.code, o])), has = permissionsOfUser(a, u.id), works = usableCodes(a, u.id), areas = Array.from(a.areas.get(u.id) ?? []).sort();
    const off = Array.from(new Set(Array.from(has).filter((c) => !works.has(c)).map((c) => AREA_OF.get(c)!))).sort();
    for (const c of reg.codes) {
      const from = roles.filter((r) => r.active && r.codes.has(c.code)).map((r) => r.name), mine = own.get(c.code);
      if (!from.length && !mine) continue;
      const how = [from.length ? `Role: ${from.join(", ")}` : "", mine?.effect === "allow" ? "Given directly" : ""].filter(Boolean).join("; ") || "Not given";
      held.push([u.fullName, c.code, c.name, c.description || c.definition, whereIs(c), how, mine?.effect === "block" ? "Blocked for this person" : !works.has(c.code) ? `Not working: ${c.area} is off` : u.active ? "Working" : "Account not active", mine?.reason ?? ""]);
    }
    people.push([u.fullName, u.username, account, "Staff", names, u.active ? works.size : 0, u.active ? has.size - works.size : has.size, Array.from(own.values()).filter((o) => o.effect === "block").length, `${areas.join(", ") || "None"}${off.length ? `. Needed but off: ${off.join(", ")}` : ""}`]);
  }
  sheet(wb, "People", "The Chekata Hotel: access register", `Who can sign in and what they have been given, ${readAt()}. A permission works only when its user access code is also on. The next sheet lists every permission.`,
    [["Name", 24], ["Signs in with", 32], ["Account", 12], ["Type", 15], ["Roles", 24], ["Permissions working", 13], ["Given but not working", 13], ["Blocked", 10], ["User access codes on", 60]], people);
  sheet(wb, "Permissions held", "Permissions held by each person", "Filter by name to see one person, or by code to see everyone who has it. Administrators have every permission, so they take one row each.",
    [["Name", 22], ["Code", 10], ["Permission", 32], ["What it allows", 58], ["Where", 44], ["How it was given", 26], ["Status", 26], ["Reason recorded", 28]], held);
  return wb;
}
