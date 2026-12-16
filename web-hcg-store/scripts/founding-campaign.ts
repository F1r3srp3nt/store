/**
 * Prepares the Founding Player campaign windows for an authorised opening (server/src/founding-campaign.ts).
 *
 *   npm run offers:founding-campaign -- --opening 2027-02-01T12:00:00+01:00          (dry run: prints the change)
 *   npm run offers:founding-campaign -- --opening 2027-02-01T12:00:00+01:00 --write  (writes server/data/offers.json)
 *
 * It changes only availableFrom/availableUntil of the two LifeOS offers. It never changes a price or a status:
 * opening sales is the founder's separate approval.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyCampaign, FOUNDING_OFFER_ID, STANDARD_OFFER_ID } from "../server/src/founding-campaign";

const i = process.argv.indexOf("--opening");
const opening = i > 0 ? Date.parse(process.argv[i + 1] ?? "") : NaN;
if (!Number.isFinite(opening)) {
  console.error("Use: --opening <ISO 8601 instant with offset> [--write]");
  process.exit(1);
}
const file = join(import.meta.dirname, "..", "server/data/offers.json");
const doc = JSON.parse(readFileSync(file, "utf8")) as { offers: { id: string; unitAmount: number; currency: string; status: string; availableFrom?: string | null; availableUntil?: string | null }[] };
const { offers, window } = applyCampaign(doc.offers, opening);
const pick = (list: typeof offers) => list.filter((o) => o.id === FOUNDING_OFFER_ID || o.id === STANDARD_OFFER_ID).map((o) => ({ id: o.id, status: o.status, price: `${o.unitAmount / 100} ${o.currency}`, availableFrom: o.availableFrom ?? null, availableUntil: o.availableUntil ?? null }));
console.log(JSON.stringify({ window, before: pick(doc.offers), after: pick(offers) }, null, 2));
if (process.argv.includes("--write")) {
  writeFileSync(file, JSON.stringify({ ...doc, offers }, null, 2) + "\n");
  console.log("Written. Run npm run check, and keep the offers announced until the founder approves activation.");
}
