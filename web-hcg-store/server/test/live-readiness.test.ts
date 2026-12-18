// @vitest-environment node
/**
 * Commercial Readiness 003, St-9: live guest commerce is implemented but not activated.
 *
 * HCG_STORE_GUEST_COMMERCE=live only starts when every launch condition holds, and the server lists every condition
 * that does not (fail closed). Today it cannot start at all: no production mail transport is approved (St-2) and the
 * HCG Payments client is still test-mode only. Both refusals are deliberate and stay until the founder authorizes
 * activation. A production Store also never treats a test-mode payment as paid, and never shares a database with
 * test purchases.
 *
 * Synthetic data and the SIMULATED HCG Payments gateway only. No money moves.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, liveGuestCommerceProblems, parseStoreConfig } from "../src/config";
import { openDatabase } from "../src/db";
import { liveStartupProblems } from "../src/guest-commerce";
import type { LegalLibrary } from "../src/legal";
import { signServiceRequest, STORE_PAYMENTS_CONTRACT } from "../src/payments-contract";
import { startHarness, type Harness } from "./harness";

const root = resolve(import.meta.dirname, "../..");
type Json = Record<string, any>;
const body = async (r: Response) => (await r.json()) as Json;

/** fly.toml [env]: the production configuration as deployed (guest commerce disabled). */
function flyEnv(): Record<string, string> {
  const section = readFileSync(join(root, "fly.toml"), "utf8").split(/^\[env\]\s*$/m)[1]!.split(/^\[/m)[0]!;
  const env: Record<string, string> = {};
  for (const m of section.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*"([^"]*)"\s*(?:#.*)?$/gm)) env[m[1]!] = m[2]!;
  return env;
}
const prod = () => ({ ...flyEnv(), HCG_STORE_SECRET_KEY: Buffer.alloc(32, 9).toString("base64") });
const refused = (env: Record<string, string | undefined>) => {
  try {
    parseStoreConfig(env);
    return [];
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    return e.problems;
  }
};

/** Every condition met, as the launch configuration would have it (no values are real). */
const READY_ENV: Record<string, string> = {
  HCG_STORE_GUEST_COMMERCE_APPROVED: "founder-approved",
  HCG_STORE_PAYMENTS_URL: "https://payments.example.test",
  HCG_STORE_PAYMENTS_EVENTS_SECRET: Buffer.alloc(32, 3).toString("base64"),
  HCG_STORE_LEGAL_DIR: "/app/legal",
  HCG_STORE_PAYMENTS_DEFERRED_DELIVERY: "agreed",
  HCG_STORE_PAYMENTS_PREORDERS: "agreed",
  HCG_STORE_SECRET_KEY: Buffer.alloc(32, 9).toString("base64"),
  HCG_STORE_DATA_DIR: "/data",
};
/** St-2 will add the approved production transport; until then the list is empty and live cannot start. */
const APPROVED = ["approved-transport"];
const READY = { test: false, gateway: "hcg-payments", hcgPayments: true, mail: "approved-transport", claims: "disabled", licenceKey: { kid: "hcg-store-2027-01" } };

