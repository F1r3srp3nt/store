// @vitest-environment node
/**
 * HCG Store administration against HCG's central /check (the real HcgEcosystemAuthority, a mock of HCG's published
 * API with its exact response shapes). Administration (`store.admin` on `hcg.store`) needs HCG's personal operational
 * grant: the Founder all-products policy, licences and publishing grants never make anyone an administrator, even if
 * HCG answers "allowed" for one of them.
 */
import { afterEach, describe, expect, it } from "vitest";
import { FOUNDER_POLICY } from "../src/entitlements";
import { startHarness, type Client, type Harness } from "./harness";

const BASE = "https://hcg.test/api/public/ecosystem/v1";
const ORG = "44444444-4444-4444-8444-444444444444";
const FOUNDER = { sub: "11111111-1111-4111-8111-111111111111", email: "founder@example.test", name: "Founder" };
const ADMIN = { sub: "22222222-2222-4222-8222-222222222222", email: "admin@example.test", name: "Administrator" };
const PUBLISHER = { sub: "33333333-3333-4333-8333-333333333333", email: "publisher@example.test", name: "Publisher" };
const CUSTOMER = { sub: "55555555-5555-4555-8555-555555555555", email: "customer@example.test", name: "Customer" };

/**
 * HCG's /check for hcg.store features. `founderShortCircuit` reproduces the deployed evaluator before the central fix
 * (the Founder policy answers "allowed" for every enabled feature, store.admin included); without it, store.admin is
 * personal-only as the central migration makes it.
 */
function mockHcg(opts: { founderShortCircuit: boolean; grants: Record<string, string[]>; founders: string[]; personalFeatures?: string[] }) {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/public/ecosystem/v1", "");
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    let sub = "";
    try {
      sub = (JSON.parse(Buffer.from(auth.replace("Bearer ", "").split(".")[1] ?? "", "base64url").toString("utf8")) as { sub: string }).sub;
    } catch {
      return json(401, { api_version: "v1", error: { code: "unauthorized", message: "x" } });
    }
    const founder = opts.founders.includes(sub);
    if (path === "/me") {
      return json(200, { api_version: "v1", user: { id: sub, email: "x@example.test" }, organisations: [{ org_id: ORG, slug: "hcg", name: "HCG", kind: "internal", org_role: "admin" }],
        product_policy: { active: founder, policy_key: founder ? FOUNDER_POLICY : null, administrative_roles_granted: false } });
    }
    if (path === "/check") {
      const b = JSON.parse(String(init?.body)) as { org_id: string; product_id: string; feature_key: string };
      const echo = { api_version: "v1", org_id: b.org_id, product_id: b.product_id, feature_key: b.feature_key, verified_at: "2026-11-30T00:00:00Z" };
      const personal = (opts.grants[sub] ?? []).includes(b.feature_key);
      // Central's operational features are decided by the personal grant before (never through) the Founder policy.
      const personalOnly = b.product_id === "hcg.store" && (opts.personalFeatures ?? ["store.admin"]).includes(b.feature_key);
      if (founder && (opts.founderShortCircuit || !personalOnly)) return json(200, { ...echo, allowed: true, layer: null, reason: null, entitlement_source: FOUNDER_POLICY });
      if (personal) return json(200, { ...echo, allowed: true, layer: null, reason: null, entitlement_source: "personal_operational_grant" });
      return json(200, { ...echo, allowed: false, layer: "identity", reason: "user_not_permitted", entitlement_source: null });
    }
    return json(404, { api_version: "v1", error: { code: "not_found", message: "x" } });
  }) as typeof fetch;
  return fetchImpl;
}

let h: Harness | null = null;
afterEach(async () => {
  await h?.stop();
  h = null;
});
async function start(founderShortCircuit: boolean) {
  h = await startHarness({
    authority: "hcg-ecosystem",
    ecosystemFetch: mockHcg({
      founderShortCircuit,
      founders: [FOUNDER.sub],
      grants: { [ADMIN.sub]: ["store.admin", "store.publish"], [PUBLISHER.sub]: ["store.publish", "store.release.approve", "store.release.publish"] },
    }),
    env: {
      HCG_ECOSYSTEM_API_URL: BASE,
      HCG_STORE_PUBLISHING: "enabled",
      HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish",
      HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
      HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
    },
  });
  return h;
}
async function get(c: Client, path: string) {
  const r = await c.get(path);
  return { status: r.status, body: (await r.json()) as Record<string, any> };
}

