import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateCatalogue } from "./catalogue";
import { validateJailbreakPackages } from "./jailbreak-packages";

const dir = join(import.meta.dirname, "../../catalogue");
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8")) as unknown;
const catalogue = (() => {
  const r = validateCatalogue(read("products.json"), read("releases.json"));
  if (!r.ok) throw new Error(r.errors.join("\n"));
  return r.catalogue;
})();

describe("Jailbreak Packages distribution channel (shipped catalogue)", () => {
  it("lists every declared jailbreak package with its product, edition and entitlement policy", () => {
    const r = validateJailbreakPackages(catalogue, read("jailbreak-packages.json"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.fromEntries(r.packages.map((p) => [p.package, `${p.productId}/${p.editionId}:${p.entitlement}`]))).toEqual({
      "com.hakmicapitalgroup.hcgnexus": "hcg-nexus/jailbreak:paid",
      "com.hakmicapitalgroup.hcgterminal.unleashed": "hcg-terminal/unleashed:account",
      "com.hakmicapitalgroup.animationcenter": "hcg-animation-center/jailbreak:paid",
      "com.hakmicapitalgroup.vortex": "hcg-vortex/jailbreak:free",
    });
    // Nothing is approved for delivery yet: no build is pinned.
    expect(r.packages.every((p) => p.approved === null)).toBe(true);
  });

  it("keeps HCG Animation Center and HCG Vortex as unlisted drafts with no price, release or central product", () => {
    for (const id of ["hcg-animation-center", "hcg-vortex"]) {
      const p = catalogue.products.find((x) => x.id === id)!;
      expect(p.visibility).toBe("draft");
      expect(p.currentReleaseId).toBeNull();
      expect(p.registry.centralId).toBeNull();
      expect(JSON.stringify(p)).not.toMatch(/\$|USD|EUR|price"/);
    }
  });

  it("refuses an unknown product, a mismatched package and a free edition sold as paid", () => {
    const bad = (pkg: object) => validateJailbreakPackages(catalogue, { packages: [pkg] });
    const base = { package: "com.hakmicapitalgroup.vortex", productId: "hcg-vortex", editionId: "jailbreak", entitlement: "free", architectures: ["iphoneos-arm64"], approved: null, note: "TEST case for validation." };
    expect(JSON.stringify(bad({ ...base, productId: "nope" }))).toMatch(/unknown product/);
    expect(JSON.stringify(bad({ ...base, package: "com.hakmicapitalgroup.other" }))).toMatch(/does not declare debian-package/);
    expect(JSON.stringify(bad({ ...base, entitlement: "paid" }))).toMatch(/edition is free/);
    expect(JSON.stringify(bad(base))).toMatch(/has no entry/); // the others are missing
  });
});
