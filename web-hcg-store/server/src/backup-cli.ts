/**
 * Store backups from the command line (on the server, on a new host, or anywhere for a restore test):
 *
 *   backup create  --data-dir /data --files-dir /data/artifacts --out /data/backups [--keep 14]
 *   backup verify  <set directory>
 *   backup restore <set directory> --data-dir <EMPTY dir> --files-dir <EMPTY dir> [--allow-missing]
 *
 * `create` opens the live database (safe while the server runs: SQLite WAL) and writes one consistent set of the
 * database and every private file. `restore` refuses non-empty targets and verifies every hash before writing.
 * See server/src/backup.ts and docs/PRODUCTION-DEPLOY.md (Backups, Self-hosting).
 */
import { openDatabase } from "./db";
import { backupStore, restoreStore, verifyBackup } from "./backup";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function need(name: string): string {
  const v = arg(name);
  if (!v) { console.error(`Missing ${name}.`); process.exit(2); }
  return v;
}

const [cmd, target] = [process.argv[2], process.argv[3]];
if (cmd === "create") {
  const db = openDatabase(need("--data-dir"));
  try {
    const r = backupStore(db, { dir: need("--out"), keep: Number(arg("--keep") ?? "14"), now: Date.now(), filesRoot: arg("--files-dir") ?? null });
    console.log(JSON.stringify({ path: r.path, complete: r.manifest.complete, files: r.manifest.files.length, missing: r.manifest.missing, stats: r.manifest.stats, removed: r.removed }, null, 2));
    process.exit(r.manifest.complete ? 0 : 1);
  } finally {
    db.close();
  }
} else if (cmd === "verify" && target) {
  const r = await verifyBackup(target);
  console.log(JSON.stringify({ ok: r.ok, problems: r.problems, createdAt: r.manifest?.createdAt, files: r.manifest?.files.length, complete: r.manifest?.complete }, null, 2));
  process.exit(r.ok ? 0 : 1);
} else if (cmd === "restore" && target) {
  const r = await restoreStore(target, { dataDir: need("--data-dir"), filesRoot: need("--files-dir"), allowMissing: process.argv.includes("--allow-missing") });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
} else {
  console.error("Usage: backup create --data-dir D --files-dir F --out DIR [--keep N] | backup verify SET | backup restore SET --data-dir D --files-dir F [--allow-missing]");
  process.exit(2);
}
