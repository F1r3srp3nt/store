import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clone, raw, realCatalogue } from "../test/fixtures";
import { validateCatalogue } from "./catalogue";
import { isPrivatePath, isPublicProduct, productSeo, robotsTxt, sitemapPaths, STOREFRONT_ROUTES } from "./seo";

const ORIGIN = "https://store.example.test";

describe("SEO metadata from the shipped catalogue", () => {
  const c = realCatalogue();

  it("every public product page has a title and a description that state no price, date, rating or download count", () => {
    for (const p of c.products.filter(isPublicProduct)) {
      const seo = productSeo({ catalogue: c, slug: p.slug, origin: ORIGIN, live: [] })!;
      expect(seo, p.id).not.toBeNull();
      expect(seo.title.length, p.id).toBeGreaterThan(5);
      expect(seo.description.length, p.id).toBeGreaterThan(20);
      expect(`${seo.title} ${seo.description}`, p.id).not.toMatch(/\bNOK\b|\bkr\b|\b20\d\d\b|rating|reviews?\b|\d+ downloads/i);
    }
  });

  it("no product without a delivered free release carries an Offer", () => {
    for (const p of c.products.filter(isPublicProduct)) {
      const seo = productSeo({ catalogue: c, slug: p.slug, origin: ORIGIN, live: [] })!;
      expect(JSON.stringify(seo.jsonLd), p.id).not.toMatch(/"Offer"|price|aggregateRating|review/);
    }
  });

  it("LifeOS uses its catalogue SEO block and stays an announced SoftwareApplication", () => {
    const seo = productSeo({ catalogue: c, slug: "hcg-lifeos", origin: ORIGIN, live: [] })!;
    expect(seo.title).toBe("HCG LifeOS – Gamify Your Life | RPG Productivity for Mac");
    expect(seo.title.length).toBeLessThanOrEqual(60);
    expect(seo.description.length).toBeLessThanOrEqual(160);
    expect(seo.jsonLd[0]).toMatchObject({ "@type": "SoftwareApplication", operatingSystem: "macOS" });
    expect(seo.jsonLd[0]).not.toHaveProperty("softwareVersion");
    // Every claim in the description is on the page: quests, XP, levels, local-first, Mac.
    const page = JSON.stringify(c.products.find((p) => p.id === "hcg-lifeos")!.showcase);
    for (const claim of ["quest", "XP", "level", "local-first", "Mac"]) expect(page.toLowerCase()).toContain(claim.toLowerCase());
  });

  it("drafts and superseded products have no product SEO and are not in the sitemap", () => {
    const paths = sitemapPaths(c);
    for (const p of c.products.filter((x) => !isPublicProduct(x))) {
      expect(productSeo({ catalogue: c, slug: p.slug, origin: ORIGIN, live: [] }), p.id).toBeNull();
      expect(paths, p.id).not.toContain(`/apps/${p.slug}`);
    }
    expect(paths.some(isPrivatePath)).toBe(false);
  });

  it("robots.txt: everything disallowed unless the build may be indexed", () => {
    expect(robotsTxt(false, ORIGIN)).toMatch(/^Disallow: \/$/m);
    expect(robotsTxt(true, null)).toMatch(/^Disallow: \/$/m);
    const prod = robotsTxt(true, ORIGIN);
    // The group every crawler follows keeps public pages crawlable; only AI-training crawlers get "Disallow: /".
    const groups = prod.split(/\n(?=User-agent: )/);
    expect(groups.find((g) => g.startsWith("User-agent: *"))).not.toMatch(/^Disallow: \/$/m);
    for (const g of groups.filter((x) => /^Disallow: \/$/m.test(x))) expect(g).toMatch(/^User-agent: (GPTBot|ClaudeBot|Google-Extended|Applebot-Extended|CCBot|meta-externalagent|Bytespider)\n/);
    expect(prod).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });
});

describe("SEO text in the catalogue", () => {
  const withSeo = (seo: Record<string, unknown>) => {
    const doc = clone(raw.realProducts) as { products: Record<string, unknown>[] };
    const p = doc.products.find((x) => x.id === "hcg-lifeos")!;
    p.seo = { title: null, description: null, image: null, applicationCategory: null, noindex: false, ...seo };
    return validateCatalogue(doc, raw.realReleases);
  };
  it("rejects prices, dates and rating or download claims", () => {
    const bad = [
      { description: "Founding Edition for only 699 NOK, a local-first productivity RPG for your Mac computer." },
      { description: "Pre-order before 1 January 2027 and turn your ambitions into quests on your Mac computer." },
      { title: "HCG LifeOS – rated 5 stars by players" },
      { description: "Over 10,000 downloads: turn your ambitions into quests and earn XP on your Mac computer." },
    ];
    for (const seo of bad) expect(withSeo(seo).ok, JSON.stringify(seo)).toBe(false);
    expect(withSeo({ description: "Turn your ambitions into quests, earn XP and level up as you finish them on your Mac." }).ok).toBe(true);
  });

  it("allows review and download as verbs, but not as claims", () => {
    expect(withSeo({ description: "Import a list and review it before it becomes quests. A free download for your Mac computer." }).ok).toBe(true);
    expect(withSeo({ description: "Loved by players: 4.8 stars from 120 reviews for this productivity app on your Mac." }).ok).toBe(false);
  });

  it("a former slug cannot be a current product slug", () => {
    const r = withSeo({ formerSlugs: ["hcg-mail"] });
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.errors.join("\n")).toMatch(/former slug "hcg-mail" is a current product slug/);
    expect(withSeo({ formerSlugs: ["hcg-life-os"] }).ok).toBe(true);
  });

  it("FAQ answers follow the same rules", () => {
    const doc = clone(raw.realProducts) as { products: { id: string; showcase?: { faq: unknown[] } }[] };
    doc.products.find((x) => x.id === "hcg-lifeos")!.showcase!.faq[0] = { id: "price", question: "How much is it?", answer: "Only 699 NOK during the Founding campaign." };
    const r = validateCatalogue(doc, raw.realReleases);
    expect(r.ok ? "" : r.errors.join("\n")).toMatch(/FAQ "price" must not state a price/);
  });
});

describe("server route coverage", () => {
  it("every top-level route of the app is known to the server, so none is answered with 404", () => {
    const app = readFileSync(join(__dirname, "..", "App.tsx"), "utf8");
    const paths = [...app.matchAll(/<Route\s+(?:index\s+)?path="([^"]+)"/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(5);
    for (const p of paths) {
      if (p === "*" || p === ":short") continue;
      expect(STOREFRONT_ROUTES, p).toContain(p.split("/")[0]);
    }
  });
});
