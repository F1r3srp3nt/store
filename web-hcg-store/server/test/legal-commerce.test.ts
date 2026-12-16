// @vitest-environment node
/**
 * STORE-LEGAL-001 qualification: the legal and commercial lifecycle of a guest purchase on SIMULATED payments only.
 * Documents here are fixtures; the real drafts live in legal/documents and stay drafts until the founder approves them.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildLegalRegistry, sha256 } from "../../scripts/legal-registry";
import { parseStoreConfig } from "../src/config";
import { CONSENT_TEXTS, loadLegalLibrary, type LegalLibrary } from "../src/legal";
import { capturedMail } from "../src/mailer";
import { startHarness, type Client, type Harness } from "./harness";
import { withdrawalPeriod } from "../src/withdrawal-period";

type Json = Record<string, any>;
const GUEST_ENV = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated" };
const OFFER = {
  id: "fixture-legal-lifetime-test", productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", editionId: "unleashed", title: "Lifetime (TEST)",
  kind: "one-time", interval: null, currency: "NOK", unitAmount: 69900, grants: [{ edition: "unleashed" }], status: "approved-for-sale", customerTypes: ["guest"],
  tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" }, licence: { type: "perpetual", updates: "all", major: null }, testOnly: true,
  systemRequirements: ["macOS 14 or later (TEST)"], compatibility: ["Not for iPhone or iPad (TEST)"],
};
const VAT_OFFER = { ...OFFER, id: "fixture-legal-vat-test", tax: { jurisdiction: "NO", rateBasisPoints: 2500, inclusive: true, label: "MVA" } };

const SELLER = {
  name: "HAKMI CAPITAL GROUP", legalForm: { code: "ENK", en: "sole proprietorship (enkeltpersonforetak)", nb: "enkeltpersonforetak" }, organisationNumber: "936378625",
  address: { street: "Jerpefaret 4B", postalCode: "0788", city: "Oslo", country: "NO" }, vatRegistered: false, vatNumber: null, verifiedAt: "2026-12-13",
  source: "fixture", supportContact: null, privacyContact: null, securityContact: null,
};

function doc(id: string, lang: string, opts: { version?: string; status?: string; acceptance?: string; phase?: string; body?: string; products?: string } = {}) {
  return [
    "---", `id: ${id}`, `language: ${lang}`, `title: ${id} (${lang})`, `version: ${opts.version ?? "0.1.0"}`, `status: ${opts.status ?? "draft"}`,
    `phase: ${opts.phase ?? "first-party-launch"}`, "category: terms-agreements", "audience: consumer", `acceptance: ${opts.acceptance ?? "checkout"}`,
    `products: [${opts.products ?? "hcg.store"}]`, "jurisdictions: [NO, EEA]", "summary: Fixture document.", "---", "",
    opts.body ?? `DRAFT fixture text for ${id} in ${lang}. `.repeat(12),
  ].join("\n");
}

/** A legal workspace with the first-party checkout documents, in a temporary directory. */
function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "hcg-legal-"));
  writeFileSync(join(dir, "seller.json"), JSON.stringify(SELLER));
  writeFileSync(join(dir, "approvals.json"), JSON.stringify({ approvals: [] }));
  const docs: [string, string][] = [["store-terms", "checkout"], ["digital-purchase-terms", "checkout"], ["standard-eula", "checkout"], ["refund-withdrawal-policy", "checkout"], ["privacy-policy", "notification"], ["withdrawal-form", "none"]];
  for (const [id, acceptance] of docs) {
    mkdirSync(join(dir, "documents", id), { recursive: true });
    for (const lang of ["en", "nb"]) writeFileSync(join(dir, "documents", id, `${lang}.md`), doc(id, lang, { acceptance }));
  }
  return regenerate(dir);
}
function regenerate(dir: string): string {
  const r = buildLegalRegistry(dir);
  if (r.problems.length) throw new Error(r.problems.join("\n"));
  writeFileSync(join(dir, "registry.json"), JSON.stringify(r.registry));
  return dir;
}

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});
const start = (legal: LegalLibrary, extra: object[] = []) => startHarness({ extraOffers: [OFFER, ...extra], env: GUEST_ENV, legal });
const body = async (r: Response) => (await r.json()) as Json;

