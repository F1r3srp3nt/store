// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { documentProblems, PrivacyDocument, privacyMetadata, validatePrivacy, type PrivacyRegistry } from "./privacy";

const root = resolve(import.meta.dirname, "../..");
const read = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8")) as Record<string, any>;
const products = (dir: string) => (read(`${dir}/products.json`).products as { id: string; slug: string }[]).map(({ id, slug }) => ({ id, slug }));
const fixture = () => read("tests/fixtures/catalogue-demo/privacy.json") as PrivacyRegistry;
const fixtureProducts = products("tests/fixtures/catalogue-demo");
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe("privacy notice registry", () => {
  it("the production catalogue has a notice entry for HCG Store and every product, and publishes none with open questions", () => {
    const r = validatePrivacy(read("catalogue/privacy.json"), products("catalogue"));
    expect(r.ok ? [] : r.errors).toEqual([]);
    const reg = read("catalogue/privacy.json") as PrivacyRegistry;
    expect(reg.notices.map((n) => n.id)).toEqual(["store", ...products("catalogue").map((p) => p.slug)]);
    // Until the operator's facts are confirmed, nothing is published and no draft text ships with the site.
    for (const n of reg.notices) expect([n.id, n.status, n.document]).toEqual([n.id, "in-preparation", undefined]);
  });

  it("accepts the fixture's published, third-party and in-preparation notices", () => {
    const r = validatePrivacy(fixture(), fixtureProducts);
    expect(r.ok ? [] : r.errors).toEqual([]);
  });

  it("refuses a published notice with placeholder or open-question text, a missing section, bad dates or history", () => {
    const reg = clone(fixture());
    const doc = reg.notices[0]!.document!;
    doc.sections[1]!.blocks = [{ type: "p", text: "Controller: ⟦Q1⟧" }];
    doc.sections[5]!.id = "keeping"; // the retention section, renamed
    doc.lastUpdated = "2026-10-01";
    doc.controller.privacyContactEmail = "[to be confirmed]";
    const r = validatePrivacy(reg, fixtureProducts);
    const errors = r.ok ? [] : r.errors.join("\n");
    expect(errors).toMatch(/placeholder or open-question text \("⟦"\)/);
    expect(errors).toMatch(/required section "retention" is missing/);
    expect(errors).toMatch(/lastUpdated \(2026-10-01\) is before effectiveDate/);
    expect(errors).toMatch(/last version-history date/);
    expect(errors).toMatch(/privacyContactEmail must be an e-mail address/);
    for (const word of ["TBD", "TODO", "[Fyll inn organisasjonsnummer]", "[insert address]", "{{email}}"]) {
      expect(documentProblems({ ...fixture().notices[0]!.document!, summary: `See ${word}.` }, "x").join(" ")).toMatch(/placeholder/);
    }
  });

  it("keeps drafts out of the registry, requires a status note while in preparation and an entry for every product", () => {
    const reg = clone(fixture());
    const pending = reg.notices.find((n) => n.status === "in-preparation")!;
    pending.document = clone(reg.notices[0]!.document!);
    delete pending.statusNote;
    reg.notices = reg.notices.filter((n) => n.id !== "fixture-nebula-pad");
    const errors = (validatePrivacy(reg, fixtureProducts) as { errors: string[] }).errors.join("\n");
    expect(errors).toMatch(/only a published notice carries text here/);
    expect(errors).toMatch(/say in statusNote/);
    expect(errors).toMatch(/no notice entry for product "fixture-nebula-pad" \(\/privacy\/fixture-nebula-pad\)/);
  });

  it("a third-party product points to its publisher's policy; HCG never publishes a notice for it", () => {
    const reg = clone(fixture());
    const q = reg.notices.find((n) => n.id === "fixture-quasar-shell")!;
    q.status = "published";
    q.document = clone(reg.notices[0]!.document!);
    expect((validatePrivacy(reg, fixtureProducts) as { errors: string[] }).errors.join("\n")).toMatch(/third-party product's notice is its publisher's policy/);
    const noUrl = clone(fixture());
    const p = noUrl.notices.find((n) => n.id === "fixture-quasar-shell")!;
    if (p.publisher.kind === "third-party") p.publisher.policyUrl = null;
    expect((validatePrivacy(noUrl, fixtureProducts) as { errors: string[] }).errors.join("\n")).toMatch(/needs a third-party publisher with its https policy URL/);
  });

  it("metadata gives the stable URL, the status and whether it is ready to link to", () => {
    const reg = fixture();
    const by = (id: string) => privacyMetadata(reg.notices.find((n) => n.id === id)!, "https://store.example.test/");
    expect(by("store")).toEqual({ url: "https://store.example.test/privacy", status: "published", available: true, publisherPolicyUrl: null, version: "1.1", lastUpdated: "2026-11-20" });
    expect(by("fixture-quasar-shell")).toMatchObject({ url: "https://store.example.test/privacy/fixture-quasar-shell", status: "publisher-policy", available: true, publisherPolicyUrl: "https://quasar.example/privacy" });
    expect(by("fixture-signal-desk")).toMatchObject({ url: "https://store.example.test/privacy/fixture-signal-desk", status: "in-preparation", available: false, version: null });
  });
});

describe("privacy drafts (privacy-drafts/, never bundled)", () => {
  const drafts = readdirSync(join(root, "privacy-drafts")).filter((f) => f.endsWith(".json") && f !== "open-questions.json");
  const questions = read("privacy-drafts/open-questions.json").questions as { id: string; appliesTo: string[] }[];

  it("each draft is well-formed, names only known open questions, and cannot pass as a published notice", () => {
    expect(drafts.sort()).toEqual(["hcg-mail.json", "store.json"]);
    for (const f of drafts) {
      const d = read(`privacy-drafts/${f}`);
      const doc = PrivacyDocument.parse(d.document);
      const refs = [...JSON.stringify(doc).matchAll(/⟦(Q\d+)⟧/g)].map((m) => m[1]!);
      expect(refs.length, f).toBeGreaterThan(0);
      for (const r of refs) expect(questions.find((q) => q.id === r)?.appliesTo, `${f} ${r}`).toContain(d.id);
      expect(documentProblems(doc, f).some((p) => p.includes("open-question")), f).toBe(true);
    }
  });

  it("no site or server code imports the drafts", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !n.endsWith(".test.ts") && /(from\s+|import\s*\(\s*|require\(\s*)["'][^"']*privacy-drafts/.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    walk(join(root, "src"));
    walk(join(root, "server/src"));
    expect(hits).toEqual([]);
  });
});
