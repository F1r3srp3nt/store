// @vitest-environment node
/**
 * STORE-SEO-001: what search engines and link previews receive from the HCG Store server, with the real catalogue.
 * HTTP statuses, redirects, robots directives, sitemap, canonical links and structured data. Nothing here grants
 * access: private pages keep their own checks, and robots directives are only about search results.
 */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./harness";
import { CRAWLERS } from "../../src/domain/crawlers";

const INDEX = '<!doctype html><html lang="en"><head>\n<meta name="description" content="HCG Store: default." />\n<title>HCG Store</title>\n</head><body><div id="root"></div><noscript><p>Needs JavaScript.</p></noscript></body></html>';

let h: Harness;
afterEach(async () => {
  await h?.stop();
  h = undefined as unknown as Harness;
});

async function start(indexingAllowed: boolean, catalogueDir = join(__dirname, "..", "..", "catalogue"), extra: { realOffers?: boolean; env?: Record<string, string> } = {}) {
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
      HCG_STORE_OFFERS_FILE: extra.realOffers ? join(__dirname, "..", "data", "offers.json") : join(reg, "offers.json"),
      HCG_STORE_ARTIFACTS_FILE: join(reg, "artifacts.json"),
      ...extra.env,
    },
  });
  return h.anonymous();
}

const snapshotOf = (html: string) => /<div id="root">\s*(<div class="hcg-snapshot"[\s\S]*?<\/main>\s*<\/div>)\s*<\/div>/.exec(html)?.[1] ?? "";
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
    expect(ld.map((x) => x["@type"])).toEqual(["SoftwareApplication", "WebPage", "BreadcrumbList"]);
    expect(ld[0]).toMatchObject({ name: "HCG LifeOS", operatingSystem: "macOS", applicationCategory: "LifestyleApplication", url: `${h.origin}/apps/hcg-lifeos` });
    // Announced, not on sale: no Offer, price, version, availability, rating or review anywhere in the markup.
    expect(JSON.stringify(ld)).not.toMatch(/Offer|price|softwareVersion|availability|aggregateRating|review|699|999/i);

    // Without JavaScript: the page's own content (the server snapshot in #root), with each feature's status. This
    // harness loads no offers, so no price is shown; the real registry is tested below.
    const noscript = snapshotOf(html);
    expect(noscript).toContain("<h1>HCG LifeOS: Your life. Your world. Your progression.</h1>");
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
    expect(ldOf(home).map((x) => x["@type"])).toEqual(["WebSite", "Organization", "WebPage", "ItemList"]);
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
    expect(robots.split(/\n(?=User-agent: )/).find((g) => g.startsWith("User-agent: *"))).not.toMatch(/^Disallow: \/$/m);

    // sitemap.xml is an index of four sitemaps; together they list exactly the public pages.
    const index = await v.get("/sitemap.xml");
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toMatch(/application\/xml/);
    const files = [...(await index.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(h.origin, ""));
    expect(files).toEqual(["/sitemap-pages.xml", "/sitemap-products.xml", "/sitemap-categories.xml", "/sitemap-images.xml"]);
    let xml = "";
    for (const f of files.slice(0, 3)) {
      const r = await v.get(f);
      expect(r.status, f).toBe(200);
      xml += await r.text();
    }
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

/** GET with an explicit Host header (fetch cannot set one). */
function getWithHost(url: string, host: string): Promise<{ status: number; robots: string | undefined }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers: { host } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, robots: res.headers["x-robots-tag"] as string | undefined });
    });
    req.on("error", reject);
    req.end();
  });
}