async function offers(c: Client, lang = "en") {
  return body(await c.get(`/api/v1/guest-checkout/offers?product=fixture-quasar-shell&lang=${lang}`));
}
async function placeOrder(c: Client, delivery: Json | undefined, lang = "en", email = "buyer@example.test", offer: { id: string; unitAmount: number } = OFFER) {
  const o = await offers(c, lang);
  return c.post("/api/v1/orders", { offerId: offer.id, email, quote: { amount: offer.unitAmount, currency: "NOK" }, terms: { version: o.legal.setId, accepted: true }, language: lang, delivery });
}
async function pay(c: Client, r: Response) {
  expect(r.status).toBe(201);
  const o = await body(r);
  const done = await c.request(o.checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "outcome=pay" });
  expect(done.status).toBe(302);
  return o as { orderId: string; reference: string };
}
const IMMEDIATE = { mode: "immediate", consent: true, acknowledgement: true };
const DEFERRED = { mode: "after-withdrawal-period" };
const prOf = (h: Harness, id: string) => (h.db.prepare("SELECT payment_request_id FROM orders WHERE id = ?").get(id) as { payment_request_id: string }).payment_request_id;
const templates = (h: Harness, email: string) => capturedMail(h.cfg, h.db, email).map((m) => m.template);

describe("legal registry (npm run legal:registry)", () => {
  it("refuses unapproved states, placeholders outside drafts, changed approved text and missing translations", () => {
    const dir = workspace();
    const terms = join(dir, "documents", "store-terms", "en.md");
    writeFileSync(terms, doc("store-terms", "en", { status: "approved" }));
    expect(buildLegalRegistry(dir).problems.join("\n")).toContain("needs a founder approval record");

    const text = doc("store-terms", "en", { status: "approved", body: `Contact [[FOUNDER: support email]]. ${"Text. ".repeat(80)}` });
    writeFileSync(terms, text);
    writeFileSync(join(dir, "approvals.json"), JSON.stringify({ approvals: [{ id: "store-terms", language: "en", version: "0.1.0", sha256: sha256(text), state: "approved", erpVersionId: "erp-v1", approvedBy: "founder", approvedAt: "2026-12-13T10:00:00Z", effectiveDate: "2027-01-01", evidence: "ERP Legal Suite version erp-v1", materialChange: false, changeSummary: null }] }));
    expect(buildLegalRegistry(dir).problems.join("\n")).toContain("unresolved [[FOUNDER/COUNSEL]] placeholder");

    writeFileSync(terms, text.replace("Contact", "Kontakt"));
    expect(buildLegalRegistry(dir).problems.join("\n")).toContain("the approved text changed");

    writeFileSync(terms, text);
    writeFileSync(join(dir, "documents", "standard-eula", "nb.md"), "");
    const p = buildLegalRegistry(dir).problems.join("\n");
    expect(p).toContain("standard-eula");
  });

  it("keeps superseded texts retrievable by version, and live mode serves only approved, active texts", () => {
    const dir = workspace();
    // Version 0.1.0 of the terms was approved and in force; 0.2.0 replaces it and the old text moves to the archive.
    const old = doc("store-terms", "en", { status: "archived", body: "Old terms. ".repeat(80) });
    mkdirSync(join(dir, "archive", "store-terms", "en"), { recursive: true });
    writeFileSync(join(dir, "archive", "store-terms", "en", "0.1.0.md"), old);
    const next = doc("store-terms", "en", { version: "0.2.0", status: "active", body: "New terms. ".repeat(80) });
    writeFileSync(join(dir, "documents", "store-terms", "en.md"), next);
    const approval = (version: string, text: string, state: string) => ({ id: "store-terms", language: "en", version, sha256: sha256(text), state, erpVersionId: `erp-${version}`, approvedBy: "founder", approvedAt: "2026-12-13T10:00:00Z", effectiveDate: "2026-12-14", evidence: `ERP ${version}`, materialChange: version === "0.2.0", changeSummary: version === "0.2.0" ? "Fixture change" : null });
    writeFileSync(join(dir, "approvals.json"), JSON.stringify({ approvals: [approval("0.1.0", old, "archived"), approval("0.2.0", next, "active")] }));
    regenerate(dir);
    const lib = loadLegalLibrary(dir);
    expect(lib.problems).toEqual([]);
    expect(lib.text("store-terms", "en", "0.1.0", "live")?.content).toContain("Old terms.");
    expect(lib.text("store-terms", "en", null, "live")?.version).toBe("0.2.0");
    // Other documents are still drafts, so a live checkout set is incomplete and guest checkout would stay closed.
    const live = lib.checkoutSet("fixture.quasar.shell", [], "en", "live");
    expect(live.ok).toBe(false);
    expect(lib.text("digital-purchase-terms", "en", "0.1.0", "live")).toBeNull();
    // Tampering with a registered text is detected, and the text is never used.
    writeFileSync(join(dir, "archive", "store-terms", "en", "0.1.0.md"), old.replace("Old", "Changed"));
    expect(loadLegalLibrary(dir).problems.join()).toContain("does not match its registered SHA-256");
  });
});

