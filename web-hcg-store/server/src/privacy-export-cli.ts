/**
 * Prints the privacy declarations people approved in HCG Store as JSON (privacy-governance.ts exportApprovedFromDb):
 * `node server-dist/privacy-export.mjs` (on Fly.io, through `fly ssh console`). Opens the database read-only and
 * prints no privacy request data. `npm run privacy:sync` turns the output into catalogue/privacy-declarations.json.
 */
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exportApprovedFromDb } from "./privacy-governance";

const dataDir = process.env.HCG_STORE_DATA_DIR ?? "data";
const db = new DatabaseSync(join(dataDir, "hcg-store.sqlite"), { readOnly: true });
process.stdout.write(JSON.stringify({ format: "hcg.store.privacy-approvals/1", declarations: exportApprovedFromDb(db) }) + "\n");
db.close();
