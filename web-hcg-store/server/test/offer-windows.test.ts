// @vitest-environment node
/**
 * Offer availability windows and announced offers (docs/PAYMENTS.md, docs/LIFEOS-COMMERCE.md).
 * The window is enforced by the server clock: an introductory offer ends at its availableUntil instant for everyone,
 * with no countdown that resets and no page or client flag that can extend it. An announced offer shows a
 * founder-supplied price and can never be bought.
 */
import { afterEach, describe, expect, it } from "vitest";
import { loadRegistry, offerWindow, publicOffers, type Offer } from "../src/registry";
import { buy, startHarness, type Harness } from "./harness";

const base = {
  productId: "fixture-quasar-shell",
  centralProductId: "fixture.quasar.shell",
  kind: "one-time",
  interval: null,
  currency: "EUR",
  testOnly: true,
} as const;

// Harness clock starts at 2026-11-15T12:00:00Z. 2026-12-01T00:00:00+01:00 is 2026-11-30T23:00:00Z.
const CUTOVER = "2026-12-01T00:00:00+01:00";
const CUTOVER_MS = Date.parse(CUTOVER);
const INTRO = { ...base, id: "fixture-quasar-intro-test", editionId: "unleashed", title: "Intro (TEST)", unitAmount: 499, grants: [{ edition: "unleashed" }], status: "approved-for-sale", availableUntil: CUTOVER };
const LATER = { ...base, id: "fixture-quasar-later-test", editionId: "unleashed", title: "Later (TEST)", unitAmount: 1499, grants: [{ edition: "unleashed" }], status: "approved-for-sale", availableFrom: CUTOVER };
const ANNOUNCED = { ...base, id: "fixture-quasar-announced-test", editionId: "standard", title: "Announced (TEST)", unitAmount: 799, grants: [{ edition: "standard" }], status: "announced" };

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

const toCutover = (h: Harness, deltaMs: number) => h.clock.advance((CUTOVER_MS + deltaMs - h.clock.now()) / 1000);