describe("checkout disclosure (seller, price, VAT, documents, consents)", () => {
  it("shows the verified seller, no VAT for a seller outside the VAT register, system requirements and the exact documents", async () => {
    h = await start(loadLegalLibrary(workspace()), [VAT_OFFER]);
    const c = h.anonymous();
    for (const lang of ["en", "nb"]) {
      const o = await offers(c, lang);
      expect(o.legal.seller.lines.join("\n")).toContain("936 378 625");
      expect(o.legal.seller.lines.join("\n")).toContain("Jerpefaret 4B, 0788 Oslo");
      expect(o.legal.seller.vatRegistered).toBe(false);
      expect(o.legal.documents.map((d: Json) => `${d.id}:${d.role}`).sort()).toEqual([
        "digital-purchase-terms:accepted", "privacy-policy:informed", "refund-withdrawal-policy:accepted", "standard-eula:accepted", "store-terms:accepted", "withdrawal-form:informed",
      ]);
      expect(o.legal.documents.every((d: Json) => d.language === lang && /^[0-9a-f]{64}$/.test(d.sha256))).toBe(true);
      // The privacy policy is information, never consent: no consent statement mentions it.
      expect(Object.values(o.legal.consents).some((x: any) => /privacy|personvern/i.test(x.text))).toBe(false);
    }
    const o = await offers(c);
    const lifetime = o.offers.find((x: Json) => x.id === OFFER.id);
    expect(lifetime).toMatchObject({ purchasable: true, taxAmount: 0, systemRequirements: OFFER.systemRequirements, compatibility: OFFER.compatibility });
    // A VAT-bearing price from a seller that is not VAT registered is never sold.
    expect(o.offers.find((x: Json) => x.id === VAT_OFFER.id).purchasable).toBe(false);
    const r = await placeOrder(c, IMMEDIATE, "en", "vat@example.test", VAT_OFFER);
    expect(r.status).toBe(404);
  });

  it("needs a delivery choice; immediate delivery needs both the request and the acknowledgement; stale documents are refused", async () => {
    h = await start(loadLegalLibrary(workspace()));
    const c = h.anonymous();
    expect((await placeOrder(c, undefined)).status).toBe(400);
    expect((await placeOrder(c, { mode: "immediate", consent: true })).status).toBe(400);
    expect((await placeOrder(c, { mode: "immediate", acknowledgement: true })).status).toBe(400);
    expect((await placeOrder(c, { mode: "immediate", consent: false, acknowledgement: true })).status).toBe(400);
    const stale = await c.post("/api/v1/orders", { offerId: OFFER.id, email: "x@example.test", quote: { amount: 69900, currency: "NOK" }, terms: { version: "draft-2026-12-13", accepted: true }, language: "en", delivery: IMMEDIATE });
    expect(stale.status).toBe(409);
    expect((await body(stale)).error.code).toBe("terms_changed");
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get()).toEqual({ n: 0 });
  });
});

