/**
 * Store backups: the database AND the private files it refers to (release files and product page images), as one
 * consistent set that can be restored on another machine.
 *
 *   <backup dir>/hcg-store-<UTC stamp>/
 *     database.sqlite     consistent copy (`VACUUM INTO`), mode 0600
 *     files/<key>         every file under the private storage directory (release files, product media, operator
 *                         imports), mode 0444; hard links where possible (same volume: no extra space, and a file
 *                         later removed from storage stays in the set), copies otherwise
 *     manifest.json       format hcg.store.backup/1: the database's SHA-256 and schema version, and every file's key,
 *                         size and SHA-256, and which database rows refer to it
 *
 * Consistency: the database copy and the file collection happen in one synchronous step of the single server process,
 * so no upload, publication or media clean-up can run in between. Files are immutable once written (content-addressed
 * keys, mode 0444), so a file the copy refers to is complete. A file a database row refers to but storage lacks is
 * recorded as missing: the set is then marked incomplete and a restore refuses it unless explicitly told otherwise.
 *
 * Restore (restoreStore / `npm run backup:restore`) verifies every hash before writing anything, writes into EMPTY
 * target directories only, then opens the database (migrations, integrity check, audit chain) and re-checks that every
 * referenced file is present with its recorded SHA-256.
 *
 * The sets hold what the Store holds: account IDs, e-mail addresses, sealed tokens, purchases, the publishing audit,
 * and private release files. Keep them private. Off-host copies: docs/PRODUCTION-DEPLOY.md (Backups).
 */
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, createReadStream, existsSync, linkSync, openSync, readSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join, relative, resolve, sep } from "node:path";
import { auditChainIntact } from "./release-records";
import { openDatabase, type Db } from "./db";

export const BACKUP_FORMAT = "hcg.store.backup/1";
const SET = /^hcg-store-(\d{8}T\d{6}Z)$/;
const LEGACY = /^hcg-store-(\d{8}T\d{6}Z)\.sqlite$/;
/** Staging area for uploads still in progress: partial files, never part of a backup. */
const SKIP_DIRS = new Set([".uploads"]);

export interface BackupFile { key: string; sizeBytes: number; sha256: string; referencedBy: ("release" | "media")[] }
export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  createdAt: string;
  database: { file: "database.sqlite"; sizeBytes: number; sha256: string; schemaVersion: number };
  files: BackupFile[];
  missing: { key: string; referencedBy: "release" | "media"; sha256: string | null }[];
  complete: boolean;
  /** Not part of the format's guarantees: how much was hashed vs reused from the previous set. */
  stats: { linked: number; copied: number; hashed: number; reusedHashes: number };
}

function sha256File(path: string): string {
  // Synchronous on purpose: the whole backup is one synchronous step (see above). Read in 1 MB chunks, so a
  // multi-gigabyte release file never has to fit in memory.
  const h = createHash("sha256");
  const fd = openSync(path, "r");
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (let n = readSync(fd, buf); n > 0; n = readSync(fd, buf)) h.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return h.digest("hex");
}

