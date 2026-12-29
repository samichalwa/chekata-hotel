import { forgetAccess } from "./access-store";
import fs from "node:fs";
import path from "node:path";
import { liveSql, testSql, isTestDbConfigured } from "./storage";
import { UPLOADS_ROOT, TEST_UPLOADS_ROOT } from "./uploads";

// "Copy Live to Test" makes Test a replica of Live: every table is copied, including
// any added later, except these. What stays out is either a key or link that would let
// Test act on real people, or a database's own bookkeeping.
const NOT_COPIED = new Set([
  "sessions", "password_reset_tokens", // sign-ins and reset links; Test signs in through Live's sessions
  "app_keys", "push_subscriptions", "outlet_pay_tokens", // phone-alert keys, phones and payment QR codes
  "movie_holds", "shpms_link", "shpms_events", // the Seanes Homes link: Test keeps its own, so it never acts on real leases
  "test_message_log", "test_copy_runs", "app_migrations", "daily_report_log", "access_differences",
]);
// These point at one another, so each is copied after the one it depends on.
const COPIED_IN_ORDER = ["shop_products", "shop_orders", "shop_order_lines", "shop_files"];

export async function tablesToCopy(): Promise<string[]> {
  const rows = await liveSql`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`;
  return [...COPIED_IN_ORDER, ...rows.map((r) => r.t as string).filter((t) => !NOT_COPIED.has(t) && !COPIED_IN_ORDER.includes(t))];
}

// Columns that hold `/uploads/...` URLs pointing at files on local disk.
// After the row copy, these get rewritten in Test to point at the isolated
// `/test-uploads/...` copy instead of the live files.
const FILE_URL_COLUMNS: { table: string; columns: string[] }[] = [
  { table: "guest_identity_documents", columns: ["front_image_url", "back_image_url"] },
  { table: "staff", columns: ["photo_url"] },
  { table: "tenancy_leases", columns: ["document_url"] },
  { table: "assets", columns: ["photo_url"] },
  { table: "shop_products", columns: ["image_url"] },
  { table: "meter_readings", columns: ["photo_url"] },
  { table: "water_readings", columns: ["photo_url"] },
  { table: "vehicle_readings", columns: ["photo_url"] },
  { table: "record_files", columns: ["url"] },
  { table: "online_checkin_guests", columns: ["front_url", "back_url"] },
];

const ROW_BATCH_SIZE = 300;