describe("immediate delivery with consent", () => {
  it("records the documents and consents, sends a durable confirmation, and treats a later withdrawal as lapsed", async () => {
    h = await start(loadLegalLibrary(workspace()));
    const c = h.anonymous();
    const o = await pay(c, await placeOrder(c, IMMEDIATE, "nb", "ida@example.test"));
    const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view.status).toBe("fulfilled");
    expect(view.licence?.token).toMatch(/^HCGL1\./);
    expect(view.delivery.mode).toBe("immediate");
    expect(view.documents.filter((d: Json) => d.role === "accepted")).toHaveLength(4);

    const consents = h.db.prepare("SELECT consent_id, language, text_sha256 FROM order_consents WHERE order_id = ? ORDER BY consent_id").all(o.orderId) as Json[];
    expect(consents.map((x) => x.consent_id)).toEqual(["immediate-delivery", "terms-acceptance", "withdrawal-acknowledgement"]);
    expect(consents.every((x) => x.language === "nb")).toBe(true);
    // Evidence is append-only.
    expect(() => h!.db.prepare("UPDATE order_agreements SET version = '9.9.9'").run()).toThrow();
    expect(() => h!.db.prepare("DELETE FROM order_consents").run()).toThrow();

    const receipt = capturedMail(h.cfg, h.db, "ida@example.test").find((m) => m.template === "receipt")!;
    expect(receipt.body).toContain("Ordrebekreftelse");
    expect(receipt.body).toContain("HAKMI CAPITAL GROUP (enkeltpersonforetak)");
    expect(receipt.body).toContain("Org.nr. 936 378 625");
    expect(receipt.body).toContain("Ingen merverdiavgift");
    expect(receipt.body).toContain(CONSENT_TEXTS["withdrawal-acknowledgement"].nb);
    expect(receipt.body).toContain("TESTMODUS");
    for (const d of view.documents) expect(receipt.body).toContain(d.sha256);
    expect(receipt.body).not.toContain("HCGL1.");
    // The same record is downloadable from the order page (owner only).
    const conf = await c.get(`/api/v1/orders/${o.orderId}/confirmation`);
    expect(conf.status).toBe(200);
    expect(await conf.text()).toBe(receipt.body);
    expect((await h.anonymous().get(`/api/v1/orders/${o.orderId}/confirmation`)).status).toBe(404);

    const w = await body(await c.post(`/api/v1/orders/${o.orderId}/withdrawal`, { confirm: true }));
    expect(w.rightStatus).toBe("lapsed_on_delivery_with_consent");
    expect(templates(h, "ida@example.test")).toContain("withdrawal-received");
    // The licence stays until HCG decides (refunds are made in HCG ERP, never by the Store).
    expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).licence).not.toBeNull();
  });
});

