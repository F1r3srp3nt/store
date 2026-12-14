/**
 * Lists Founding Player payments confirmed after their reservation whose refund is still open (requested or failed),
 * as JSON, for HCG staff: `node server-dist/founding-late-refunds.mjs` (on Fly.io, through `fly ssh console`). Pass
 * `--all` to include completed refunds. Opens the database read-only and prints no customer contact details. A failed
 * refund is resolved in HCG Payments (the refund is keyed to the payment request, so it is never sent twice); the
 * Store marks it completed when HCG Payments reports the refund.
 */
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { foundingLateRefunds } from "./founding-late-refunds";

const dataDir = process.env.HCG_STORE_DATA_DIR ?? "data";
const db = new DatabaseSync(join(dataDir, "hcg-store.sqlite"), { readOnly: true });
process.stdout.write(JSON.stringify(foundingLateRefunds(db, { all: process.argv.includes("--all") }), null, 2) + "\n");
db.close();
