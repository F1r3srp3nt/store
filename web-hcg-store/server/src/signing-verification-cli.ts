/**
 * Operator command for HCG Store's own macOS signing verification (signing-verification.ts). Runs on the server, never
 * over HTTP; the verify-macos-signing workflow calls it through Fly's SSH, so only someone with this repository's Fly
 * deploy access can record a verification.
 *
 *   node server-dist/with-machine-env.mjs /tmp/signing-verification.mjs describe --artifact art-…
 *       prints the stored file's facts and where its bytes are (the macOS runner fetches exactly those bytes)
 *   node server-dist/with-machine-env.mjs /tmp/signing-verification.mjs record --artifact art-… --file /tmp/x.json --recorded-by-b64 <b64>
 *       records the macOS runner's result, refused unless it describes exactly the stored bytes
 */
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { parseStoreConfig } from "./config";
import { openDatabase } from "./db";
import { recordSigningVerification, SigningVerificationError } from "./signing-verification";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  const v = i > 0 ? process.argv[i + 1] : undefined;
  return v === undefined || v.startsWith("--") ? undefined : v;
};
const cfg = parseStoreConfig(process.env);
const db = openDatabase(cfg.dataDir);
try {
  const id = arg("--artifact") ?? "";
  if (!/^art-[a-f0-9]{16}$/.test(id)) throw new SigningVerificationError("--artifact art-<16 hex> is required.");
  const cmd = process.argv[2];
  if (cmd === "describe") {
    const a = db.prepare(`SELECT a.id, a.release_id, a.file_name, a.size_bytes, a.sha256, a.status, a.platform, a.format, a.storage_key, r.product_id, r.version, r.build, r.status AS release_status
                          FROM pub_artifacts a JOIN pub_releases r ON r.id = a.release_id WHERE a.id = ?`).get(id) as Record<string, string | number | null> | undefined;
    if (!a) throw new SigningVerificationError("No such file.");
    if (a.status !== "verified" || !a.storage_key || !a.sha256) throw new SigningVerificationError(`The file is ${a.status}; only a file HCG Store verified can be signing-verified.`);
    if (a.platform !== "macos") throw new SigningVerificationError("Only macOS files are verified this way.");
    if (!["zip", "dmg", "pkg"].includes(String(a.format))) throw new SigningVerificationError(`A ${a.format} file is not verified this way (zip of a .app, dmg or pkg).`);
    const root = resolve(cfg.artifactStorageDir || ".");
    const path = resolve(root, String(a.storage_key));
    if (!path.startsWith(root + sep)) throw new SigningVerificationError("Refused storage path.");
    process.stdout.write(JSON.stringify({
      artifactId: a.id, releaseId: a.release_id, productId: a.product_id, version: a.version, build: a.build, releaseStatus: a.release_status,
      fileName: a.file_name, sizeBytes: a.size_bytes, sha256: a.sha256, format: a.format, storagePath: path,
    }) + "\n");
  } else if (cmd === "record") {
    const raw = JSON.parse(readFileSync(arg("--file") ?? "", "utf8")) as { artifact?: { id?: string } };
    if (raw.artifact?.id !== id) throw new SigningVerificationError("The result names another file.");
    const recordedBy = Buffer.from(arg("--recorded-by-b64") ?? "", "base64").toString("utf8");
    const out = recordSigningVerification(db, raw, { now: Date.now(), recordedBy });
    process.stdout.write(JSON.stringify({ recorded: out }) + "\n");
  } else {
    throw new SigningVerificationError("Usage: describe|record --artifact art-…");
  }
} catch (e) {
  process.stdout.write(JSON.stringify({ error: e instanceof SigningVerificationError ? e.message : `Refused: ${(e as Error).message}` }) + "\n");
  process.exitCode = 1;
} finally {
  db.close();
}