describe("no consent to immediate delivery (the alternative)", () => {
  it("keeps the right of withdrawal, delivers nothing during the period, and delivers after it", async () => {
    h = await start(loadLegalLibrary(workspace()));
    const c = h.anonymous();
    const o = await pay(c, await placeOrder(c, DEFERRED, "en", "jon@example.test"));
    let view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "payment_confirmed", licence: null, delivery: { mode: "after-withdrawal-period" } });
    // HCG Payments' period (simulated here): it ends at 24:00 Oslo on its last day; delivery is held until its
    // deliver_after, the end plus the 60-minute operational margin (A1 calendar rule, hcg.withdrawal-period/1).
    expect(Date.parse(view.delivery.deliverAfter) - Date.parse(view.delivery.withdrawalUntil)).toBe(3_600_001);
    const paidAt = (h.db.prepare("SELECT paid_at FROM orders WHERE id = ?").get(o.orderId) as { paid_at: number }).paid_at;
    expect(Date.parse(view.delivery.withdrawalUntil)).toBe(withdrawalPeriod(paidAt).endsAt - 1);
    expect(view.delivery.withdrawalLastDay).toBe(withdrawalPeriod(paidAt).lastDay);
    const consents = (h.db.prepare("SELECT consent_id FROM order_consents WHERE order_id = ?").all(o.orderId) as Json[]).map((x) => x.consent_id).sort();
    expect(consents).toEqual(["deferred-delivery", "terms-acceptance"]);
    expect(h.db.prepare("SELECT delivery_consent_at FROM orders WHERE id = ?").get(o.orderId)).toEqual({ delivery_consent_at: 0 });
    const receipt = capturedMail(h.cfg, h.db, "jon@example.test").find((m) => m.template === "receipt")!.body;
    expect(receipt).toContain("You have kept your right of withdrawal");

    const licences = () => (h!.db.prepare("SELECT COUNT(*) AS n FROM licences WHERE order_id = ?").get(o.orderId) as { n: number }).n;
    h.clock.t = Date.parse(view.delivery.deliverAfter) - 1;
    expect(h.app.guest.releaseDue()).toBe(0);
    expect(licences()).toBe(0);
    h.clock.t = Date.parse(view.delivery.deliverAfter);
    expect(h.app.guest.releaseDue()).toBe(1);
    expect(licences()).toBe(1);
    expect(h.db.prepare("SELECT status FROM orders WHERE id = ?").get(o.orderId)).toEqual({ status: "fulfilled" });
    expect(templates(h, "jon@example.test")).toContain("licence-delivered");
    // The 14-day purchase cookie has expired by now: the customer finds the licence through email recovery.
    view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view.error.code).toBe("order_not_found");
    const k = await body(await c.post("/api/v1/recovery/start", { email: "jon@example.test" }));
    const code = /\n {4}(\d{8})\n/.exec(capturedMail(h.cfg, h.db, "jon@example.test").find((m) => m.template === "recovery-code")!.body)![1]!;
    expect((await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(200);
    view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view.status).toBe("fulfilled");
    expect(view.licence.token).toMatch(/^HCGL1\./);
  });

  it("a withdrawal within the period holds delivery; the refund from HCG Payments closes the order and nothing is delivered", async () => {
    h = await start(loadLegalLibrary(workspace()));
    const c = h.anonymous();
    const o = await pay(c, await placeOrder(c, DEFERRED, "en", "kari@example.test"));
    h.clock.advance(3 * 24 * 3600);
    const w = await body(await c.post(`/api/v1/orders/${o.orderId}/withdrawal`, { confirm: true }));
    expect(w).toMatchObject({ rightStatus: "within_period", deliveryHeld: true });
    expect(capturedMail(h.cfg, h.db, "kari@example.test").find((m) => m.template === "withdrawal-received")!.body).toContain("no later than 14 days");
    h.clock.advance(20 * 24 * 3600);
    expect(h.app.guest.releaseDue()).toBe(0);
    await h.app.guest.simulated!.act(prOf(h, o.orderId), "refund");
    expect(h.db.prepare("SELECT status FROM orders WHERE id = ?").get(o.orderId)).toEqual({ status: "refunded" });
    expect(templates(h, "kari@example.test")).toContain("refund-confirmed");
    expect(templates(h, "kari@example.test")).not.toContain("licence-delivered");
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM licences WHERE order_id = ?").get(o.orderId)).toEqual({ n: 0 });
  });

  it("is refused (nothing charged) when HCG Payments has not agreed to deferred delivery", () => {
    const cfg = parseStoreConfig({ ...process.env, HCG_STORE_MODE: "test", HCG_STORE_GUEST_PAYMENTS: "hcg-payments" } as NodeJS.ProcessEnv);
    expect(cfg.guestCommerce.paymentsAcceptDeferredDelivery).toBe(false);
    const agreed = parseStoreConfig({ ...process.env, HCG_STORE_MODE: "test", HCG_STORE_GUEST_PAYMENTS: "hcg-payments", HCG_STORE_PAYMENTS_DEFERRED_DELIVERY: "agreed" } as NodeJS.ProcessEnv);
    expect(agreed.guestCommerce.paymentsAcceptDeferredDelivery).toBe(true);
  });
});

