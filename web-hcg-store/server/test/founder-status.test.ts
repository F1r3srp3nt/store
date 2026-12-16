// @vitest-environment node
/**
 * GET /api/v1/publishing/founder-status: the Control Center's read-only founder indicator. It reports exactly the
 * check the readiness panel uses before a founder exception (HCG's Founder policy plus HCG Store founder-owned), says
 * what is missing, never says yes when HCG cannot answer, records nothing, and is Store administration only in the
 * browser.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { startHarness, type Harness } from "./harness";

const FOUNDER = { sub: "user-founder", email: "founder@example.test", name: "Founder" };
const STAFF = { sub: "user-staff", email: "staff@example.test", name: "Staff" };
const CUSTOMER = { sub: "user-customer", email: "customer@example.test", name: "Customer" };
const ALL = ["store.publish", "store.release.approve", "store.release.publish"];
type J = Record<string, any>;
const PATH = "/api/v1/publishing/founder-status";

let h: Harness;
let ledger: TestLedgerAuthority;
beforeEach(async () => {
  h = await startHarness({
    env: { HCG_STORE_PUBLISHING: "enabled", HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish", HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve", HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish" },
  });
  ledger = h.authority as TestLedgerAuthority;
  for (const u of [FOUNDER, STAFF]) {
    for (const f of [...ALL, "store.admin"]) ledger.grant(u.sub, "hcg.store", featureEdition(f), "test", null);
  }
  ledger.setFounderPolicy(FOUNDER.sub, true);
});
afterEach(async () => h.stop());

const auditCount = () => (h.db.prepare("SELECT COUNT(*) AS n FROM pub_audit").get() as { n: number }).n;

describe("founder status (Control Center indicator)", () => {
  it("confirms the Founder when HCG reports the Founder policy and HCG Store founder-owned, and records nothing", async () => {
    const c = await h.signIn(FOUNDER);
    const before = auditCount();
    const r = await c.request(PATH);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const b = (await r.json()) as J;
    expect(b).toMatchObject({
      format: "hcg.store.founder-status/1", status: "confirmed", founderPolicy: true, storeOwnership: "founder_owner",
      permissions: { submit: true, approve: true, publish: true }, canRecordFounderException: true, missing: [],
    });
    expect(auditCount()).toBe(before);
  });

  it("says no, and why, for an administrator HCG does not confirm as Founder", async () => {
    const b = (await (await (await h.signIn(STAFF)).request(PATH)).json()) as J;
    expect(b.status).toBe("not-confirmed");
    expect(b.founderPolicy).toBe(false);
    expect(b.canRecordFounderException).toBe(false);
    expect(b.missing.join(" ")).toMatch(/Founder policy \(founder_owner_all_products\)/);
    expect(b.missing.join(" ")).toMatch(/HCG Store \(hcg\.store\) as founder-owned/);
  });

  it("lists a missing central permission even for the Founder", async () => {
    ledger.revoke(FOUNDER.sub, "hcg.store", featureEdition("store.release.publish"), "test");
    const b = (await (await (await h.signIn(FOUNDER)).request(PATH)).json()) as J;
    expect(b.status).toBe("confirmed");
    expect(b.permissions.publish).toBe(false);
    expect(b.canRecordFounderException).toBe(false);
    expect(b.missing.join(" ")).toMatch(/store\.release\.publish/);
  });

  it("reports unavailable, never yes, when HCG cannot answer", async () => {
    const c = await h.signIn(FOUNDER);
    ledger.accountAccess = async () => ({ status: "unavailable", reason: "TEST outage" });
    const b = (await (await c.request(PATH)).json()) as J;
    expect(b).toMatchObject({ status: "unavailable", founderPolicy: null, storeOwnership: null, canRecordFounderException: false });
    expect(b.missing.join(" ")).toMatch(/TEST outage/);
  });

  it("is Store administration only in the browser, and needs sign-in", async () => {
    expect((await (await h.signIn(CUSTOMER)).request(PATH)).status).toBe(403);
    expect((await h.anonymous().request(PATH)).status).toBe(401);
  });
});
