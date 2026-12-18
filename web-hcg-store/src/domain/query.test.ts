import { describe, expect, it } from "vitest";
import { fixtureCatalogue, realCatalogue } from "../test/fixtures";
import { listedProducts } from "./model";
import { EMPTY_QUERY, filterProducts, paramsFromQuery, queryFromParams, type CatalogueQuery } from "./query";

const q = (patch: Partial<CatalogueQuery>): CatalogueQuery => ({ ...EMPTY_QUERY, ...patch });
const ids = (c: ReturnType<typeof realCatalogue>, query: CatalogueQuery) => filterProducts(c, query).map((p) => p.id);

describe("search and filters (shipped catalogue)", () => {
  const c = realCatalogue();

  it("returns every listed product for an empty query, and never superseded ones", () => {
    expect(filterProducts(c, EMPTY_QUERY)).toHaveLength(listedProducts(c).length);
    expect(ids(c, EMPTY_QUERY)).not.toContain("hcg-reprompter");
  });

  it("finds a product by a former name", () => {
    expect(ids(c, q({ q: "reprompter" }))).toEqual(["hcg-clarity"]);
    expect(ids(c, q({ q: "distil" }))).toEqual(["hcg-clarity"]);
  });

  it("searches names case- and accent-insensitively and ranks name hits first", () => {
    expect(ids(c, q({ q: "MAIL" }))[0]).toBe("hcg-mail");
    expect(ids(c, q({ q: "máil" }))[0]).toBe("hcg-mail");
  });

  it("searches descriptions and tags", () => {
    expect(ids(c, q({ q: "imap" }))).toEqual(["hcg-mail"]);
    expect(ids(c, q({ q: "checksums" }))).toContain("hcg-executable-maker");
    expect(ids(c, q({ q: "order flow simulated" }))).toEqual(["hcg-one-unleashed"]);
  });

  it("requires all terms to match", () => {
    expect(ids(c, q({ q: "mail trading" }))).toEqual([]);
  });

  it("filters by platform (including in-development/planned support)", () => {
    expect(ids(c, q({ platforms: ["ios"] })).sort()).toEqual(["hcg-cardx", "hcg-mail", "hcg-news", "hcg-nexus", "hcg-sentinel", "hcg-terminal"]);
    expect(ids(c, q({ platforms: ["windows"] })).sort()).toEqual(["hcg-executable-maker", "hcg-mail"]);
    expect(ids(c, q({ platforms: ["android"] }))).toEqual([]);
  });

  it("filters by category", () => {
    expect(ids(c, q({ category: "developer-tools" })).sort()).toEqual(["hcg-executable-maker", "hcg-terminal"]);
    expect(ids(c, q({ category: "infrastructure" }))).toEqual(["hcg-server"]);
    expect(ids(c, q({ category: "security" }))).toEqual(["hcg-sentinel"]);
  });

  it("filters by release availability", () => {
    expect(ids(c, q({ availability: "released" }))).toEqual(["hcg-mail"]);
    expect(ids(c, q({ availability: "coming-soon" }))).toHaveLength(listedProducts(c).length - 1);
  });

  it("combines filters", () => {
    expect(ids(c, q({ q: "build", category: "developer-tools", platforms: ["linux"], status: "in-development" }))).toEqual(["hcg-executable-maker"]);
  });
});

describe("availability filter with releases (fixture)", () => {
  const c = fixtureCatalogue();
  it("separates released products from coming-soon ones", () => {
    expect(ids(c, q({ availability: "released" })).sort()).toEqual(["fixture-orbit-notes", "fixture-pocket-relay", "fixture-quasar-shell", "fixture-signal-desk"]);
    expect(ids(c, q({ availability: "coming-soon" }))).toEqual(["fixture-nebula-pad"]);
  });
  it("lists released products before coming-soon ones when not searching", () => {
    const order = ids(c, EMPTY_QUERY);
    expect(order[order.length - 1]).toBe("fixture-nebula-pad");
  });
});

describe("URL parameters", () => {
  it("round-trips a query", () => {
    const query = q({ q: "mail", platforms: ["windows", "macos"], category: "communication", status: "in-development", availability: "coming-soon" });
    expect(queryFromParams(paramsFromQuery(query))).toEqual(query);
  });
  it("ignores unknown or hostile values", () => {
    const parsed = queryFromParams(new URLSearchParams("platform=windows,amiga,<script>&category=evil&availability=all&status=x"));
    expect(parsed).toEqual(q({ platforms: ["windows"] }));
  });
});

describe("search: aliases, features, publisher and ranking (STORE-SEO-002)", () => {
  const c = realCatalogue();

  it("everyday platform words find the platform's apps", () => {
    const mac = filterProducts(c, q({ q: "mac" }));
    expect(mac.map((p) => p.id)).toContain("hcg-lifeos");
    // Products for macOS rank above products that only mention a Mac in their text (HCG News: iOS and iPadOS).
    const onMac = mac.map((p) => p.platforms.some((x) => x.platform === "macos"));
    expect(onMac.indexOf(false)).toBeGreaterThan(onMac.lastIndexOf(true));
    expect(ids(c, q({ q: "iphone" }))).toContain("hcg-news");
    // A short term counts only at the start of a word.
    expect(ids(c, q({ q: "ach" }))).not.toContain("hcg-news");
  });

  it("finds products by their features and by publisher", () => {
    expect(ids(c, q({ q: "quests" }))[0]).toBe("hcg-lifeos");
    expect(ids(c, q({ q: "hakmi" }))).toHaveLength(filterProducts(c, EMPTY_QUERY).length);
  });

  it("does not surface a product for a feature it only plans to have", () => {
    // HCG Nexus plans "Deep links to HCG Terminal"; searching "terminal" finds HCG Terminal alone.
    const nexus = c.products.find((p) => p.id === "hcg-nexus");
    expect(nexus?.plannedFeatures.join(" ")).toMatch(/Terminal/);
    expect(ids(c, q({ q: "terminal" }))).toEqual(["hcg-terminal"]);
  });

  it("ranks the product named by the whole query first, deterministically", () => {
    const a = ids(c, q({ q: "hcg lifeos" }));
    expect(a[0]).toBe("hcg-lifeos");
    expect(ids(c, q({ q: "hcg lifeos" }))).toEqual(a);
  });

  it("never returns drafts or superseded products, whatever the query", () => {
    for (const term of ["hcg", "ads", "reprompter", "app"]) {
      const found = filterProducts(c, q({ q: term }));
      expect(found.every((p) => p.visibility !== "draft" && !p.supersededBy), term).toBe(true);
    }
  });
});