describe("St-9: live guest commerce refuses to start unless every launch condition holds", () => {
  it("the deployed production configuration keeps guest commerce disabled", () => {
    const c = parseStoreConfig(prod());
    expect(c.mode).toBe("production");
    expect(c.guestCommerce).toMatchObject({ enabled: false, live: false, claimsEnabled: false });
  });

  it("switching production to live without the launch conditions lists every unmet one and does not start", () => {
    const problems = refused({ ...prod(), HCG_STORE_GUEST_COMMERCE: "live" });
    const live = problems.filter((p) => p.startsWith("Live guest commerce:"));
    for (const m of [/founder's explicit authorization/, /HCG Payments must be the payment provider/, /EVENTS_SECRET must be set/, /approved legal documents/, /production mail transport \(St-2\)/, /deferred delivery/, /pre-orders/, /production licence-signing key/]) {
      expect(live.some((p) => m.test(p)), String(m)).toBe(true);
    }
  });

  it("with HCG Payments configured, the existing test-mode-only safeguard of the HCG Payments client still refuses production", () => {
    const problems = refused({ ...prod(), ...READY_ENV, HCG_STORE_GUEST_COMMERCE: "live", HCG_STORE_GUEST_PAYMENTS: "hcg-payments", HCG_STORE_PAYMENT_PROVIDER: "hcg-payments", HCG_STORE_PAYMENTS_CLIENT_ID: "hcg-store", HCG_STORE_PAYMENTS_CLIENT_SECRET: "x".repeat(40) });
    expect(problems).toContain("HCG Payments can only be used in test mode. Live payments need the founder's explicit approval.");
    expect(problems.some((p) => /production mail transport/.test(p))).toBe(true);
  });

  it("is refused in test mode: test guest commerce uses HCG_STORE_GUEST_COMMERCE=test", () => {
    expect(liveGuestCommerceProblems(READY_ENV, { ...READY, test: true }, APPROVED)).toEqual([expect.stringMatching(/only in production mode/)]);
  });

  it("with every other condition met, the one remaining blocker is the production mail transport (St-2)", () => {
    // Today no production transport is approved, so even a fully configured server does not start.
    expect(liveGuestCommerceProblems(READY_ENV, READY)).toEqual([expect.stringMatching(/production mail transport \(St-2\); none is configured/)]);
    // Once St-2 approves one, the same configuration passes; the capture and no-mail modes never do.
    expect(liveGuestCommerceProblems(READY_ENV, READY, APPROVED)).toEqual([]);
    expect(liveGuestCommerceProblems(READY_ENV, { ...READY, mail: "none" }, APPROVED)).toHaveLength(1);
    expect(liveGuestCommerceProblems(READY_ENV, { ...READY, mail: "test-capture" }, APPROVED)).toHaveLength(1);
  });

  it.each([
    ["founder authorization missing", { HCG_STORE_GUEST_COMMERCE_APPROVED: undefined }, {}, /founder's explicit authorization/],
    ["founder authorization misspelt", { HCG_STORE_GUEST_COMMERCE_APPROVED: "yes" }, {}, /founder's explicit authorization/],
    ["simulated payments", {}, { gateway: "simulated" }, /HCG Payments must be the payment provider/],
    ["HCG Payments not configured", {}, { hcgPayments: false }, /HCG Payments must be the payment provider/],
    ["payments over http", { HCG_STORE_PAYMENTS_URL: "http://payments.example.test" }, {}, /must be https/],
    ["no event signing secret", { HCG_STORE_PAYMENTS_EVENTS_SECRET: undefined }, {}, /EVENTS_SECRET must be set/],
    ["no legal documents", { HCG_STORE_LEGAL_DIR: undefined }, {}, /approved legal documents/],
    ["account linking on at the opening", {}, { claims: "enabled" }, /account linking stays off at the opening/],
    ["deferred delivery not agreed", { HCG_STORE_PAYMENTS_DEFERRED_DELIVERY: undefined }, {}, /deferred delivery must be enabled/],
    ["pre-orders not agreed", { HCG_STORE_PAYMENTS_PREORDERS: undefined }, {}, /paid pre-orders must be agreed/],
    ["no licence-signing key", {}, { licenceKey: null }, /production licence-signing key/],
    ["a test licence-signing key", {}, { licenceKey: { kid: "test-1a2b3c4d" } }, /production licence-signing key/],
    ["no secret key", { HCG_STORE_SECRET_KEY: undefined }, {}, /HCG_STORE_SECRET_KEY must be set/],
    ["an in-memory database", { HCG_STORE_DATA_DIR: ":memory:" }, {}, /production database volume/],
    ["a relative database path", { HCG_STORE_DATA_DIR: "data" }, {}, /production database volume/],
    ["simulated-payments settings present", { HCG_STORE_SIMULATED_PAYMENTS_OFFERS_FILE: "/app/offers.json" }, {}, /no simulated-payments settings/],
  ] as const)("refuses: %s", (_name, env, s, message) => {
    const e = Object.fromEntries(Object.entries({ ...READY_ENV, ...env }).filter(([, v]) => v !== undefined)) as Record<string, string>;
    const problems = liveGuestCommerceProblems(e, { ...READY, ...s } as typeof READY, APPROVED);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
  });
});

describe("St-9: database separation and legal readiness are checked when the server starts", () => {
  let h: Harness | undefined;
  afterEach(async () => {
    await h?.stop();
    h = undefined;
  });
  const legal = (problems: string[] = []) => ({ problems }) as unknown as LegalLibrary;

  it("a fresh production database with approved legal texts passes", () => {
    expect(liveStartupProblems(openDatabase(":memory:"), legal(), true)).toEqual([]);
  });

  it("refuses missing or unready legal documents", () => {
    expect(liveStartupProblems(openDatabase(":memory:"), null, true)).toEqual([expect.stringMatching(/legal documents could not be loaded/)]);
    expect(liveStartupProblems(openDatabase(":memory:"), legal(["en/terms: hash mismatch"]), false)).toEqual([expect.stringMatching(/not ready for live sales: en\/terms: hash mismatch/)]);
    expect(liveStartupProblems(openDatabase(":memory:"), legal(), false)).toEqual([expect.stringMatching(/no seller support contact/)]);
  });

  it("refuses a database that has held test purchases: test payments, test-key licences and simulated payments", async () => {
    h = await startHarness({ env: { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated" }, extraOffers: [OFFER] });
    await testPurchase(h);
    const problems = liveStartupProblems(h.db, legal(), true);
    expect(problems).toHaveLength(3);
    expect(problems.join("\n")).toMatch(/test-mode payments/);
    expect(problems.join("\n")).toMatch(/licences signed with a test key/);
    expect(problems.join("\n")).toMatch(/simulated payments/);
  });
});

const OFFER = {
  productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", kind: "one-time", interval: null, currency: "NOK", testOnly: true, status: "approved-for-sale", systemRequirements: ["macOS 14 or later (TEST)"],
  id: "fixture-guest-live-readiness-test", editionId: "unleashed", title: "Live readiness (TEST)", unitAmount: 69900, grants: [{ edition: "unleashed" }], customerTypes: ["guest", "connected"],
  tax: { jurisdiction: "NO", rateBasisPoints: 2500, inclusive: true, label: "MVA" }, licence: { type: "perpetual", updates: "all", major: null },
} as const;

async function startOrder(h: Harness) {
  const c = h.anonymous();
  const r = await c.post("/api/v1/orders", { offerId: OFFER.id, email: "ann@example.test", quote: { amount: OFFER.unitAmount, currency: OFFER.currency }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
  return { c, r };
}
async function testPurchase(h: Harness) {
  const { c, r } = await startOrder(h);
  expect(r.status).toBe(201);
  const o = await body(r);
  await c.get(o.checkoutUrl);
  expect((await c.request(o.checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "outcome=pay" })).status).toBe(302);
}

describe("St-9: a production Store never treats a test-mode payment as paid", () => {
  let h: Harness | undefined;
  afterEach(async () => {
    if (h) (h.cfg as { mode: string }).mode = "test";
    await h?.stop();
    h = undefined;
  });
  const GUEST = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated" };

  // These run a test-mode harness and then switch the running configuration to production: live configuration
  // cannot start today (see above), and the checks under test read the mode at request time.
  it("refuses a test-mode payment request when starting a production checkout; nothing is charged", async () => {
    h = await startHarness({ env: GUEST, extraOffers: [OFFER] });
    (h.cfg as { mode: string }).mode = "production";
    const { r } = await startOrder(h);
    expect(r.status).toBe(502);
    expect((await body(r)).error.code).toBe("payments_contract_mismatch");
    expect(h.db.prepare("SELECT status, payment_mode FROM orders").all()).toEqual([{ status: "cancelled", payment_mode: null }]);
  });

  it("refuses test-mode payment events, signed or not", async () => {
    h = await startHarness({ env: GUEST, extraOffers: [OFFER] });
    const { r } = await startOrder(h);
    const orderId = (await body(r)).orderId as string;
    const pr = (h.db.prepare("SELECT payment_request_id FROM orders WHERE id = ?").get(orderId) as { payment_request_id: string }).payment_request_id;
    (h.cfg as { mode: string }).mode = "production";
    const send = (mode: string, id: string) => {
      const raw = JSON.stringify({ contract: STORE_PAYMENTS_CONTRACT, event_id: id, type: "payment.confirmed", occurred_at: "2026-11-15T12:00:00Z", mode, store_order_id: orderId, payment_request_id: pr });
      const headers = { "content-type": "application/json", ...signServiceRequest(h!.cfg.guestCommerce.eventsSecret!, "hcg-payments", "POST", "/api/s2s/v1/payments/events", raw, h!.clock.now()) };
      return fetch(h!.origin + "/api/s2s/v1/payments/events", { method: "POST", headers, body: raw });
    };
    const test = await send("test", "evt_prod_test_0001");
    expect(test.status).toBe(422);
    expect((await body(test)).error.code).toBe("wrong_mode");
    // A live-mode event passes the mode check (and is then refused for its own reasons: the payment is not confirmed).
    expect((await body(await send("live", "evt_prod_live_0001"))).error.code).not.toBe("wrong_mode");
    expect((h.db.prepare("SELECT status FROM orders WHERE id = ?").get(orderId) as { status: string }).status).toBe("awaiting_payment");
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM licences").get() as { n: number }).n).toBe(0);
  });
});
