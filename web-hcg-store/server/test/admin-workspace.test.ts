// @vitest-environment node
/**
 * HCG Store administration (the browser Control Center) is for administrators only: HCG's central administration
 * grant (`store.admin` on `hcg.store`). Product ownership, purchases, the Founder's all-products policy and publishing
 * permissions alone never open it. Inside it, each action still needs its own permission, and desktop publishers
 * (HCG Executable Maker, HCG Store Manager) keep submitting with their publishing permission alone.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseStoreConfig } from "../src/config";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { startHarness, type Client, type Harness } from "./harness";

const MAKER = "99999999-8888-4777-8666-555555555555";
const PRODUCT = "fixture-quasar-shell";
/** Holds every publishing permission and the Founder's all-products ownership, but not administration. */
const PUBLISHER = { sub: "user-publisher", email: "publisher@example.test", name: "Publisher" };
/** HCG Store administration only: may look, but each action needs its own permission. */
const ADMIN_ONLY = { sub: "user-admin-only", email: "admin-only@example.test", name: "Admin only" };
/** Administration and the publishing permission. */
const ADMIN_PUBLISHER = { sub: "user-admin-publisher", email: "admin-publisher@example.test", name: "Admin publisher" };
const CUSTOMER = { sub: "user-customer", email: "customer@example.test", name: "Customer" };

let h: Harness;
let ledger: TestLedgerAuthority;
type J = Record<string, any>;

async function start(env: Record<string, string> = {}) {
  h = await startHarness({
    env: {
      HCG_STORE_PUBLISHING: "enabled",
      HCG_STORE_PUBLISHING_CLIENT_IDS: MAKER,
      HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish",
      HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
      HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
      HCG_STORE_OFFERS_CENTRAL_ID: "store.offers",
      ...env,
    },
  });
  h.idp.otherClients.add(MAKER);
  ledger = h.authority as TestLedgerAuthority;
  for (const f of ["store.publish", "store.release.approve", "store.release.publish", "store.offers"]) ledger.grant(PUBLISHER.sub, "hcg.store", featureEdition(f), "hcg-erp", null);
  ledger.setFounderPolicy(PUBLISHER.sub, true);
  ledger.grant(PUBLISHER.sub, "fixture.quasar.shell", "*", "founder-owner", null);
  ledger.grant(ADMIN_ONLY.sub, "hcg.store", featureEdition("store.admin"), "hcg-erp", null);
  ledger.grant(ADMIN_PUBLISHER.sub, "hcg.store", featureEdition("store.admin"), "hcg-erp", null);
  ledger.grant(ADMIN_PUBLISHER.sub, "hcg.store", featureEdition("store.publish"), "hcg-erp", null);
  ledger.grant(CUSTOMER.sub, "fixture.quasar.shell", "standard", "test", null);
}
beforeEach(() => start());
afterEach(async () => h.stop());