describe("offer windows", () => {
  it("sells an introductory offer until its end, then refuses it with 410 and charges nothing", async () => {
    h = await startHarness({ extraOffers: [INTRO, LATER] });
    toCutover(h, -3_600_000);
    const alice = await h.signIn({ sub: "user-alice", email: "alice@example.test" });

    // Before the cutover: the intro offer is listed and the later one is not.
    let listed = (await (await alice.get("/api/v1/offers")).json()) as { offers: { id: string }[] };
    expect(listed.offers.map((o) => o.id)).toContain(INTRO.id);
    expect(listed.offers.map((o) => o.id)).not.toContain(LATER.id);
    const notYet = await alice.post("/api/v1/checkout", { offerId: LATER.id });
    expect(notYet.status).toBe(410);
    expect(((await notYet.json()) as { error: { code: string } }).error.code).toBe("offer_not_available");

    // One second before the end it still sells.
    toCutover(h, -1000);
    const last = await alice.post("/api/v1/checkout", { offerId: INTRO.id });
    expect(last.status).toBe(201);

    // At the exact instant it ends.
    toCutover(h, 0);
    const ended = await alice.post("/api/v1/checkout", { offerId: INTRO.id });
    expect(ended.status).toBe(410);
    const body = (await ended.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("offer_not_available");
    expect(body.error.message).toMatch(/ended.*Nothing was charged/);
    listed = (await (await alice.get("/api/v1/offers")).json()) as { offers: { id: string }[] };
    expect(listed.offers.map((o) => o.id)).not.toContain(INTRO.id);
    expect(listed.offers.map((o) => o.id)).toContain(LATER.id);

    // The regular offer now sells.
    const r = await buy(alice, LATER.id, "pay");
    expect(r.start.status).toBe(201);
  });

  it("retrying after the end never revives the offer", async () => {
    h = await startHarness({ extraOffers: [INTRO] });
    toCutover(h, 60_000);
    const bob = await h.signIn({ sub: "user-bob", email: "bob@example.test" });
    for (let i = 0; i < 3; i++) expect((await bob.post("/api/v1/checkout", { offerId: INTRO.id })).status).toBe(410);
  });

  it("never sells an announced offer", async () => {
    h = await startHarness({ extraOffers: [ANNOUNCED] });
    const alice = await h.signIn({ sub: "user-alice", email: "alice@example.test" });
    const r = await alice.post("/api/v1/checkout", { offerId: ANNOUNCED.id });
    expect(r.status).toBe(404);
    const listed = (await (await alice.get("/api/v1/offers")).json()) as { offers: { id: string }[] };
    expect(listed.offers.map((o) => o.id)).not.toContain(ANNOUNCED.id);
    const access = (await (await alice.get("/api/v1/products/fixture-quasar-shell/access?edition=standard")).json()) as { editions: { offers: { id: string }[] }[] };
    expect(access.editions[0]!.offers.map((o) => o.id)).not.toContain(ANNOUNCED.id);
  });
});

describe("public offers endpoint", () => {
  it("shows announced and current offers with the server time, never as purchasable when announced", async () => {
    h = await startHarness({ extraOffers: [INTRO, LATER, ANNOUNCED] });
    const anon = h.anonymous();
    const r = await anon.get("/api/public/v1/offers/fixture-quasar-shell");
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const body = (await r.json()) as { format: string; serverTime: string; checkoutAvailable: boolean; product: { slug: string }; offers: { id: string; window: string; purchasable: boolean; status: string; unitAmount: number }[] };
    expect(body.format).toBe("hcg.store.offers/1");
    expect(Date.parse(body.serverTime)).toBe(h.clock.now());
    const byId = Object.fromEntries(body.offers.map((o) => [o.id, o]));
    expect(byId[INTRO.id]).toMatchObject({ window: "open", purchasable: body.checkoutAvailable, unitAmount: 499 });
    expect(byId[LATER.id]).toMatchObject({ window: "upcoming", purchasable: false });
    expect(byId[ANNOUNCED.id]).toMatchObject({ status: "announced", window: "open", purchasable: false });
    // Nothing private leaks: no grants, central ids or test flags.
    expect(JSON.stringify(body)).not.toMatch(/grants|centralProductId|testOnly/);

    toCutover(h, 0);
    const after = (await (await anon.get("/api/public/v1/offers/fixture-quasar-shell")).json()) as { offers: { id: string; window: string }[] };
    expect(after.offers.map((o) => o.id)).not.toContain(INTRO.id);
    expect(after.offers.find((o) => o.id === LATER.id)?.window).toBe("open");
  });

  it("returns 404 for an unknown product", async () => {
    h = await startHarness();
    expect((await h.anonymous().get("/api/public/v1/offers/no-such-product")).status).toBe(404);
  });
});

describe("registry validation of windows", () => {
  it("rejects an offer whose window ends before it starts", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { testArtifacts } = await import("./harness");
    const dir = mkdtempSync(join(tmpdir(), "hcg-offer-window-"));
    writeFileSync(join(dir, "offers.json"), JSON.stringify({ offers: [{ ...INTRO, availableFrom: CUTOVER, availableUntil: "2026-11-01T00:00:00+01:00" }] }));
    writeFileSync(join(dir, "artifacts.json"), JSON.stringify(testArtifacts()));
    const hh = (h = await startHarness());
    expect(() => loadRegistry({ catalogueDir: hh.cfg.catalogueDir, offersFile: join(dir, "offers.json"), artifactsFile: join(dir, "artifacts.json"), testMode: true })).toThrow(/availableFrom|window/i);
  });

  it("treats availableUntil as exclusive and availableFrom as inclusive", () => {
    const o = { status: "approved-for-sale", availableFrom: CUTOVER, availableUntil: "2026-12-02T00:00:00+01:00" } as unknown as Offer;
    expect(offerWindow(o, CUTOVER_MS - 1)).toBe("upcoming");
    expect(offerWindow(o, CUTOVER_MS)).toBe("open");
    expect(offerWindow(o, Date.parse("2026-12-02T00:00:00+01:00") - 1)).toBe("open");
    expect(offerWindow(o, Date.parse("2026-12-02T00:00:00+01:00"))).toBe("ended");
    expect(typeof publicOffers).toBe("function");
  });
});

describe("LifeOS showcase: short link and server-rendered head", () => {
  it("redirects /lifeos permanently to the product page, keeping campaign parameters", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const site = mkdtempSync(join(tmpdir(), "hcg-showcase-site-"));
    writeFileSync(join(site, "index.html"), '<!doctype html><html><head>\n<meta name="description" content="HCG Store: default." />\n<title>HCG Store</title>\n</head><body><div id="root"></div></body></html>');
    const hh = (h = await startHarness({ env: { HCG_STORE_STATIC_DIR: site }, shippedCatalogue: true }));
    const anon = hh.anonymous();
    const r = await anon.get("/lifeos?utm_source=instagram");
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe("/apps/hcg-lifeos?utm_source=instagram");
    // Not a short link: the SPA's own not-found page.
    expect((await anon.get("/not-a-short-link")).status).toBe(200);

    const html = await (await anon.get("/apps/hcg-lifeos")).text();
    expect(html).toContain('<meta property="og:title" content="HCG LifeOS: Your life. Your world. Your progression." />');
    expect(html).toMatch(/<meta property="og:image" content="[^"]+\/media\/products\/hcg-lifeos\/banner-2000\.webp" \/>/);
    expect(html).toMatch(/<link rel="canonical" href="[^"]+\/apps\/hcg-lifeos" \/>/);
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!) as Record<string, unknown>;
    expect(ld).toMatchObject({ "@type": "SoftwareApplication", name: "HCG LifeOS", operatingSystem: "macOS" });
    // Announced, not released: no version and no offer in the structured data.
    expect(ld).not.toHaveProperty("offers");
    expect(ld).not.toHaveProperty("softwareVersion");
  });
});