export interface CopyRunProgress {
  id: number;
  startedByUserId: number | null;
  startedByUsername: string | null;
  status: "running" | "done" | "error";
  currentStep: string | null;
  tablesDone: number;
  tablesTotal: number;
  rowsCopied: number;
  filesCopied: number;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

function rowToProgress(row: any): CopyRunProgress {
  return {
    id: row.id,
    startedByUserId: row.started_by_user_id,
    startedByUsername: row.started_by_username,
    status: row.status,
    currentStep: row.current_step,
    tablesDone: row.tables_done,
    tablesTotal: row.tables_total,
    rowsCopied: row.rows_copied,
    filesCopied: row.files_copied,
    error: row.error,
    startedAt: Number(row.started_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
  };
}

// The audit trail always lives on Live, regardless of which environment the
// triggering request happens to be in — hence the direct `liveSql` use
// instead of the environment-routed `sql` proxy elsewhere in the app.
export async function getLatestCopyRun(): Promise<CopyRunProgress | null> {
  const rows = await liveSql`SELECT * FROM test_copy_runs ORDER BY id DESC LIMIT 1`;
  return rows[0] ? rowToProgress(rows[0]) : null;
}

// When Live was last copied into Test in full. Kept apart from the latest run,
// so a copy in progress or one that failed never hides it.
export async function getLastCopiedAt(): Promise<number | null> {
  const rows = await liveSql`SELECT finished_at FROM test_copy_runs WHERE status = 'done' ORDER BY id DESC LIMIT 1`;
  return rows[0]?.finished_at == null ? null : Number(rows[0].finished_at);
}

async function isCopyAlreadyRunning(): Promise<boolean> {
  const latest = await getLatestCopyRun();
  return latest?.status === "running";
}

async function createRun(startedByUserId: number, startedByUsername: string, tablesTotal: number): Promise<number> {
  const [row] = await liveSql`
    INSERT INTO test_copy_runs (started_by_user_id, started_by_username, status, current_step, tables_total, started_at)
    VALUES (${startedByUserId}, ${startedByUsername}, 'running', 'Starting…', ${tablesTotal}, ${Date.now()})
    RETURNING id
  `;
  return row.id;
}

async function updateRun(id: number, patch: Partial<{ currentStep: string; tablesDone: number; rowsCopied: number; filesCopied: number }>) {
  const sets: string[] = [];
  const values: any[] = [];
  if (patch.currentStep !== undefined) { sets.push(`current_step = $${sets.length + 1}`); values.push(patch.currentStep); }
  if (patch.tablesDone !== undefined) { sets.push(`tables_done = $${sets.length + 1}`); values.push(patch.tablesDone); }
  if (patch.rowsCopied !== undefined) { sets.push(`rows_copied = $${sets.length + 1}`); values.push(patch.rowsCopied); }
  if (patch.filesCopied !== undefined) { sets.push(`files_copied = $${sets.length + 1}`); values.push(patch.filesCopied); }
  if (sets.length === 0) return;
  values.push(id);
  await liveSql.unsafe(`UPDATE test_copy_runs SET ${sets.join(", ")} WHERE id = $${values.length}`, values);
}

async function finishRun(id: number, status: "done" | "error", error?: string) {
  await liveSql`
    UPDATE test_copy_runs SET status = ${status}, error = ${error ?? null}, finished_at = ${Date.now()}
    WHERE id = ${id}
  `;
}

async function copyTable(table: string): Promise<number> {
  await testSql!.unsafe(`TRUNCATE TABLE ${table} RESTART IDENTITY${table.startsWith("shop_") ? " CASCADE" : ""}`);
  const rows = await liveSql.unsafe(`SELECT * FROM ${table}`);
  if (rows.length === 0) return 0;
  const columns = Object.keys(rows[0]);
  for (let i = 0; i < rows.length; i += ROW_BATCH_SIZE) {
    const batch = rows.slice(i, i + ROW_BATCH_SIZE);
    await testSql!`INSERT INTO ${testSql!(table)} ${testSql!(batch, ...columns)}`;
  }
  if (columns.includes("id")) {
    await testSql!.unsafe(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1), true)`,
    );
  }
  return rows.length;
}

async function rewriteFileUrls() {
  // A customer's M-Pesa link belongs to Live; Test makes its own when needed.
  await testSql!`UPDATE pos_customers SET pay_token = NULL`;
  for (const { table, columns } of FILE_URL_COLUMNS) {
    for (const col of columns) {
      await testSql!.unsafe(
        `UPDATE ${table} SET ${col} = regexp_replace(${col}, '^/uploads/', '/test-uploads/') WHERE ${col} LIKE '/uploads/%'`,
      );
    }
  }
}

function countFilesRecursive(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countFilesRecursive(full);
    else count += 1;
  }
  return count;
}

async function copyUploadedFiles(): Promise<number> {
  if (!fs.existsSync(UPLOADS_ROOT)) return copyPrivateFiles();
  await fs.promises.rm(TEST_UPLOADS_ROOT, { recursive: true, force: true });
  await fs.promises.mkdir(path.dirname(TEST_UPLOADS_ROOT), { recursive: true });
  await fs.promises.cp(UPLOADS_ROOT, TEST_UPLOADS_ROOT, { recursive: true });
  return countFilesRecursive(TEST_UPLOADS_ROOT) + (await copyPrivateFiles());
}

// Supplier bills and customers' print files are kept apart from the public uploads, one folder per environment.
async function copyPrivateFiles(): Promise<number> {
  const [from, to] = ["live", "test"].map((env) => path.join(process.cwd(), "uploads-private", env));
  await fs.promises.rm(to, { recursive: true, force: true });
  if (!fs.existsSync(from)) return 0;
  await fs.promises.cp(from, to, { recursive: true });
  return countFilesRecursive(to);
}

// Runs the whole copy in the background and reports progress via the
// `test_copy_runs` table on Live, which the Settings page polls. Rejects
// immediately (before starting anything) if Test isn't configured or a
// copy is already in flight; everything after that point runs detached —
// the caller does not (and should not) await this for the HTTP response.
export async function startCopyLiveToTest(startedByUserId: number, startedByUsername: string): Promise<{ runId: number }> {
  if (!isTestDbConfigured() || !testSql) {
    throw new Error("The Test database is not configured on this server.");
  }
  if (await isCopyAlreadyRunning()) {
    throw new Error("A copy is already in progress. Wait for it to finish before starting another.");
  }

  const tables = await tablesToCopy();
  const runId = await createRun(startedByUserId, startedByUsername, tables.length);

  (async () => {
    let rowsCopied = 0;
    let tablesDone = 0;
    try {
      for (const table of tables) {
        await updateRun(runId, { currentStep: `Copying ${table}…` });
        const n = await copyTable(table);
        rowsCopied += n;
        tablesDone += 1;
        await updateRun(runId, { tablesDone, rowsCopied });
      }

      forgetAccess();
      await updateRun(runId, { currentStep: "Pointing document/photo links at the isolated Test file copy…" });
      await rewriteFileUrls();

      await updateRun(runId, { currentStep: "Copying uploaded files (guest IDs, leases, staff & asset photos)…" });
      const filesCopied = await copyUploadedFiles();
      await updateRun(runId, { filesCopied, currentStep: "Done" });

      await finishRun(runId, "done");
    } catch (err: any) {
      await finishRun(runId, "error", err?.message ?? "Unknown error during copy.");
    }
  })();

  return { runId };
}