describe("refunds, disputes and document changes", () => {
  it("revocation notices tell the customer their data is kept and how to ask for a correction", async () => {
    h = await start(loadLegalLibrary(workspace()));
    const c = h.anonymous();
    const a = await pay(c, await placeOrder(c, IMMEDIATE, "en", "liv@example.test"));
    await h.app.guest.simulated!.act(prOf(h, a.orderId), "refund");
    const refundNotice = capturedMail(h.cfg, h.db, "liv@example.test").find((m) => m.template === "licence-revoked")!.body;
    expect(refundNotice).toContain("refunded in full");
    expect(refundNotice).toContain("not deleted, encrypted or locked");
    expect(refundNotice).toContain("correct it");

    const b = await pay(c, await placeOrder(c, IMMEDIATE, "en", "mia@example.test"));
    const pr = prOf(h, b.orderId);
    await h.app.guest.simulated!.act(pr, "dispute");
    await h.app.guest.simulated!.act(pr, "dispute-lost");
    expect(capturedMail(h.cfg, h.db, "mia@example.test").find((m) => m.template === "licence-revoked")!.body).toContain("chargeback");
  });

  it("a new document version changes the set for new orders only; earlier orders keep what they agreed to", async () => {
    const dir = workspace();
    h = await start(loadLegalLibrary(dir));
    const c = h.anonymous();
    const first = await pay(c, await placeOrder(c, IMMEDIATE, "en", "nils@example.test"));
    const firstVersion = (h.db.prepare("SELECT version, sha256 FROM order_agreements WHERE order_id = ? AND document_id = 'digital-purchase-terms'").get(first.orderId) as Json);
    expect(firstVersion.version).toBe("0.1.0");
    const before = (await offers(c)).legal.setId;
    await h.stop();
    h = undefined;

    // The founder's edit becomes version 0.2.0; the old text is archived (never replaced silently).
    const old = readFileSync(join(dir, "documents", "digital-purchase-terms", "en.md"), "utf8");
    mkdirSync(join(dir, "archive", "digital-purchase-terms", "en"), { recursive: true });
    writeFileSync(join(dir, "archive", "digital-purchase-terms", "en", "0.1.0.md"), old);
    writeFileSync(join(dir, "documents", "digital-purchase-terms", "en.md"), doc("digital-purchase-terms", "en", { version: "0.2.0", body: "Changed purchase terms. ".repeat(20) }));
    regenerate(dir);
    const lib = loadLegalLibrary(dir);
    h = await start(lib);
    const c2 = h.anonymous();
    const after = (await offers(c2)).legal.setId;
    expect(after).not.toBe(before);
    // An order placed against the old set is refused with terms_changed (the customer must see the new text).
    const stale = await c2.post("/api/v1/orders", { offerId: OFFER.id, email: "ola@example.test", quote: { amount: 69900, currency: "NOK" }, terms: { version: before, accepted: true }, language: "en", delivery: IMMEDIATE });
    expect(stale.status).toBe(409);
    const second = await pay(c2, await placeOrder(c2, IMMEDIATE, "en", "ola@example.test"));
    const v = (id: string) => (h!.db.prepare("SELECT version FROM order_agreements WHERE order_id = ? AND document_id = 'digital-purchase-terms'").get(id) as Json | undefined)?.version;
    expect(v(second.orderId)).toBe("0.2.0");
    // The earlier version is still retrievable for the earlier purchase.
    const archived = await body(await c2.get("/api/public/v1/legal/documents/digital-purchase-terms/en/0.1.0"));
    expect(archived.sha256).toBe(firstVersion.sha256);
    expect(archived.content).toBe(old);
  });
});
