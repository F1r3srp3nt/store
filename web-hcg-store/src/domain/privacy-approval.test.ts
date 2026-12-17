// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { noticeDigestInput, PrivacyDocument, validatePrivacy } from "./privacy";

const root = join(import.meta.dirname, "../..");
const read = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8"));
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const fixture = () => read("tests/fixtures/catalogue-demo/privacy.json");
const fixtureProducts = () => read("tests/fixtures/catalogue-demo/products.json").products as { id: string; slug: string }[];

describe("privacy notices are published only as the exact text the founder approved (ERP Legal Suite)", () => {
  it("accepts the fixture's test-fixture approvals in a test catalogue", () => {
    expect(validatePrivacy(fixture(), fixtureProducts(), { sha256, allowTestFixture: true })).toMatchObject({ ok: true });
  });

  it("refuses test-fixture approvals in the real catalogue", () => {
    const v = validatePrivacy(fixture(), fixtureProducts(), { sha256 });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join("\n")).toMatch(/test-fixture approval is not an approval/);
  });

  it("refuses a published text changed after approval", () => {
    const raw = fixture();
    const store = raw.notices.find((n: { id: string }) => n.id === "store");
    store.document.summary = `${store.document.summary} Changed after approval.`;
    const v = validatePrivacy(raw, fixtureProducts(), { sha256, allowTestFixture: true });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join("\n")).toMatch(/differs from the approved text/);
  });

  it("refuses a published notice without an approval, and an approval on an unpublished notice", () => {
    const raw = fixture();
    delete raw.notices.find((n: { id: string }) => n.id === "store").approval;
    raw.notices.find((n: { status: string }) => n.status === "in-preparation").approval = {
      source: "hcg-erp-legal-suite", erpVersionId: "x", approvedBy: "founder", approvedAt: "2026-12-17", sha256: "0".repeat(64),
    };
    const v = validatePrivacy(raw, fixtureProducts(), { sha256, allowTestFixture: true });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.errors.join("\n")).toMatch(/needs the founder's approval/);
      expect(v.errors.join("\n")).toMatch(/only a published notice carries an approval/);
    }
  });

  it("refuses a mixed approval (test-fixture source with a founder approver)", () => {
    const raw = fixture();
    raw.notices.find((n: { id: string }) => n.id === "store").approval.approvedBy = "founder";
    const v = validatePrivacy(raw, fixtureProducts(), { sha256, allowTestFixture: true });
    expect(v.ok).toBe(false);
  });

  it("hashes the text independently of key order", () => {
    const doc = PrivacyDocument.parse(fixture().notices.find((n: { id: string }) => n.id === "store").document);
    const reordered = Object.fromEntries(Object.entries(doc).reverse()) as typeof doc;
    expect(sha256(noticeDigestInput(reordered))).toBe(sha256(noticeDigestInput(doc)));
  });

  it("the real catalogue publishes no notice today and carries no approval it does not have", () => {
    const raw = read("catalogue/privacy.json");
    const products = read("catalogue/products.json").products;
    expect(validatePrivacy(raw, products, { sha256 })).toMatchObject({ ok: true });
    for (const n of raw.notices) {
      expect(n.status).not.toBe("published");
      expect(n.document).toBeUndefined();
      expect(n.approval).toBeUndefined();
    }
    expect(read("catalogue/privacy-declarations.json").declarations).toEqual([]);
  });
});
