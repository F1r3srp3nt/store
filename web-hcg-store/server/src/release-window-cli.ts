/**
 * Operator command for release-verification windows (release-authority.ts, docs/RELEASE-AUTHORITY.md; founder
 * Option A, 20 Dec 2026). Runs on the server, never over HTTP. Text is passed base64-encoded so no shell quoting can
 * alter it.
 *
 *   node server-dist/release-window.mjs open   --product hcg-lifeos --by-b64 <b64> --reason-b64 <b64>
 *        From now on nothing of the product can be bought (every purchase path). Open it BEFORE publishing the
 *        release artefact: Ship to Store refuses to publish a pre-order product's artefact without it.
 *   node server-dist/release-window.mjs close  --product hcg-lifeos --by-b64 <b64>
 *        Only once HCG Payments reports the product's commercial release (a fresh, consistent read of its offers);
 *        that answer is kept with the window. Anything else leaves the window open and exits 1.
 *   node server-dist/release-window.mjs status [--product hcg-lifeos]
 *        The windows, and (with --product) the six release stages including HCG Payments' current answer.
 *
 * It never changes an order, a price, a deadline, the Founding campaign or a release, and never delivers anything.
 */
import { parseStoreConfig } from "./config";
import { openDatabase } from "./db";
import { OfferWindows, type CommercialRelease } from "./offer-windows";
import { HcgPaymentsStoreOrders } from "./payments-contract";
import { closeReleaseWindow, listReleaseWindows, openReleaseWindow, releaseStages, ReleaseWindowError, windowView } from "./release-authority";
import { loadRegistry } from "./registry";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  const v = i > 0 ? process.argv[i + 1] : undefined;
  return v === undefined || v.startsWith("--") ? undefined : v;
};
const b64 = (name: string) => Buffer.from(arg(name) ?? "", "base64").toString("utf8");
const out = (v: unknown) => process.stdout.write(JSON.stringify(v, null, 2) + "\n");

const cfg = parseStoreConfig(process.env);
delete process.env.HCG_STORE_LICENSE_SIGNING_KEY;
const db = openDatabase(cfg.dataDir);
const registry = loadRegistry({ catalogueDir: cfg.catalogueDir, offersFile: cfg.offersFile, artifactsFile: cfg.artifactsFile, testMode: cfg.mode === "test" });

/** HCG Payments' current answer for the product, read now (never a cached one). Without HCG Payments: unknown. */
async function paymentsRelease(productId: string): Promise<CommercialRelease> {
  if (!cfg.hcgPayments) return { state: "unknown", releasedAt: null, reason: "offers_not_loaded" };
  const client = new HcgPaymentsStoreOrders(cfg.hcgPayments, Date.now);
  const w = new OfferWindows(() => client.offers(), Date.now);
  await w.refresh();
  registry.release = w.releaseOf;
  registry.releaseView = w.releaseViewOf;
  return w.releaseOf(productId, Date.now());
}

try {
  const cmd = process.argv[2];
  const product = arg("--product");
  if (cmd === "open") {
    if (!product) throw new ReleaseWindowError("product_required", "--product is required.");
    out({ opened: windowView(openReleaseWindow(db, registry, { productId: product, by: b64("--by-b64"), reason: b64("--reason-b64"), now: Date.now() })), note: "No purchase of this product is possible until the window is closed after HCG Payments confirms its commercial release." });
  } else if (cmd === "close") {
    if (!product) throw new ReleaseWindowError("product_required", "--product is required.");
    const release = await paymentsRelease(product);
    out({ closed: windowView(closeReleaseWindow(db, { productId: product, by: b64("--by-b64"), now: Date.now(), release })), note: "Purchases follow the offers' own windows again; a released product is sold as an ordinary purchase." });
  } else if (cmd === "status") {
    const stages = product ? (await paymentsRelease(product), releaseStages(db, registry, product, Date.now())) : null;
    out({ windows: listReleaseWindows(db, product).map(windowView), ...(stages ? { stages } : {}) });
  } else {
    out({ error: "Use: open | close | status" });
    process.exitCode = 1;
  }
} catch (e) {
  if (e instanceof ReleaseWindowError) {
    out({ error: e.code, message: e.message });
    process.exitCode = 1;
  } else throw e;
} finally {
  db.close();
}