describe("HCG Store administration with HCG's central /check", () => {
  it("a centrally authorised administrator (personal store.admin grant) gets the workspace; publishers, the Founder policy alone and customers do not", async () => {
    const s = await start(false);
    const admin = await s.signIn(ADMIN);
    const me = await get(admin, "/api/v1/publishing/me");
    expect(me.body).toMatchObject({ administrator: true, permissions: { admin: true, submit: true } });
    expect((await get(admin, "/api/v1/admin/overview")).status).toBe(200);

    for (const user of [FOUNDER, PUBLISHER, CUSTOMER]) {
      const c = await s.signIn(user);
      const m = await get(c, "/api/v1/publishing/me");
      expect([user.name, m.body.administrator, m.body.permissions.admin]).toEqual([user.name, false, false]);
      const o = await get(c, "/api/v1/admin/overview");
      expect([user.name, o.status, o.body.error.code]).toEqual([user.name, 403, "not_administrator"]);
    }
    // The Founder policy still answers ordinary features (publishing), unchanged.
    expect((await get(await s.signIn(FOUNDER), "/api/v1/publishing/me")).body.permissions.submit).toBe(true);
  });

  it("even if HCG answered 'allowed' for store.admin through the Founder policy, HCG Store does not make the Founder an administrator", async () => {
    const s = await start(true);
    const founder = await s.signIn(FOUNDER);
    const m = await get(founder, "/api/v1/publishing/me");
    expect([m.body.administrator, m.body.permissions.admin]).toEqual([false, false]);
    expect((await get(founder, "/api/v1/admin/status")).status).toBe(403);
    // A personal grant still works in the same deployment.
    expect((await get(await s.signIn(ADMIN), "/api/v1/admin/status")).status).toBe(200);
  });
});

describe("Pricing and Offers (store.offers) with HCG's central /check", () => {
  const OWNER = { sub: "66666666-6666-4666-8666-666666666666", email: "owner@example.test", name: "Owner" };
  const ALL_STORE = ["store.admin", "store.publish", "store.release.approve", "store.release.publish", "store.offers"];
  /** `personalFeatures`: the hcg.store features central registers as operational (personal grant first). */
  async function startWith(personalFeatures: string[], grants: Record<string, string[]>) {
    h = await startHarness({
      authority: "hcg-ecosystem",
      ecosystemFetch: mockHcg({ founderShortCircuit: false, founders: [FOUNDER.sub, OWNER.sub], grants, personalFeatures }),
      env: {
        HCG_ECOSYSTEM_API_URL: BASE,
        HCG_STORE_PUBLISHING: "enabled",
        HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish",
        HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
        HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
        HCG_STORE_OFFERS_CENTRAL_ID: "store.offers",
      },
    });
    return h;
  }
  /** A commerce change in the browser (the Control Center): CSRF token from the overview, then PUT the provider profile. */
  async function changeProvider(c: Client) {
    const o = await get(c, "/api/v1/commerce/overview");
    if (o.status !== 200) return { status: o.status, code: o.body.error?.code as string | undefined };
    const r = await c.request("/api/v1/commerce/provider", { method: "PUT", headers: { "x-hcg-csrf": String(o.body.csrfToken) }, json: { revision: o.body.profile.revision, profile: { ...o.body.profile.value, bannerMessage: "TEST change by an offers manager." } } });
    const body = (await r.json().catch(() => ({}))) as Record<string, any>;
    return { status: r.status, code: body.error?.code as string | undefined, rights: o.body.rights };
  }

  it("the Owner with every personal Store grant has administration, submit, approve, publish and offers; commerce changes are allowed and change no payment state", async () => {
    // Central with store.offers registered as an operational permission (main-site migration) and granted personally.
    const s = await startWith(ALL_STORE, { [OWNER.sub]: ALL_STORE });
    const owner = await s.signIn(OWNER);
    const me = await get(owner, "/api/v1/publishing/me");
    expect(me.body).toMatchObject({ administrator: true, permissions: { admin: true, submit: true, approve: true, publish: true, offers: true } });
    const paymentsBefore = (await get(owner, "/api/v1/health")).body.payments;
    const ch = await changeProvider(owner);
    expect(ch.rights).toMatchObject({ read: true, manage: true, offersPermission: true });
    expect([ch.status, ch.code]).toEqual([200, undefined]);
    // Access to commerce settings changes no payment state and no price.
    expect((await get(owner, "/api/v1/health")).body.payments).toBe(paymentsBefore);
  });

  it("the Founder policy alone never grants offers or commerce changes, even if HCG answers 'allowed' through it; an ordinary account is denied", async () => {
    // store.offers answered through the Founder policy (as if it were not an operational permission centrally): the
    // Store counts only HCG's personal grant for it, so the Founder all-products policy never makes anyone a commerce manager.
    const RELEASE = ["store.admin", "store.publish", "store.release.approve", "store.release.publish"];
    const s = await startWith(RELEASE, { [FOUNDER.sub]: RELEASE });
    const founder = await s.signIn(FOUNDER);
    const me = await get(founder, "/api/v1/publishing/me");
    expect(me.body.permissions.offers).toBe(false);
    const ch = await changeProvider(founder);
    expect(ch.rights).toMatchObject({ read: true, manage: false, offersPermission: false });
    expect([ch.status, ch.code]).toEqual([403, "not_commerce_manager"]);
    // Free testing periods (offers) are refused too.
    const fw = await founder.request("/api/v1/publishing/offers/windows", { method: "POST", json: { productId: "hcg-mail", starts: "now", days: 7 } });
    expect(fw.status).toBe(403);
    // An ordinary customer: no administration, no offers, no commerce.
    const customer = await s.signIn(CUSTOMER);
    expect((await get(customer, "/api/v1/publishing/me")).body.permissions).toMatchObject({ admin: false, offers: false, submit: false });
    expect((await get(customer, "/api/v1/commerce/overview")).status).toBe(403);
  });
});
