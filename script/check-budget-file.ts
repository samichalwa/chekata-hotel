/** Proves a budget file comes back exactly as it was downloaded, and that mistakes in it are reported. Run: npx tsx script/check-budget-file.ts */
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { budgetFile, readBudgetFile } from "../server/budget-file";
import { startingAssumptions, type Assumptions } from "../shared/budget-model";
const a: Assumptions = { ...startingAssumptions(), monthly: { occupancy: { "2027-05": 61.5 }, "staff.p6.count": { "2027-03": 0, "2027-04": 1 }, "streams.wifi.volume": { "2028-01": 40 } } }, adj = { bar: { "2027-06": 90000 }, wifi_hotspot: { "2029-02": -5 } };
const save = async (wb: ExcelJS.Workbook) => Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
const edited = async (f: (wb: ExcelJS.Workbook) => void) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await save(budgetFile("Test", a, adj))) as any); f(wb); return readBudgetFile(await save(wb)); };
const row = (ws: ExcelJS.Worksheet, ref: string) => { let n = 0; ws.eachRow((r, i) => { if (r.getCell(1).value === ref) n = i; }); return ws.getRow(n); };
(async () => {
  const same = await edited(() => {}); assert.deepEqual(same.problems, []); assert.deepEqual(same.assumptions, a); assert.deepEqual(same.adjustments, adj);

  const fresh = await edited((wb) => {
    const s = wb.getWorksheet("Staffing")!, spare = s.getRow(5 + a.staff.length); spare.getCell(2).value = "Gardener"; spare.getCell(3).value = 2; spare.getCell(4).value = "14,000"; spare.getCell(5).value = "June 2027";
    s.getRow(5).eachCell((c) => { c.value = null; }); // the first position is removed
    const g = row(wb.getWorksheet("General figures")!, "restaurant.share").getCell(3); g.value = 0.35; g.style = { ...g.style, numFmt: "0%" };
    const m = wb.getWorksheet("Monthly values")!, last = m.getRow(m.rowCount); last.getCell(2).value = "People in post"; last.getCell(3).value = "gardener"; last.getCell(4 + 5).value = 3;
    row(wb.getWorksheet("Start here")!, "startMonth").getCell(3).value = { formula: "DATE(2027,3,1)", result: new Date("2027-03-01T00:00:00Z") } as any;
  });
  assert.deepEqual(fresh.problems, []); const f = fresh.assumptions!, g = f.staff.find((x) => x.position === "Gardener")!;
  assert.equal(f.staff.length, a.staff.length); assert.ok(!f.staff.some((x) => x.id === "p1")); assert.deepEqual({ ...g, id: "" }, { id: "", position: "Gardener", count: 2, salary: 14000, start: "2027-06" }); assert.equal(f.restaurant.share, 35); assert.deepEqual(f.monthly![`staff.${g.id}.count`], { "2027-08": 3 });

  // Every month is linked to its starting figure, and only typed figures come back as changes.
  const linked = budgetFile("Test", a, adj).getWorksheet("Monthly values")!; let bare = 0;
  linked.eachRow((r, n) => { if (n > 4 && r.getCell(1).value) for (let i = 4; i < 40; i++) if (r.getCell(i).type !== ExcelJS.ValueType.Formula) bare++; }); assert.equal(bare, 4);
  const typed = await edited((wb) => { row(wb.getWorksheet("Monthly values")!, "staff.p5.count").getCell(9).value = 3; const c = row(wb.getWorksheet("Monthly values")!, "bar.spend").getCell(9); c.value = { formula: `(${c.formula})*2`, result: 600 }; });
  assert.deepEqual(typed.problems, []); assert.deepEqual(typed.assumptions!.monthly, { ...a.monthly, "staff.p5.count": { "2027-06": 3 }, "bar.spend": { "2027-06": 600 } });
  const crossed = await edited((wb) => { const m = wb.getWorksheet("Monthly values")!, c = row(m, "staff.p5.count").getCell(9); c.value = { formula: row(m, "staff.p6.count").getCell(9).formula, result: 2 }; }); console.log(crossed.problems.join("\n")); assert.equal(crossed.problems.length, 1);

  const wrong = await edited((wb) => { const s = wb.getWorksheet("Staffing")!; s.getCell("D6").value = "abc"; s.getCell("C7").value = null; s.getCell("E8").value = "soon"; wb.getWorksheet("Occupancy")!.getCell("C5").value = 140; });
  console.log(wrong.problems.join("\n")); assert.equal(wrong.problems.length, 4); assert.equal(wrong.assumptions, null);
  const closed = await edited((wb) => { row(wb.getWorksheet("Start here")!, "openingMonth").getCell(3).value = new Date("2027-07-01T00:00:00Z"); }); console.log(closed.problems.join("\n")); assert.equal(closed.problems.length, 1);
  const heads = await edited((wb) => { wb.getWorksheet("Rooms")!.getCell("C4").value = "Qty"; }); console.log(heads.problems.join("\n")); assert.equal(heads.problems.length, 1);
  const lost = await edited((wb) => { wb.removeWorksheet(wb.getWorksheet("Rooms")!.id); }); console.log(lost.problems.join("\n")); assert.equal(lost.problems.length, 1);
  console.log((await readBudgetFile(Buffer.from("not excel"))).problems[0]); console.log((await readBudgetFile(await save((() => { const w = new ExcelJS.Workbook(); w.addWorksheet("x"); return w; })()))).problems[0]);
  console.log("Budget file checks passed"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
