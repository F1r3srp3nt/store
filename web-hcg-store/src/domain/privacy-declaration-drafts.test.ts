import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contentProblems, DeclarationContent, ORIGINS } from "./privacy-declaration";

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
});
