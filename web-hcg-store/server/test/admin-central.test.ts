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
function mockHcg(opts: { founderShortCircuit: boolean; grants: Record<string, string[]>; founders: string[] }) {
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
      const personalOnly = b.product_id === "hcg.store" && b.feature_key === "store.admin";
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
