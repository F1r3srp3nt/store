// @vitest-environment node
/**
 * Why My Library says "HCG could not confirm everything you own right now" (investigation, 30 Nov 2026).
 * The Library asks HCG about every catalogue product with a central ID, per edition. HCG's deployed /check
 * ({org_id, product_id, feature_key} only) never evaluates or echoes an edition, so HCG Store cannot tell which
 * edition an "allowed" covers and must treat every edition check as unknown (decision D2: never stretch a
 * product-wide answer to an edition). That is independent of Store administration (store.admin), which is a
 * product-wide feature check and is not involved here.
 */
import { afterEach, describe, expect, it } from "vitest";
import { FOUNDER_POLICY } from "../src/entitlements";
import { startHarness, type Harness } from "./harness";

const BASE = "https://hcg.test/api/public/ecosystem/v1";
const ORG = "44444444-4444-4444-8444-444444444444";
const FOUNDER = { sub: "11111111-1111-4111-8111-111111111111", email: "founder@example.test", name: "Founder" };
const CUSTOMER = { sub: "55555555-5555-4555-8555-555555555555", email: "customer@example.test", name: "Customer" };

/** HCG's /me and /check exactly as deployed; `editionAware` adds the D2 echo the Store requires. */
function mockHcg(editionAware: boolean) {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace("/api/public/ecosystem/v1", "");
    const sub = (JSON.parse(Buffer.from((new Headers(init?.headers).get("authorization") ?? "").replace("Bearer ", "").split(".")[1] ?? "", "base64url").toString("utf8")) as { sub: string }).sub;
    const founder = sub === FOUNDER.sub;
    if (path === "/me") return json(200, { api_version: "v1", user: { id: sub }, organisations: [{ org_id: ORG }], product_policy: { active: founder, policy_key: founder ? FOUNDER_POLICY : null } });
    if (path === "/library") return json(200, { api_version: "v1", items: [], founder_ownership: [] });
    if (path === "/check") {
      const b = JSON.parse(String(init?.body)) as Record<string, string>;
      const answer = { api_version: "v1", org_id: b.org_id, product_id: b.product_id, feature_key: b.feature_key, allowed: founder, entitlement_source: founder ? FOUNDER_POLICY : null };
      return json(200, editionAware && b.edition ? { ...answer, edition: b.edition, edition_scope: "edition" } : answer);
    }
    return json(404, {});
  }) as typeof fetch;
}

let h: Harness | null = null;
afterEach(async () => { await h?.stop(); h = null; });

describe("My Library and HCG's /check (edition ownership)", () => {
  it("with the deployed /check (no edition evaluation), every account sees the warning, the Founder included; retrying cannot help", async () => {
    for (const user of [FOUNDER, CUSTOMER]) {
      h = await startHarness({ authority: "hcg-ecosystem", ecosystemFetch: mockHcg(false), env: { HCG_ECOSYSTEM_API_URL: BASE } });
      const c = await h.signIn(user);
      for (let i = 0; i < 2; i++) {
        const lib = (await (await c.get("/api/v1/library")).json()) as { ownershipUnavailable: boolean };
        expect([user.name, lib.ownershipUnavailable]).toEqual([user.name, true]);
      }
      await h.stop(); h = null;
    }
  });

  it("once /check confirms the edition it evaluated (D2), the warning goes away and the Founder's editions are listed", async () => {
    h = await startHarness({ authority: "hcg-ecosystem", ecosystemFetch: mockHcg(true), env: { HCG_ECOSYSTEM_API_URL: BASE } });
    const lib = (await (await (await h.signIn(FOUNDER)).get("/api/v1/library")).json()) as { ownershipUnavailable: boolean; owned: unknown[] };
    expect(lib.ownershipUnavailable).toBe(false);
    expect(lib.owned.length).toBeGreaterThan(0);
  });
});
