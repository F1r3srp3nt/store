// @vitest-environment node
/**
 * STORE-SEO-001: what search engines and link previews receive from the HCG Store server, with the real catalogue.
 * HTTP statuses, redirects, robots directives, sitemap, canonical links and structured data. Nothing here grants
 * access: private pages keep their own checks, and robots directives are only about search results.
 */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./harness";

const INDEX = '<!doctype html><html lang="en"><head>\n<meta name="description" content="HCG Store: default." />\n<title>HCG Store</title>\n</head><body><div id="root"></div><noscript><p>Needs JavaScript.</p></noscript></body></html>';

let h: Harness;
afterEach(async () => {
  await h?.stop();
  h = undefined as unknown as Harness;
});

async function start(indexingAllowed: boolean, catalogueDir = join(__dirname, "..", "..", "catalogue")) {
  const site = mkdtempSync(join(tmpdir(), "hcg-seo-site-"));
  writeFileSync(join(site, "index.html"), INDEX);
  writeFileSync(join(site, "hcg-build.json"), JSON.stringify({ indexingAllowed }));
  if (!indexingAllowed) writeFileSync(join(site, "_headers"), "/*\n  X-Robots-Tag: noindex, nofollow\n");
  const reg = mkdtempSync(join(tmpdir(), "hcg-seo-registry-"));
  writeFileSync(join(reg, "offers.json"), JSON.stringify({ offers: [] }));
  writeFileSync(join(reg, "artifacts.json"), JSON.stringify({ artifacts: [] }));
  h = await startHarness({
    env: {
      HCG_CATALOGUE_DIR: catalogueDir,
      HCG_STORE_STATIC_DIR: site,
      HCG_STORE_PAYMENT_PROVIDER: "none",
      HCG_STORE_OFFERS_FILE: join(reg, "offers.json"),
      HCG_STORE_ARTIFACTS_FILE: join(reg, "artifacts.json"),
    },
  });
  return h.anonymous();
}

const ldOf = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as Record<string, unknown>);

