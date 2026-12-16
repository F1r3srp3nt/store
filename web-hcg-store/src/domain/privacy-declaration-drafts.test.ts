import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contentProblems, covers, DeclarationContent, ORIGINS } from "./privacy-declaration";

/** Drafts in docs/privacy/drafts/ are request bodies for POST /api/v1/privacy/products/:id/declarations. */
const DIR = join(__dirname, "../../docs/privacy/drafts");

describe("privacy declaration drafts (docs/privacy/drafts)", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".json"));
  it("there is at least one draft", () => expect(files.length).toBeGreaterThan(0));
  for (const f of files) {
    it(`${f} is valid, consistent content with a stated preparer`, () => {
      const body = JSON.parse(readFileSync(join(DIR, f), "utf8"));
      const content = DeclarationContent.parse(body.content);
      expect(contentProblems(content)).toEqual([]);
      expect(ORIGINS).toContain(body.preparedBy.origin);
    });
  }
  it("the LifeOS 1.0 draft lists every host in the binary, so the release gate meets no unlisted host", () => {
    const content = DeclarationContent.parse(JSON.parse(readFileSync(join(DIR, "hcg-lifeos-macos-1.0.0.json"), "utf8")).content);
    expect(content.inventory.networkHosts).toEqual(expect.arrayContaining(["store.hakmicapitalgroup.com", "beta.hakmicapitalgroup.com", "127.0.0.1"]));
    expect(content.appliesTo.platforms).toEqual([{ platform: "macos", versions: { from: "1.0.0", to: "1.0.0" } }]);
  });
  it("the HCG Mail draft is the prepared catalogue entry and covers the one HCG Mail release production publishes", () => {
    const body = JSON.parse(readFileSync(join(DIR, "hcg-mail-windows-1.0.0-beta.1.json"), "utf8"));
    const catalogue = JSON.parse(readFileSync(join(__dirname, "../../catalogue/privacy-declarations.json"), "utf8")) as { declarations: { content: { productId: string }; review: { status: string } }[] };
    const prepared = catalogue.declarations.find((d) => d.content.productId === "hcg-mail")!;
    expect(prepared.review.status).toBe("unreviewed");
    expect(body.content).toEqual(prepared.content);
    const content = DeclarationContent.parse(body.content);
    // rel-bc6c2096b73a977f: Windows, 1.0.0-beta.1, beta (GET /api/public/v1/published, 16 Dec 2026).
    expect(covers(content, { platform: "windows", version: "1.0.0-beta.1", channel: "beta" })).toEqual({ covered: true, reasons: [] });
    // A next release with another version is NOT covered: it needs a declaration revision (README, HCG Mail).
    expect(covers(content, { platform: "windows", version: "1.0.0-beta.2", channel: "beta" }).covered).toBe(false);
  });
});