async function call(c: Client, method: string, path: string, body?: unknown) {
  const r = await c.request(path, { method, ...(body !== undefined ? { json: body } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as J };
}
const NEW = (version: string) => ({
  productId: PRODUCT, editionId: "standard", version, build: "1", channel: "stable", distribution: "paid", eligibility: "public",
  releaseNotes: [`Fixture ${version}.`], knownLimitations: [],
});
const WORKSPACE = ["/api/v1/admin/overview", "/api/v1/admin/audit", "/api/v1/admin/media", "/api/v1/admin/status"];

describe("HCG Store administration: administrators only", () => {
  it("publishing permissions, product ownership and the Founder's all-products policy do not open administration; desktop submission keeps working", async () => {
    const web = await h.signIn(PUBLISHER);
    const me = await call(web, "GET", "/api/v1/publishing/me");
    expect(me.body).toMatchObject({ administrator: false, adminPermission: "store.admin", permissions: { submit: true, approve: true, publish: true, offers: true, admin: false } });
    // The workspace and every Control Center API refuse the browser session.
    for (const path of [...WORKSPACE, "/api/v1/publishing/manager", "/api/v1/publishing/products", `/api/v1/publishing/products/${PRODUCT}/page`, "/api/v1/commerce/overview", "/api/v1/commerce/audit"]) {
      const r = await call(web, "GET", path);
      expect([path, r.status, r.body.error?.code ?? r.body.error]).toEqual([path, 403, "not_administrator"]);
    }
    expect((await call(web, "POST", "/api/v1/publishing/releases", NEW("2.0.0"))).body.error.code).toBe("not_administrator");
    // External publishers' submission is separate: HCG Executable Maker submits with the publishing permission alone.
    const token = await h.idp.accessToken(PUBLISHER, MAKER);
    const r = await fetch(`${h.origin}/api/v1/publishing/releases`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(NEW("2.0.1")) });
    expect(r.status).toBe(201);
  });

  it("customers and signed-out visitors are refused; the workspace API is read-only", async () => {
    for (const path of WORKSPACE) expect((await h.anonymous().get(path)).status).toBe(401);
    const customer = await h.signIn(CUSTOMER);
    for (const path of WORKSPACE) expect((await call(customer, "GET", path)).status).toBe(403);
    const admin = await h.signIn(ADMIN_ONLY);
    expect((await call(admin, "POST", "/api/v1/admin/overview", {})).status).toBe(405);
  });

  it("administration alone shows the workspace but grants no action: each action needs its own HCG permission", async () => {
    const admin = await h.signIn(ADMIN_ONLY);
    const me = await call(admin, "GET", "/api/v1/publishing/me");
    expect(me.body).toMatchObject({ administrator: true, permissions: { submit: false, approve: false, publish: false, offers: false, admin: true } });
    for (const path of WORKSPACE) expect((await call(admin, "GET", path)).status).toBe(200);
    expect((await call(admin, "GET", "/api/v1/publishing/manager")).status).toBe(200);
    expect((await call(admin, "POST", "/api/v1/publishing/releases", NEW("3.0.0"))).body.error.code).toBe("not_publisher");
    const commerce = await call(admin, "PUT", "/api/v1/commerce/provider", { revision: 0, profile: {} });
    expect(commerce.status).toBe(403);
  });

  it("an administrator with the publishing permission works in the browser; the overview, history, media and status are real records", async () => {
    const admin = await h.signIn(ADMIN_PUBLISHER);
    const rel = await call(admin, "POST", "/api/v1/publishing/releases", NEW("4.0.0"));
    expect(rel.status, JSON.stringify(rel.body)).toBe(201);
    const ov = (await call(admin, "GET", "/api/v1/admin/overview")).body;
    expect(ov.counts).toMatchObject({ awaitingApproval: 0, awaitingPublication: 0, drafts: 1, pageDrafts: 0 });
    expect(ov.drafts[0]).toMatchObject({ id: rel.body.id, productId: PRODUCT, version: "4.0.0", createdBy: "you" });
    expect(ov.recent).toEqual([]);
    const audit = (await call(admin, "GET", "/api/v1/admin/audit")).body;
    expect(audit.auditIntact).toBe(true);
    expect(audit.entries[0]).toMatchObject({ action: "release.draft-created", actor: "you", productId: PRODUCT, version: "4.0.0 build 1" });
    // Accounts other than the viewer are shown masked, never by full ID or email.
    const other = await h.signIn(ADMIN_ONLY);
    const seen = (await call(other, "GET", "/api/v1/admin/audit")).body.entries[0];
    expect(seen.actor).toBe(`account …${ADMIN_PUBLISHER.sub.slice(-6)}`);
    expect(JSON.stringify((await call(other, "GET", "/api/v1/admin/overview")).body)).not.toContain(ADMIN_PUBLISHER.email);
    expect((await call(admin, "GET", "/api/v1/admin/media")).body).toEqual({ assets: [], totals: { count: 0, bytes: 0 } });
    const status = (await call(admin, "GET", "/api/v1/admin/status")).body;
    const byId = Object.fromEntries((status.checks as J[]).map((c) => [c.id, c]));
    expect(byId.admin).toMatchObject({ state: "ok" });
    expect(byId.schema.state).toBe("ok");
    expect(byId.integrity).toMatchObject({ state: "ok", detail: "ok" });
    expect(byId.audit.state).toBe("ok");
    expect(byId.build.state).toBe("not-measured"); // no build manifest next to a test server: reported, not invented
    expect(byId.payments.detail).toMatch(/test mode only|disabled/);
  });

  it("customers' downloads are unaffected: a browser session without administration is decided as a customer's", async () => {
    const publisherWeb = await h.signIn(PUBLISHER);
    const draft = await fetch(`${h.origin}/api/v1/publishing/releases`, {
      method: "POST", headers: { authorization: `Bearer ${await h.idp.accessToken(PUBLISHER, MAKER)}`, "content-type": "application/json" }, body: JSON.stringify(NEW("5.0.0")),
    }).then((r) => r.json() as Promise<J>);
    // No file is verified yet, so there is nothing to download; the route answers as for a customer (not "not_administrator").
    const r = await call(publisherWeb, "POST", `/api/v1/publishing/artifacts/art-0000000000000000/download-url`, {});
    expect(r.status).toBe(404);
    expect(draft.id).toMatch(/^rel-/);
  });

  it("without a configured administration permission nobody administers HCG Store in the browser", async () => {
    await h.stop();
    await start({ HCG_STORE_ADMIN_CENTRAL_ID: "" });
    const admin = await h.signIn(ADMIN_PUBLISHER);
    expect((await call(admin, "GET", "/api/v1/publishing/me")).body).toMatchObject({ administrator: false, adminPermission: null });
    const r = await call(admin, "GET", "/api/v1/admin/overview");
    expect([r.status, r.body.error.code]).toEqual([403, "not_administrator"]);
  });

  it("the administration permission must be its own central feature", () => {
    const base = { HCG_STORE_MODE: "test", HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish" };
    expect(() => parseStoreConfig({ ...base, HCG_STORE_ADMIN_CENTRAL_ID: "store.publish" })).toThrow(/HCG_STORE_ADMIN_CENTRAL_ID must be its own central permission/);
    expect(() => parseStoreConfig({ ...base, HCG_STORE_ADMIN_CENTRAL_ID: "not a feature!" })).toThrow(/HCG_STORE_ADMIN_CENTRAL_ID/);
  });
});
