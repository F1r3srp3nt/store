/**
 * TEST ONLY (LIFEOS-PREORDER-001). The HCG Store server in test mode on port 4179, serving the REAL storefront build
 * (dist/) and the shipped catalogue (LifeOS has no release), with TEST copies of the two LifeOS offers that carry an
 * approved pre-order policy and test dates, SIMULATED HCG Payments and the real draft legal workspace. The shipped
 * offers (server/data/offers.json) stay announced. Used by e2e/lifeos-preorder.spec.ts. Never used for a deployment.
 *
 * Test controls (this process only):
 *   POST /__e2e/clock?at=<ISO>          set the server clock (offer windows, long-stop, degraded window)
 *   POST /__e2e/payments?down=1|0       make HCG Payments unreachable (a payment cannot start) or reachable again
 *   POST /__e2e/release                 simulate an approved current release of LifeOS (Ship to Store approval) and deliver
 *   POST /__e2e/payments-release        make the simulated HCG Payments report LifeOS as commercially released (the only
 *                                       thing that reopens sales after a Store release: docs/RELEASE-AUTHORITY.md)
 *   GET  /__e2e/mail?to=<email>         the captured test mail for an address (interest double opt-in links)
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStoreApp } from "../src/app";
import { parseStoreConfig } from "../src/config";
import { openDatabase } from "../src/db";
import { TestLedgerAuthority } from "../src/entitlements";
import { HcgConnectClient } from "../src/hcg-connect";
import { loadLegalLibrary } from "../src/legal";
import { capturedMail } from "../src/mailer";
import { loadRegistry } from "../src/registry";
import { ROOT } from "./harness";
import { MockHcgConnect } from "./mock-hcg-connect";

const STORE_PORT = 4179;
const IDP_PORT = 4180;
const FOUNDING_KEYS = ["lifeos.founding-player", "lifeos.founding-generation.2026", "pip.founding-player.2026"];
const PREORDER = {
  approved: true, expectedDelivery: "2027-03-01T00:00:00+01:00", longStop: "2027-04-01T00:00:00+02:00",
  platforms: ["macOS: native Mac app, macOS 14 Sonoma or later (TEST)"], includedAtDelivery: ["Command Deck, Daily Missions, Quests and Realms (TEST)"],
};
const BASE = {
  productId: "hcg-lifeos", centralProductId: "hcg.lifeos", editionId: null, kind: "one-time", interval: null, currency: "NOK", grants: [{ edition: "default" }],
  status: "approved-for-sale", customerTypes: ["guest"], tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" },
  systemRequirements: ["macOS 14 Sonoma or later (TEST)"], legalDocuments: ["early-access-terms"], preorder: PREORDER, testOnly: true,
};
const OFFERS = [
  { ...BASE, id: "lifeos-founding-player", title: "Founding Edition", unitAmount: 69900, availableFrom: null, availableUntil: "2027-01-01T00:00:00+01:00", licence: { type: "perpetual", updates: "all", major: null, entitlements: FOUNDING_KEYS } },
  { ...BASE, id: "lifeos-standalone", title: "Standard Edition", unitAmount: 99900, availableFrom: "2027-01-01T00:00:00+01:00", availableUntil: null, licence: { type: "perpetual", updates: "all", major: null } },
];

const idp = new MockHcgConnect();
idp.controlEndpoint = true;
await idp.start(IDP_PORT);

const reg = mkdtempSync(join(tmpdir(), "hcg-store-lifeos-e2e-"));
writeFileSync(join(reg, "offers.json"), JSON.stringify({ offers: OFFERS }));
writeFileSync(join(reg, "artifacts.json"), JSON.stringify({ artifacts: [] }));
// A copy of the shipped simulated HCG Payments offers, so /__e2e/payments-release can change what it reports.
const simulatedOffersFile = join(reg, "simulated-payments-offers.json");
writeFileSync(simulatedOffersFile, readFileSync(join(ROOT, "server/data/simulated-payments-offers.json")));

const origin = `http://127.0.0.1:${STORE_PORT}`;
const cfg = parseStoreConfig({
  HCG_STORE_MODE: "test",
  HCG_STORE_PUBLIC_ORIGIN: origin,
  HCG_CONNECT_ISSUER: `${idp.origin}/auth/v1`,
  HCG_CONNECT_AUTHORIZATION_ENDPOINT: `${idp.origin}/auth/v1/oauth/authorize`,
  HCG_CONNECT_TOKEN_ENDPOINT: `${idp.origin}/auth/v1/oauth/token`,
  HCG_CONNECT_JWKS_URI: `${idp.origin}/auth/v1/.well-known/jwks.json`,
  HCG_CONNECT_CLIENT_ID: idp.clientId,
  HCG_CONNECT_REDIRECT_URI: `${origin}/auth/callback`,
  HCG_STORE_ENTITLEMENT_AUTHORITY: "test-ledger",
  HCG_STORE_PAYMENT_PROVIDER: "test",
  HCG_STORE_PROTECTED_DOWNLOADS: "disabled",
  HCG_STORE_ARTIFACT_STORAGE_DIR: reg,
  HCG_STORE_STATIC_DIR: join(ROOT, "dist"),
  HCG_CATALOGUE_DIR: join(ROOT, "catalogue"),
  HCG_STORE_OFFERS_FILE: join(reg, "offers.json"),
  HCG_STORE_ARTIFACTS_FILE: join(reg, "artifacts.json"),
  HCG_STORE_GUEST_COMMERCE: "test",
  HCG_STORE_GUEST_PAYMENTS: "simulated",
  HCG_STORE_SIMULATED_PAYMENTS_OFFERS_FILE: simulatedOffersFile,
  HCG_STORE_LEGAL_DIR: join(ROOT, "legal"),
  HCG_STORE_PRIVACY_GATE: "report",
});
const registry = loadRegistry({ catalogueDir: cfg.catalogueDir, offersFile: cfg.offersFile, artifactsFile: cfg.artifactsFile, testMode: true });
const db = openDatabase(":memory:");
let offset = Date.parse("2026-12-15T12:00:00Z") - Date.now();
const now = () => Date.now() + offset;
let paymentsDown = false;
const app = createStoreApp({
  cfg, db, registry, now,
  connect: new HcgConnectClient(cfg.hcgConnect!),
  authority: new TestLedgerAuthority(db, now),
  legal: loadLegalLibrary(join(ROOT, "legal")),
  guestHooks: {
    beforeGatewayCreate: () => {
      if (paymentsDown) throw new Error("TEST: HCG Payments unreachable");
    },
  },
});

createServer((req, res) => {
  const u = new URL(req.url ?? "/", origin);
  const done = (body: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (u.pathname === "/__e2e/clock" && req.method === "POST") {
    offset = Date.parse(u.searchParams.get("at")!) - Date.now();
    return done({ now: new Date(now()).toISOString() });
  }
  if (u.pathname === "/__e2e/payments" && req.method === "POST") {
    paymentsDown = u.searchParams.get("down") === "1";
    return done({ paymentsDown });
  }
  if (u.pathname === "/__e2e/release" && req.method === "POST") {
    const p = app.deps.registry.catalogue.products.find((x) => x.id === "hcg-lifeos")!;
    app.deps.registry.catalogue.releases.push({ id: "hcg-lifeos-test-release", productId: "hcg-lifeos", status: "approved", artifacts: [] } as never);
    (p as { currentReleaseId: string | null }).currentReleaseId = "hcg-lifeos-test-release";
    // What the server's interval does in production (main.ts): deliver the pre-orders that are now deliverable.
    return done({ released: true, delivered: app.guest.releaseDue() });
  }
  if (u.pathname === "/__e2e/payments-release" && req.method === "POST") {
    const doc = JSON.parse(readFileSync(simulatedOffersFile, "utf8")) as { offers: Record<string, unknown>[] };
    const releasedAt = new Date(now()).toISOString();
    for (const o of doc.offers) o.release = { state: "released", releasedAt };
    writeFileSync(simulatedOffersFile, JSON.stringify(doc));
    // What the next scheduled read of HCG Payments' offers would see.
    void app.guest.offerWindows!.refresh().then(() => done({ releasedAt }));
    return;
  }
  if (u.pathname === "/__e2e/mail" && req.method === "GET") return done(capturedMail(cfg, db, u.searchParams.get("to") ?? ""));
  void app.handle(req, res);
}).listen(STORE_PORT, "127.0.0.1", () => {
  console.log(`TEST HCG Store (LifeOS pre-orders) on ${origin}`);
});
