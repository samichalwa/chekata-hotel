import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile, cp, rename } from "node:fs/promises";
import path from "node:path";
import { checkCodes } from "./check-codes";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "postgres",
  "passport-local",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  checkCodes();
  // Built beside the running copy and swapped in at the end, so the site keeps working meanwhile.
  await rm("dist-next", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild({ build: { outDir: path.resolve("dist-next/public"), emptyOutDir: true } });

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist-next/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    keepNames: true, // the access comparison recognises the checks by name
    external: externals,
    logLevel: "info",
  });

  console.log("copying server assets (e.g. logo used in PDFs)...");
  await cp("server/assets", "dist-next/assets", { recursive: true });

  await rm("dist-previous", { recursive: true, force: true });
  await rename("dist", "dist-previous").catch(() => {});
  await rename("dist-next", "dist");
  await rm("dist-previous", { recursive: true, force: true });
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
