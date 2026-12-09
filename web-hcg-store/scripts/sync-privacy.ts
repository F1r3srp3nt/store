/**
 * Writes the privacy declarations people approved in HCG Store into catalogue/privacy-declarations.json. Approved and
 * superseded entries come only from here (source "hcg-store-privacy-approval"); a prepared entry for the same product
 * and declaration version is replaced by its approval. Prepared entries for other versions stay.
 *
 *   npm run privacy:sync -- --production        read the deployed server's records through `fly ssh console`
 *   npm run privacy:sync -- --data-dir <dir>    read a local server's database (read-only)
 *   npm run privacy:sync -- --from <file.json>  read a saved export (`node server-dist/privacy-export.mjs`)
 *   add --check                                  change nothing; exit 1 if the catalogue is out of date
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateDeclarations, type CatalogueDeclaration, type DeclarationsDocument } from "../src/domain/privacy-declaration";
import { exportApprovedFromDb } from "../server/src/privacy-governance";

const root = resolve(import.meta.dirname, "..");
const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function load(): CatalogueDeclaration[] {
  const from = arg("--from");
  if (from) return (JSON.parse(readFileSync(from, "utf8")) as { declarations: CatalogueDeclaration[] }).declarations;
  const dataDir = arg("--data-dir");
  if (dataDir) {
    const db = new DatabaseSync(join(dataDir, "hcg-store.sqlite"), { readOnly: true });
    try { return exportApprovedFromDb(db); } finally { db.close(); }
  }
  if (process.argv.includes("--production")) {
    const app = /^app\s*=\s*"([^"]+)"/m.exec(readFileSync(join(root, "fly.toml"), "utf8"))?.[1];
    if (!app) throw new Error("fly.toml has no app name.");
    const r = spawnSync("fly", ["ssh", "console", "--app", app, "--command", "node --no-warnings server-dist/privacy-export.mjs"], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`fly ssh console failed (${r.status}): ${(r.stderr || r.error?.message || "").trim().slice(0, 400)}`);
    const line = r.stdout.trim().split("\n").filter((l) => l.startsWith("{")).pop();
    if (!line) throw new Error("The server printed no privacy approvals.");
    return (JSON.parse(line) as { declarations: CatalogueDeclaration[] }).declarations;
  }
  throw new Error("Say where the approvals come from: --production, --data-dir <dir> or --from <file>.");
}

const path = join(root, "catalogue/privacy-declarations.json");
const doc = JSON.parse(readFileSync(path, "utf8")) as DeclarationsDocument;
const approved = load();
const key = (d: CatalogueDeclaration) => `${d.content.productId}@${d.content.declarationVersion}`;
const approvedKeys = new Set(approved.map(key));
const next: DeclarationsDocument = {
  ...doc,
  declarations: [...doc.declarations.filter((d) => !approvedKeys.has(key(d)) && d.source.kind === "prepared"), ...approved]
    .sort((a, b) => key(a).localeCompare(key(b))),
};
const products = (JSON.parse(readFileSync(join(root, "catalogue/products.json"), "utf8")) as { products: { id: string }[] }).products;
const v = validateDeclarations(next, products, sha256);
if (!v.ok) {
  console.error("The generated privacy declarations do not validate; nothing was written:");
  for (const e of v.errors) console.error(`  ${e}`);
  process.exit(1);
}
const out = JSON.stringify(next, null, 2) + "\n";
const changed = out !== readFileSync(path, "utf8");
if (process.argv.includes("--check")) {
  if (changed) { console.error("✖ catalogue/privacy-declarations.json is out of date: run npm run privacy:sync"); process.exit(1); }
  console.log("✔ catalogue/privacy-declarations.json matches the approvals.");
} else {
  if (changed) writeFileSync(path, out);
  console.log(changed ? `✔ wrote ${approved.length} approved declaration(s).` : "✔ already up to date.");
}