describe("STORE-SEO-002: crawlable pages, sitemaps and crawler policy", () => {
  it("LifeOS without JavaScript: announced prices, availability and gate exactly as the page's price panel, nothing purchasable", async () => {
    const v = await start(true, undefined, { realOffers: true });
    const html = await (await v.get("/apps/hcg-lifeos")).text();
    const snap = snapshotOf(html);
    expect(snap).toContain('<nav class="hcg-snapshot__crumbs" aria-label="Breadcrumb"><a href="/">HCG Store</a> › <a href="/apps">Apps</a> › <a href="/apps?category=productivity">Productivity</a> › HCG LifeOS</nav>');
    expect(snap).toContain("<dt>Publisher</dt><dd>Hakmi Capital Group</dd>");
    expect(snap).toContain("<dt>Platforms</dt><dd>macOS (");
    expect(snap).toContain("<dt>Availability</dt><dd>Not released yet. Nothing can be downloaded or bought from this page yet.</dd>");
    expect(snap).toContain("<h2>Announced pricing</h2>");
    expect(snap).toMatch(/<strong>Founding Edition<\/strong>: 699 NOK, one-time purchase \(Introductory · first 30 days\)/);
    expect(snap).toMatch(/<strong>Standard Edition<\/strong>: 999 NOK, one-time purchase \(After the Founding campaign\)/);
    expect(snap).toContain("<strong>Pre-order opening soon.</strong> Pre-orders open once HCG approves the commercial launch. Nothing can be bought or charged yet.");
    expect(snap).not.toMatch(/\/buy\/|\/api\/|download\/|href="[^"]*\.(dmg|zip|pkg)"|in stock|buy now/i);
    // Structured data still states no price, offer or availability for an announced product.
    expect(JSON.stringify(ldOf(html))).not.toMatch(/Offer|price|availability|aggregateRating|review/i);
    // The generic "needs JavaScript" notice is replaced by the snapshot.
    expect(html).not.toContain("<noscript>");
  });

  it("the product's identity: publisher entity shared with the corporate site, images as ImageObject, real screenshots only", async () => {
    const v = await start(true);
    const ld = ldOf(await (await v.get("/apps/hcg-lifeos")).text());
    const app = ld.find((x) => x["@type"] === "SoftwareApplication")!;
    expect(app.publisher).toEqual({ "@type": "Organization", "@id": "https://beta.hakmicapitalgroup.com/#organization", name: "Hakmi Capital Group" });
    expect(app.image).toMatchObject({ "@type": "ImageObject", contentUrl: `${h.origin}/media/products/hcg-lifeos/banner-2000.webp`, width: 2000, height: 667 });
    const shots = app.screenshot as { contentUrl: string }[];
    expect(shots.length).toBeGreaterThan(0);
    expect(shots.every((x) => x.contentUrl.includes("/screens/"))).toBe(true);
    const page = ld.find((x) => x["@type"] === "WebPage")!;
    expect(page).toMatchObject({ "@id": `${h.origin}/apps/hcg-lifeos#webpage`, mainEntity: { "@id": `${h.origin}/apps/hcg-lifeos#software` }, isPartOf: { "@id": `${h.origin}/#website` } });
    const home = ldOf(await (await v.get("/")).text());
    expect(home.find((x) => x["@type"] === "Organization")).toEqual({
      "@context": "https://schema.org", "@type": "Organization", "@id": "https://beta.hakmicapitalgroup.com/#organization", name: "Hakmi Capital Group", alternateName: "HCG", url: "https://beta.hakmicapitalgroup.com/",
    });
  });

  it("home and browse pages carry the catalogue in their HTML: every public product, linked, and no drafts or superseded products", async () => {
    const v = await start(true);
    for (const path of ["/", "/apps"]) {
      const html = await (await v.get(path)).text();
      const snap = snapshotOf(html);
      for (const slug of ["hcg-lifeos", "hcg-mail", "hcg-executable-maker", "hcg-clarity"]) expect(snap, `${path} ${slug}`).toContain(`<a href="/apps/${slug}">`);
      expect(snap).not.toMatch(/hcg-ads|hcg-reprompter/);
      const list = ldOf(html).find((x) => x["@type"] === "ItemList") as { itemListElement: { url: string }[] };
      // The homepage also lists a few products in its own sections; its full list is the ecosystem section.
      const all = path === "/" ? snap.slice(snap.indexOf("<h2>The HCG ecosystem</h2>")) : snap;
      expect(list.itemListElement.map((i) => i.url.replace(h.origin, ""))).toEqual([...all.matchAll(/<li><a href="(\/apps\/[a-z0-9-]+)">/g)].map((m) => m[1]));
    }
  });

  it("the homepage's HTML says what the page says: the LifeOS flagship and its announced prices, then the marketplace announcement (STORE-UX-003)", async () => {
    const v = await start(true, undefined, { realOffers: true });
    const snap = snapshotOf(await (await v.get("/")).text());
    const order = ["<h1>HCG Store</h1>", "<h2>HCG LifeOS: Turn your ambitions into an adventure.</h2>", "<h2>Available now</h2>", "<h2>The next generation of software distribution</h2>", "<h2>Coming to HCG Store</h2>", "<h2>The HCG ecosystem</h2>"];
    const at = order.map((x) => snap.indexOf(x));
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(snap).toMatch(/<strong>Founding Edition<\/strong>: 699 NOK, one-time purchase \(Introductory · first 30 days\)/);
    expect(snap).toMatch(/<strong>Standard Edition<\/strong>: 999 NOK/);
    expect(snap).toContain("<strong>Pre-order opening soon.</strong>");
    expect(snap).toContain("30 full calendar days after the day pre-orders officially open");
    for (const fact of ["HCG Store remains the official destination for HCG software.", "The Collaborative Distribution Programme is coming soon.", "Developer applications are not open yet.", "The proposed distribution commission is 25%, subject to commercial and legal approval."]) expect(snap).toContain(fact);
    expect(snap).toContain('<a href="/developers">About the Collaborative Distribution Programme</a>');
    expect(snap).not.toMatch(/\/buy\/|countdown|replac\w* macOS|operating system/i);
  });

  it("/developers is a crawlable public page: its own head, a snapshot that collects nothing, and a sitemap entry", async () => {
    const v = await start(true);
    const html = await (await v.get("/developers")).text();
    expect(html).toContain("<title>HCG App Marketplace for developers · HCG Store</title>");
    const snap = snapshotOf(html);
    expect(snap).toContain("<h1>Collaborative Distribution Programme</h1>");
    expect(snap).toContain("Applications are not open yet");
    expect(snap).toContain("subject to commercial and legal approval");
    expect(snap).not.toMatch(/<form|<input|mailto:/);
    const pages = await (await v.get("/sitemap-pages.xml")).text();
    expect(pages).toContain(`<loc>${h.origin}/developers</loc>`);
  });

  it("a category has its own indexable page at the URL the Store already links to; tracking parameters do not make a new page", async () => {
    const v = await start(true);
    for (const q of ["?category=productivity", "?category=productivity&utm_source=newsletter&fbclid=x"]) {
      const html = await (await v.get(`/apps${q}`)).text();
      expect(html).toContain("<title>Productivity · Browse apps · HCG Store</title>");
      expect(html).toContain(`<link rel="canonical" href="${h.origin}/apps?category=productivity" />`);
      expect(html).not.toContain('name="robots"');
      const snap = snapshotOf(html);
      expect(snap).toContain('<a href="/apps/hcg-lifeos">');
      expect(snap).not.toContain('<a href="/apps/hcg-mail">');
    }
    // Plain /apps with tracking parameters: the same page as /apps.
    expect(await (await v.get("/apps?utm_campaign=x")).text()).toContain(`<link rel="canonical" href="${h.origin}/apps" />`);
  });

  it("search and filter results are not search-engine pages: noindex, no canonical, but they still show their results", async () => {
    const v = await start(true);
    for (const q of ["?q=mail", "?platform=windows", "?category=productivity&platform=macos", "?category=nope", "?category=unclassified"]) {
      const html = await (await v.get(`/apps${q}`)).text();
      expect(html, q).toContain('<meta name="robots" content="noindex" />');
      expect(html, q).not.toContain('rel="canonical"');
    }
    const snap = snapshotOf(await (await v.get("/apps?q=mail")).text());
    expect(snap).toContain('<a href="/apps/hcg-mail">');
    expect(snap).not.toContain('<a href="/apps/hcg-lifeos">');
  });

  it("every URL in the sitemaps answers 200, is indexable and names itself as canonical", async () => {
    const v = await start(true);
    const locs: string[] = [];
    for (const f of ["/sitemap-pages.xml", "/sitemap-products.xml", "/sitemap-categories.xml"]) {
      locs.push(...[...(await (await v.get(f)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(/&amp;/g, "&")));
    }
    expect(locs.length).toBeGreaterThan(15);
    expect(locs.some((l) => l.endsWith("/apps?category=productivity"))).toBe(true);
    expect(locs.some((l) => /category=(unclassified|analytics)/.test(l))).toBe(false); // empty or unclassified: no page
    for (const loc of locs) {
      const res = await v.get(loc);
      expect(res.status, loc).toBe(200);
      expect(res.headers.get("x-robots-tag"), loc).toBeNull();
      const html = await res.text();
      expect(html, loc).toContain(`<link rel="canonical" href="${loc.replace(/&/g, "&amp;")}" />`);
      expect(html, loc).not.toContain('name="robots"');
    }
  });

  it("image sitemap: official artwork and real screenshots of public products only", async () => {
    const v = await start(true);
    const xml = await (await v.get("/sitemap-images.xml")).text();
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(xml).toContain(`<image:loc>${h.origin}/media/products/hcg-lifeos/banner-2000.webp</image:loc>`);
    expect(xml).toMatch(/hcg-lifeos\/screens\//);
    expect(xml).not.toMatch(/hcg-ads|hcg-reprompter|concept/);
  });

  it("robots.txt: search and AI search may crawl; each AI-training crawler is disallowed by its own group", async () => {
    const v = await start(true);
    const robots = await (await v.get("/robots.txt")).text();
    for (const c of CRAWLERS) {
      const group = new RegExp(`^User-agent: ${c.token}\\nDisallow: /$`, "m");
      expect(group.test(robots), c.token).toBe(c.policy === "disallow");
    }
    expect(CRAWLERS.filter((c) => c.purpose === "training").every((c) => c.policy === "disallow")).toBe(true);
    expect(CRAWLERS.filter((c) => c.purpose !== "training").every((c) => c.policy === "allow")).toBe(true);
  });

  it("another host name for the same site (the Fly.io app address) is never indexed", async () => {
    await start(true);
    const own = new URL(h.origin).host;
    expect((await getWithHost(`${h.origin}/apps/hcg-lifeos`, own)).robots).toBeUndefined();
    const other = await getWithHost(`${h.origin}/apps/hcg-lifeos`, "hcg-store.fly.dev");
    expect(other.status).toBe(200);
    expect(other.robots).toBe("noindex, nofollow");
  });

  it("IndexNow key file only when a key is configured", async () => {
    let v = await start(true);
    expect((await v.get("/0123456789abcdef0123456789abcdef.txt")).status).toBe(404);
    await h.stop();
    v = await start(true, undefined, { env: { HCG_STORE_INDEXNOW_KEY: "0123456789abcdef0123456789abcdef" } });
    const res = await v.get("/0123456789abcdef0123456789abcdef.txt");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("0123456789abcdef0123456789abcdef");
  });

  it("private and not-found pages get no snapshot", async () => {
    const v = await start(true);
    for (const p of ["/account", "/library", "/checkout/return", "/control-center", "/release-manager", "/does-not-exist", "/apps/hcg-ads"]) {
      expect(await (await v.get(p)).text(), p).not.toContain("hcg-snapshot");
    }
  });
});
