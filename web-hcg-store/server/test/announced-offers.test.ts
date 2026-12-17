// @vitest-environment node
/**
 * An "announced" offer is a founder-announced price for a product page. It must never be sellable: not listed as an
 * offer, not accepted by checkout, not offered on a product's access view (STORE-LIFEOS-SHOWCASE-001).
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./harness";

const ANNOUNCED = {
  id: "fixture-quasar-announced",
  productId: "fixture-quasar-shell",
  centralProductId: "fixture.quasar.shell",
  editionId: "unleashed",
  title: "Fixture Quasar Shell (announced)",
  kind: "one-time",
  interval: null,
  currency: "NOK",
  unitAmount: 69900,
  grants: [{ edition: "unleashed" }],
  status: "announced",
  windowAuthority: "hcg-payments",
  testOnly: false,
};

const BOB = { sub: "user-bob", email: "bob@example.test", name: "Bob" };
let h: Harness;
beforeEach(async () => {
  h = await startHarness({ extraOffers: [ANNOUNCED] });
});
afterEach(async () => h.stop());

describe("announced offers", () => {
  it("loads but is never listed as an offer", async () => {
    const all = JSON.parse(readFileSync(h.cfg.offersFile, "utf8")) as { offers: { id: string; status: string }[] };
    expect(all.offers.find((o) => o.id === ANNOUNCED.id)?.status).toBe("announced");
    const bob = await h.signIn(BOB);
    const r = await bob.get("/api/v1/offers");
    expect(r.status).toBe(200);
    const ids = ((await r.json()) as { offers: { id: string }[] }).offers.map((o) => o.id);
    expect(ids).not.toContain(ANNOUNCED.id);
  });

  it("is rejected by checkout", async () => {
    const bob = await h.signIn(BOB);
    const r = await bob.post("/api/v1/checkout", { offerId: ANNOUNCED.id });
    expect(r.status).toBe(404);
  });

  it("is not offered on the product's access view", async () => {
    const bob = await h.signIn(BOB);
    const r = await bob.get("/api/v1/products/fixture-quasar-shell/access?edition=unleashed");
    const body = (await r.json()) as { editions: { offers: { id: string }[] }[] };
    expect(body.editions.flatMap((e) => e.offers.map((o) => o.id))).not.toContain(ANNOUNCED.id);
  });
});
