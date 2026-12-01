// @vitest-environment node
/**
 * Public privacy-policy metadata (GET /api/public/v1/privacy[/:product] and release-resolution's
 * product.privacyPolicy): the stable Store URL of every listed product's notice, its status, and whether it can be
 * linked to as a finished policy. No sign-in, no account data. Fixture catalogue: a published TEST Store notice, a
 * published HCG product notice, a third-party product pointing to its publisher's policy, and notices in preparation.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./harness";

let h: Harness;
beforeEach(async () => { h = await startHarness(); });
afterEach(async () => h.stop());

const get = async (path: string) => {
  const r = await h.anonymous().get(path);
  return { status: r.status, headers: r.headers, body: (await r.json()) as Record<string, any> };
};

describe("public privacy-policy metadata", () => {
  it("lists HCG Store's notice and every listed product's stable URL and status, publicly with CORS", async () => {
    const r = await get("/api/public/v1/privacy");
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(r.body.format).toBe("hcg.store.privacy/1");
    expect(r.body.store).toEqual({ url: `${h.origin}/privacy`, status: "published", available: true, publisherPolicyUrl: null, version: "1.1", lastUpdated: "2026-11-20" });
    expect(r.body.products["fixture-orbit-notes"]).toMatchObject({ url: `${h.origin}/privacy/fixture-orbit-notes`, status: "published", available: true });
    // A third-party product: HCG Store's page explains the Store's part and links the publisher's own policy.
    expect(r.body.products["fixture-quasar-shell"]).toMatchObject({ url: `${h.origin}/privacy/fixture-quasar-shell`, status: "publisher-policy", available: true, publisherPolicyUrl: "https://quasar.example/privacy" });
    // Not finished: the URL is stable, but apps and listings must not present it as a finished policy yet.
    expect(r.body.products["fixture-signal-desk"]).toMatchObject({ url: `${h.origin}/privacy/fixture-signal-desk`, status: "in-preparation", available: false, version: null });
  });

  it("answers one product by ID or slug, and refuses unknown products", async () => {
    const one = await get("/api/public/v1/privacy/fixture-orbit-notes");
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ product: { id: "fixture-orbit-notes", slug: "fixture-orbit-notes" }, privacyPolicy: { status: "published", url: `${h.origin}/privacy/fixture-orbit-notes` } });
    expect((await get("/api/public/v1/privacy/nope")).status).toBe(404);
  });

  it("release-resolution carries the product's privacy-policy metadata for apps and distribution listings", async () => {
    const r = await get("/api/public/v1/release-resolution/fixture-orbit-notes");
    expect(r.status).toBe(200);
    expect(r.body.product.privacyPolicy).toMatchObject({ url: `${h.origin}/privacy/fixture-orbit-notes`, status: "published", available: true, version: "1.1" });
  });
});
