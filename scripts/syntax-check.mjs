import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
/** @type {string[]} */
const files = [];
/** @param {string} dir */
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".js") || name.endsWith(".mjs")) files.push(p);
  }
}
walk(root);
let failed = 0;
for (const file of files) {
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (r.status !== 0) {
    failed += 1;
    process.stderr.write((r.stderr || r.stdout || "check failed") + "\n");
  }
}
if (failed) {
  process.stderr.write("typecheck failed: " + failed + " file(s)\n");
  process.exit(1);
}
process.stdout.write("typecheck ok: " + files.length + " file(s)\n");