describe("indexable production build", () => {
  it("LifeOS: catalogue SEO title and description, canonical, social image size, and no Offer while announced", async () => {
    const v = await start(true);
    const res = await v.get("/apps/hcg-lifeos");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBeNull();
    const html = await res.text();
    expect(html).toContain("<title>HCG LifeOS – Gamify Your Life | RPG Productivity for Mac</title>");
    expect(html).toContain('<meta name="description" content="Turn your ambitions into quests, earn XP and level up as you finish them. HCG LifeOS is a local-first productivity RPG for Mac, preparing for release." />');
    expect(html).toContain(`<link rel="canonical" href="${h.origin}/apps/hcg-lifeos" />`);
    expect(html).not.toContain('name="robots"');
    expect(html).toContain('<meta property="og:title" content="HCG LifeOS – Gamify Your Life | RPG Productivity for Mac" />');
    expect(html).toContain(`<meta property="og:image" content="${h.origin}/media/products/hcg-lifeos/banner-2000.webp" />`);
    expect(html).toContain('<meta property="og:image:width" content="2000" />');
    expect(html).toContain('<meta property="og:image:type" content="image/webp" />');
    expect(html).not.toContain("HCG Store: default.");

    const ld = ldOf(html);
    expect(ld.map((x) => x["@type"])).toEqual(["SoftwareApplication", "BreadcrumbList"]);
    expect(ld[0]).toMatchObject({ name: "HCG LifeOS", operatingSystem: "macOS", applicationCategory: "LifestyleApplication", url: `${h.origin}/apps/hcg-lifeos` });
    // Announced, not on sale: no Offer, price, version, availability, rating or review anywhere in the markup.
    expect(JSON.stringify(ld)).not.toMatch(/Offer|price|softwareVersion|availability|aggregateRating|review|699|999/i);

    // Without JavaScript: the page's own content, with each feature's status, and no price or purchase claim.
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)![1]!;
    expect(noscript).toContain("<h1>HCG LifeOS</h1>");
    expect(noscript).toContain("Preparing for commercial release.");
    expect(noscript).toContain("(In the release candidate)");
    expect(noscript).toContain("Sync, when you want it</strong> (Planned)");
    expect(noscript).not.toMatch(/NOK|kr\b|buy now|in stock/i);
    // Themes, the companion and the FAQ are crawlable too.
    expect(noscript).toContain("<strong>Executive Mode</strong>");
    expect(noscript).toContain("<h2>PIP: Your companion in LifeOS</h2>");
    expect(noscript).toContain("<h3>Does LifeOS use AI?</h3>");
  });

  it("home page carries WebSite and Organization data; store pages have their own canonical", async () => {
    const v = await start(true);
    const home = await (await v.get("/")).text();
    expect(home).toContain(`<link rel="canonical" href="${h.origin}/" />`);
    expect(ldOf(home).map((x) => x["@type"])).toEqual(["WebSite", "Organization"]);
    const apps = await (await v.get("/apps")).text();
    expect(apps).toContain("<title>Browse apps · HCG Store</title>");
    expect(apps).toContain(`<link rel="canonical" href="${h.origin}/apps" />`);
  });

  it("unknown pages and draft products answer 404 with noindex; the app still renders its own not-found page", async () => {
    const v = await start(true);
    for (const p of ["/does-not-exist", "/apps/hcg-ads", "/apps/no-such-app", "/apps/hcg-lifeos/nope", "/checkout"]) {
      const res = await v.get(p);
      expect(res.status, p).toBe(404);
      expect(res.headers.get("x-robots-tag"), p).toBe("noindex, nofollow");
      expect(await res.text(), p).toContain('<div id="root">');
    }
    for (const p of ["/apps/hcg-mail/releases", "/account", "/library", "/checkout/return", "/control-center/overview", "/getting-started"]) {
      expect((await v.get(p)).status, p).toBe(200);
    }
  });

  it("a superseded product's page stays reachable but is not indexed", async () => {
    const v = await start(true);
    const res = await v.get("/apps/hcg-reprompter");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("short links and trailing slashes redirect permanently to the one product URL, and never off the site", async () => {
    const v = await start(true);
    const short = await v.get("/lifeos?ref=x", { redirect: "manual" });
    expect(short.status).toBe(301);
    expect(short.headers.get("location")).toBe("/apps/hcg-lifeos?ref=x");
    expect((await v.get("/LifeOS", { redirect: "manual" })).headers.get("location")).toBe("/apps/hcg-lifeos");
    const slash = await v.get("/apps/hcg-lifeos/", { redirect: "manual" });
    expect(slash.status).toBe(301);
    expect(slash.headers.get("location")).toBe("/apps/hcg-lifeos");
    // An encoded "//host/" stays a path on this site (the Location header is never protocol-relative).
    const evil = await v.get("/%2F%2Fevil.example/", { redirect: "manual" });
    expect(evil.status).toBe(301);
    expect(evil.headers.get("location")).toBe("/%2F%2Fevil.example");
    expect((await v.get("/a/%0d%0aSet-Cookie:x=1/", { redirect: "manual" })).headers.get("set-cookie")).toBeNull();
  });

  it("a renamed product's old URLs move permanently to the new ones (catalogue seo.formerSlugs)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hcg-seo-catalogue-"));
    cpSync(join(__dirname, "..", "..", "catalogue"), dir, { recursive: true });
    const doc = JSON.parse(readFileSync(join(dir, "products.json"), "utf8")) as { products: Record<string, unknown>[] };
    const mail = doc.products.find((p) => p.id === "hcg-mail")!;
    mail.seo = { formerSlugs: ["hcg-mailer"] };
    writeFileSync(join(dir, "products.json"), JSON.stringify(doc));
    const v = await start(true, dir);
    const page = await v.get("/apps/hcg-mailer?x=1", { redirect: "manual" });
    expect(page.status).toBe(301);
    expect(page.headers.get("location")).toBe("/apps/hcg-mail?x=1");
    expect((await v.get("/apps/hcg-mailer/releases", { redirect: "manual" })).headers.get("location")).toBe("/apps/hcg-mail/releases");
    expect((await v.get("/apps/hcg-mailer/other", { redirect: "manual" })).status).toBe(404);
  });

  it("private pages and APIs always send noindex", async () => {
    const v = await start(true);
    for (const p of ["/account", "/library", "/checkout/return", "/control-center", "/release-manager", "/api/v1/health", "/auth/no-such-step"]) {
      expect((await v.get(p, { redirect: "manual" })).headers.get("x-robots-tag"), p).toBe("noindex, nofollow");
    }
  });

  it("robots.txt and sitemap.xml: public product pages only, no drafts, superseded products, private paths or dates", async () => {
    const v = await start(true);
    const robots = await (await v.get("/robots.txt")).text();
    expect(robots).toContain("Allow: /");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Disallow: /auth/");
    expect(robots).toContain(`Sitemap: ${h.origin}/sitemap.xml`);
    expect(robots).not.toMatch(/^Disallow: \/$/m);

    const res = await v.get("/sitemap.xml");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/xml/);
    const xml = await res.text();
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(h.origin, ""));
    expect(locs).toContain("/");
    expect(locs).toContain("/apps/hcg-lifeos");
    expect(locs).toContain("/apps/hcg-mail");
    expect(locs).toContain("/apps/hcg-mail/releases");
    expect(locs).not.toContain("/apps/hcg-lifeos/releases");
    expect(locs).not.toContain("/apps/hcg-ads");
    expect(locs).not.toContain("/apps/hcg-reprompter");
    expect(locs.some((l) => /account|library|checkout|control|api|auth/.test(l))).toBe(false);
    expect(xml).not.toContain("<lastmod>");
  });
});

describe("non-indexable build (today's production)", () => {
  it("keeps everything noindex: no canonical, robots disallows all, no sitemap", async () => {
    const v = await start(false);
    const res = await v.get("/apps/hcg-lifeos");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await res.text()).not.toContain('rel="canonical"');
    expect(await (await v.get("/robots.txt")).text()).toMatch(/^Disallow: \/$/m);
    expect((await v.get("/sitemap.xml")).status).toBe(404);
  });
});