function walk(root: string, rel = ""): string[] {
  const out: string[] = [];
  const here = join(root, rel);
  if (!existsSync(here)) return out;
  for (const e of readdirSync(here, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!(rel === "" && SKIP_DIRS.has(e.name))) out.push(...walk(root, r)); }
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/** Rows of the database copy that refer to stored files. */
function referencedFiles(snapshot: string): Map<string, { referencedBy: "release" | "media"; sha256: string | null; sizeBytes: number | null }> {
  const db = new DatabaseSync(snapshot, { readOnly: true });
  try {
    const refs = new Map<string, { referencedBy: "release" | "media"; sha256: string | null; sizeBytes: number | null }>();
    const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    if (has("pub_artifacts")) {
      for (const r of db.prepare("SELECT storage_key, sha256, size_bytes FROM pub_artifacts WHERE storage_key IS NOT NULL").all() as { storage_key: string; sha256: string | null; size_bytes: number }[]) {
        refs.set(r.storage_key, { referencedBy: "release", sha256: r.sha256, sizeBytes: r.size_bytes });
      }
    }
    if (has("media_assets")) {
      for (const r of db.prepare("SELECT storage_key, sha256, size_bytes FROM media_assets").all() as { storage_key: string; sha256: string; size_bytes: number }[]) {
        refs.set(r.storage_key, { referencedBy: "media", sha256: r.sha256, sizeBytes: r.size_bytes });
      }
    }
    return refs;
  } finally {
    db.close();
  }
}

function previousHashes(dir: string): Map<string, { ino: number; size: number; mtimeMs: number; sha256: string }> {
  const sets = readdirSync(dir).filter((f) => SET.test(f)).sort();
  const last = sets.at(-1);
  const out = new Map<string, { ino: number; size: number; mtimeMs: number; sha256: string }>();
  if (!last || !existsSync(join(dir, last, "manifest.json"))) return out;
  try {
    const m = JSON.parse(readFileSync(join(dir, last, "manifest.json"), "utf8")) as BackupManifest;
    for (const f of m.files) {
      const p = join(dir, last, "files", f.key);
      if (!existsSync(p)) continue;
      const s = statSync(p);
      out.set(f.key, { ino: s.ino, size: s.size, mtimeMs: s.mtimeMs, sha256: f.sha256 });
    }
  } catch { /* an unreadable older manifest only means hashing again */ }
  return out;
}

/**
 * Writes one backup set (database + files) and keeps the newest `keep` sets. `filesRoot`: the private storage
 * directory (HCG_STORE_ARTIFACT_STORAGE_DIR); null when the Store keeps no files.
 */
export function backupStore(db: Db, opts: { dir: string; keep: number; now: number; filesRoot: string | null }): { path: string; manifest: BackupManifest; removed: string[] } {
  const dir = resolve(opts.dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (opts.filesRoot) {
    const fr = resolve(opts.filesRoot);
    if (dir === fr || dir.startsWith(fr + sep)) throw new Error("The backup directory must not be inside the private storage directory.");
  }
  const stamp = new Date(opts.now).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const name = `hcg-store-${stamp}`;
  const staging = join(dir, `.partial-${name}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "files"), { recursive: true, mode: 0o700 });
  const prev = previousHashes(dir);

  // 1. The database, as one consistent copy.
  const dbFile = join(staging, "database.sqlite");
  db.exec(`VACUUM INTO '${dbFile.replaceAll("'", "''")}'`);
  chmodSync(dbFile, 0o600);
  const schemaVersion = (db.prepare("SELECT version FROM schema_version").get() as { version: number } | undefined)?.version ?? 0;
  const refs = referencedFiles(dbFile);

  // 2. Every stored file, in the same synchronous step.
  const stats = { linked: 0, copied: 0, hashed: 0, reusedHashes: 0 };
  const files: BackupFile[] = [];
  const seen = new Set<string>();
  if (opts.filesRoot && existsSync(opts.filesRoot)) {
    const root = resolve(opts.filesRoot);
    for (const key of walk(root).sort()) {
      const src = join(root, key);
      const dest = join(staging, "files", key);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      try { linkSync(src, dest); stats.linked++; } catch { copyFileSync(src, dest); chmodSync(dest, 0o444); stats.copied++; }
      const st = statSync(src);
      const ref = refs.get(key);
      const p = prev.get(key);
      let sha: string;
      if (p && p.ino === st.ino && p.size === st.size && p.mtimeMs === st.mtimeMs) { sha = p.sha256; stats.reusedHashes++; }
      else { sha = sha256File(src); stats.hashed++; }
      files.push({ key, sizeBytes: st.size, sha256: sha, referencedBy: ref ? [ref.referencedBy] : [] });
      seen.add(key);
    }
  }
  const missing = [...refs.entries()].filter(([k]) => !seen.has(k)).map(([key, r]) => ({ key, referencedBy: r.referencedBy, sha256: r.sha256 }));
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    createdAt: new Date(opts.now).toISOString(),
    database: { file: "database.sqlite", sizeBytes: statSync(dbFile).size, sha256: sha256File(dbFile), schemaVersion },
    files,
    missing,
    complete: missing.length === 0,
    stats,
  };
  writeFileSync(join(staging, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  // 3. Only a finished set gets its final name.
  const path = join(dir, name);
  rmSync(path, { recursive: true, force: true });
  renameSync(staging, path);
  chmodSync(path, 0o700);

  const sets = readdirSync(dir).filter((f) => SET.test(f)).sort();
  const removed = sets.slice(0, Math.max(0, sets.length - opts.keep));
  for (const f of removed) rmSync(join(dir, f), { recursive: true, force: true });
  // Copies written by earlier versions (database only) are pruned with the same retention.
  const legacy = readdirSync(dir).filter((f) => LEGACY.test(f)).sort();
  for (const f of legacy.slice(0, Math.max(0, legacy.length - opts.keep))) { rmSync(join(dir, f)); removed.push(f); }
  return { path, manifest, removed };
}

/** @deprecated database-only copies; kept for callers of the earlier API. Use backupStore. */
export function backupDatabase(db: Db, dir: string, keep: number, now: number): { file: string; removed: string[] } {
  const r = backupStore(db, { dir, keep, now, filesRoot: null });
  return { file: join(r.path, "database.sqlite"), removed: r.removed };
}

async function sha256Stream(path: string): Promise<string> {
  const h = createHash("sha256");
  for await (const c of createReadStream(path)) h.update(c as Buffer);
  return h.digest("hex");
}

export interface VerifyReport { ok: boolean; problems: string[]; manifest: BackupManifest | null }

/** Checks a backup set against its manifest: the database and every file hash, and the database's own records. */
export async function verifyBackup(setPath: string): Promise<VerifyReport> {
  const problems: string[] = [];
  const mf = join(setPath, "manifest.json");
  if (!existsSync(mf)) return { ok: false, problems: ["manifest.json is missing: not a backup set (or an unfinished one)."], manifest: null };
  const manifest = JSON.parse(readFileSync(mf, "utf8")) as BackupManifest;
  if (manifest.format !== BACKUP_FORMAT) problems.push(`Unknown backup format ${String(manifest.format)}.`);
  const dbFile = join(setPath, manifest.database.file);
  if (!existsSync(dbFile)) problems.push("The database copy is missing.");
  else if ((await sha256Stream(dbFile)) !== manifest.database.sha256) problems.push("The database copy does not match its recorded SHA-256.");
  for (const f of manifest.files) {
    const p = join(setPath, "files", f.key);
    if (!existsSync(p)) { problems.push(`${f.key}: missing from the set.`); continue; }
    if (statSync(p).size !== f.sizeBytes) problems.push(`${f.key}: size differs from the manifest.`);
    else if ((await sha256Stream(p)) !== f.sha256) problems.push(`${f.key}: SHA-256 differs from the manifest.`);
  }
  if (existsSync(dbFile) && !problems.some((p) => p.startsWith("The database"))) {
    const byKey = new Map(manifest.files.map((f) => [f.key, f]));
    for (const [key, r] of referencedFiles(dbFile)) {
      const f = byKey.get(key);
      if (!f) { if (!manifest.missing.some((m) => m.key === key)) problems.push(`${key}: the database refers to it, but the set neither holds it nor lists it as missing.`); continue; }
      if (r.sha256 && r.sha256 !== f.sha256) problems.push(`${key}: the database records SHA-256 ${r.sha256}, the file is ${f.sha256}.`);
    }
  }
  return { ok: problems.length === 0, problems, manifest };
}

function emptyOrAbsent(path: string): boolean {
  return !existsSync(path) || readdirSync(path).length === 0;
}

export interface RestoreReport { ok: boolean; problems: string[]; databaseFile: string; files: number; schemaVersionBefore: number; schemaVersionAfter: number; integrity: string; auditIntact: boolean }

/**
 * Restores a verified backup set into EMPTY target directories (a new machine, a new volume, or an isolated test):
 * the database into `dataDir/hcg-store.sqlite`, the files into `filesRoot`. Nothing is written unless the whole set
 * verifies. Afterwards the database is opened like the server opens it (pending migrations applied) and checked.
 */
export async function restoreStore(setPath: string, target: { dataDir: string; filesRoot: string; allowMissing?: boolean }): Promise<RestoreReport> {
  const v = await verifyBackup(setPath);
  const fail = (problems: string[]): RestoreReport => ({ ok: false, problems, databaseFile: "", files: 0, schemaVersionBefore: 0, schemaVersionAfter: 0, integrity: "not checked", auditIntact: false });
  if (!v.ok || !v.manifest) return fail(v.problems);
  if (!v.manifest.complete && !target.allowMissing) {
    return fail([`The set is incomplete: ${v.manifest.missing.length} file(s) the database refers to were missing when it was made (${v.manifest.missing.map((m) => m.key).join(", ")}). Restore an earlier complete set, or pass --allow-missing knowingly.`]);
  }
  if (!emptyOrAbsent(target.dataDir)) return fail([`${target.dataDir} is not empty. Restore into an empty directory; never over a live Store.`]);
  if (!emptyOrAbsent(target.filesRoot)) return fail([`${target.filesRoot} is not empty. Restore into an empty directory; never over a live Store.`]);
  mkdirSync(target.dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(target.filesRoot, { recursive: true, mode: 0o700 });
  const databaseFile = join(target.dataDir, "hcg-store.sqlite");
  copyFileSync(join(setPath, v.manifest.database.file), databaseFile);
  chmodSync(databaseFile, 0o600);
  const root = resolve(target.filesRoot);
  for (const f of v.manifest.files) {
    const dest = resolve(root, f.key);
    if (!dest.startsWith(root + sep) || relative(root, dest).startsWith("..")) return fail([`${f.key}: refused path.`]);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    copyFileSync(join(setPath, "files", f.key), dest);
    chmodSync(dest, 0o444);
  }
  // Open it the way the server does (applies any newer migrations), then check it.
  const before = v.manifest.database.schemaVersion;
  const db = openDatabase(target.dataDir);
  const problems: string[] = [];
  let integrity = "unknown";
  let auditIntact = false;
  let after = before;
  try {
    integrity = (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
    if (integrity !== "ok") problems.push(`SQLite integrity check: ${integrity}`);
    auditIntact = auditChainIntact(db);
    if (!auditIntact) problems.push("The publishing audit chain does not verify.");
    after = (db.prepare("SELECT version FROM schema_version").get() as { version: number }).version;
  } finally {
    db.close();
  }
  for (const [key, r] of referencedFiles(databaseFile)) {
    const p = join(root, key);
    if (!existsSync(p)) { if (!target.allowMissing) problems.push(`${key}: referenced by the database but not restored.`); continue; }
    if (r.sha256 && (await sha256Stream(p)) !== r.sha256) problems.push(`${key}: restored file does not match the database's SHA-256.`);
  }
  return { ok: problems.length === 0, problems, databaseFile, files: v.manifest.files.length, schemaVersionBefore: before, schemaVersionAfter: after, integrity, auditIntact };
}
