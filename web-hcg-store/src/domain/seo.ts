/**
 * Search and social metadata for HCG Store pages (STORE-SEO-001). One pure module, used by the HCG Store server (the
 * HTML head of every page), the static build (robots.txt and sitemap.xml) and the browser app (document title), so
 * all three say the same thing.
 *
 * Facts come only from the catalogue and HCG Store's live published releases. Never ratings, reviews, download counts,
 * prices of products that are not on sale, campaign dates, or file URLs. A product that is announced but not on sale
 * has no Offer markup, because an Offer would tell search engines it can be bought.
 */
import type { Catalogue } from "./catalogue";
import { disallowedCrawlerGroups } from "./crawlers";
import type { Product } from "./schema";
import { DEVELOPERS_PAGE } from "./marketplace";
import { CATEGORIES, CATEGORY_IDS, type CategoryId } from "./taxonomy";

export const SITE_NAME = "HCG Store";
export const PUBLISHER_NAME = "Hakmi Capital Group";
/**
 * The publisher as HCG's corporate site describes itself (its own Organization markup, read 18 Dec 2026), so search
 * engines see one entity across HCG sites. Every product in HCG Store is published by HCG today; a future third-party
 * marketplace would give each product its own publisher here.
 */
export const PUBLISHER = { name: PUBLISHER_NAME, alternateName: "HCG", url: "https://beta.hakmicapitalgroup.com/" } as const;
const ORG_ID = `${PUBLISHER.url}#organization`;
const publisherRef = { "@type": "Organization", "@id": ORG_ID, name: PUBLISHER_NAME };
export const SITE_LANGUAGE = "en";
export const DEFAULT_DESCRIPTION = "HCG Store: applications and developer tools from Hakmi Capital Group.";

/** A release HCG Store currently delivers (from its own publication records). */
export interface LiveRelease {
  version: string;
  channel: string;
  files: { platform: string; architectures: string[]; minimumOs: string | null }[];
}

export interface SeoImage {
  /** Path relative to the site root, e.g. "media/products/x/og-1200x630.jpg". */
  src: string;
  width: number | null;
  height: number | null;
  alt: string;
  type: string | null;
}

export interface PageSeo {
  /** The complete document title. */
  title: string;
  /** Title for social previews (no site suffix). */
  socialTitle: string;
  description: string;
  /** Canonical path, e.g. "/apps/hcg-lifeos". */
  path: string;
  image: SeoImage | null;
  noindex: boolean;
  jsonLd: Record<string, unknown>[];
}

/**
 * An offer HCG Store's server says is open now (HCG Payments' decision): the only case in which product markup states
 * a price. Announced prices are never an Offer. Not produced on `main`, where payments are off.
 */
export interface OpenOffer {
  price: string;
  priceCurrency: string;
  availability: "InStock" | "PreOrder";
}

/**
 * First path segments that are never search results: accounts, purchases, administration, sign-in and machine APIs.
 * Robots directives are not access control: every one of these paths keeps its own authentication on the server.
 */
export const PRIVATE_SEGMENTS = [
  "account", "library", "checkout", "release-manager", "control-center", "control", "admin", "api", "auth", "repo-api",
  "publishing", "publishing-upload", "publishing-download", "test-checkout", "sileo", "buy", "purchase", "purchases", "interest",
];

/** Paths a crawler should not fetch at all (machine endpoints, sign-in flows, administration). */
export const ROBOTS_DISALLOW = ["/api/", "/auth/", "/repo-api/", "/publishing", "/test-checkout", "/control-center", "/release-manager"];

/** The storefront's own top-level routes (src/App.tsx). Anything else at the top level is a short link or not found. */
export const STOREFRONT_ROUTES = ["", "apps", "getting-started", "developers", "account", "library", "release-manager", "checkout", "control-center"];

export function firstSegment(path: string): string {
  return path.replace(/^\/+/, "").split("/")[0]!.toLowerCase();
}

export function isPrivatePath(path: string): boolean {
  return PRIVATE_SEGMENTS.includes(firstSegment(path));
}

const OS_NAMES: Record<string, string> = { windows: "Windows", macos: "macOS", linux: "Linux", ios: "iOS", ipados: "iPadOS", android: "Android", web: "Web" };

const CATEGORY_TO_SCHEMA: Record<string, string> = {
  communication: "CommunicationApplication",
  "developer-tools": "DeveloperApplication",
  infrastructure: "DeveloperApplication",
  security: "SecurityApplication",
  "trading-markets": "FinanceApplication",
  "news-media": "ReferenceApplication",
};

const IMAGE_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" };
const typeOf = (src: string) => IMAGE_TYPES[src.split(".").pop()?.toLowerCase() ?? ""] ?? null;

/** A product that has a public page: listed, not a draft, not superseded. */
export function isPublicProduct(p: Product): boolean {
  return p.visibility !== "draft" && !p.supersededBy;
}

export function findPublicProduct(catalogue: Catalogue, slug: string): Product | null {
  return catalogue.products.find((p) => p.slug === slug && isPublicProduct(p)) ?? null;
}

/** The product a short path such as "/lifeos" stands for. */
export function shortLinkTarget(catalogue: Catalogue, short: string): Product | null {
  const s = short.toLowerCase();
  return catalogue.products.find((p) => p.visibility !== "draft" && p.showcase?.social.shortPath === s) ?? null;
}

/** The product that used to live at /apps/<slug> (catalogue seo.formerSlugs). */
export function formerSlugTarget(catalogue: Catalogue, slug: string): Product | null {
  return catalogue.products.find((p) => p.visibility !== "draft" && p.seo?.formerSlugs.includes(slug)) ?? null;
}

function osList(live: LiveRelease[]): string[] {
  return [
    ...new Set(
      live.flatMap((r) =>
        r.files.map((f) => `${OS_NAMES[f.platform] ?? f.platform}${f.architectures.length ? ` (${[...new Set(f.architectures)].join(", ")})` : ""}`),
      ),
    ),
  ];
}

const statusLabel = (live: LiveRelease[]) =>
  `${live.every((r) => r.channel === "beta") ? "Public Beta" : "Version"} ${[...new Set(live.map((r) => r.version))].join(" / ")}`;

/** Title, description, image and structured data of a product page. Null when the product has no public page. */
export function productSeo(opts: { catalogue: Catalogue; slug: string; origin: string; live: LiveRelease[]; offer?: OpenOffer | null }): PageSeo | null {
  const product = findPublicProduct(opts.catalogue, opts.slug);
  if (!product) return null;
  const { origin, live } = opts;
  const path = `/apps/${product.slug}`;
  const url = `${origin}${path}`;
  const release = live[0] ?? null;
  const free = product.editions.some((e) => e.pricingModel === "free");
  const landing = release ? product.landing : null;
  const showcase = release ? null : product.showcase;
  const seo = product.seo;
  const oses = osList(live);

  let socialTitle = product.name;
  let description = product.summary;
  if (landing && release) {
    socialTitle = `${product.name}: ${landing.headline.replace(/\.$/, "")}`;
    description = `${landing.tagline} ${statusLabel(live)} for ${oses.join(" and ")}${free ? ". Free download, no account required." : "."}`.replace(/\s+/g, " ");
  } else if (showcase) {
    socialTitle = showcase.social.title;
    description = showcase.social.description;
  }
  const title = seo?.title ?? `${socialTitle} · ${SITE_NAME}`;
  if (seo?.title) socialTitle = seo.title;
  if (seo?.description) description = seo.description;

  let image: SeoImage | null = null;
  if (seo?.image) image = { ...seo.image, type: typeOf(seo.image.src) };
  else if (landing?.ogImage) image = { src: landing.ogImage, width: 1200, height: 630, alt: `${product.name} by ${PUBLISHER_NAME}`, type: typeOf(landing.ogImage) };
  else if (product.artwork.cover) {
    const c = product.artwork.cover;
    image = { src: c.src, width: c.width, height: c.height, alt: c.alt || `${product.name} by ${PUBLISHER_NAME}`, type: typeOf(c.src) };
  }

  const jsonLd: Record<string, unknown>[] = [];
  const appId = `${url}#software`;
  // SoftwareApplication only for a product HCG delivers or has announced, never for an idea or a concept.
  if (release || showcase) {
    const announcedOs = [...new Set(product.platforms.map((p) => OS_NAMES[p.platform] ?? p.platform))];
    const related = seo?.related ?? [];
    const screenshots = product.media.filter((m) => m.kind === "screenshot").slice(0, 8).map((m) => imageObject(origin, m));
    // Free and delivered: an Offer at 0. Paid: only an offer HCG Store's server says is open now (HCG Payments'
    // decision). Announced prices are shown on the page as announced, never as an Offer.
    const free0 = release && free ? { "@type": "Offer", price: "0", priceCurrency: "NOK", availability: "https://schema.org/InStock", url } : null;
    const paid = opts.offer ? { "@type": "Offer", price: opts.offer.price, priceCurrency: opts.offer.priceCurrency, availability: `https://schema.org/${opts.offer.availability}`, url } : null;
    const offer = paid ?? free0;
    jsonLd.push({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      "@id": appId,
      name: product.name,
      description: landing?.tagline ?? showcase?.description ?? product.summary,
      url,
      applicationCategory: seo?.applicationCategory ?? CATEGORY_TO_SCHEMA[product.category] ?? "BusinessApplication",
      operatingSystem: release ? oses.join(", ") : announcedOs.join(", "),
      ...(release ? { softwareVersion: [...new Set(live.map((r) => r.version))].join(", ") } : {}),
      ...(product.requirements.length ? { softwareRequirements: product.requirements.join("; ") } : {}),
      ...(image ? { image: imageObject(origin, image) } : {}),
      ...(screenshots.length ? { screenshot: screenshots } : {}),
      inLanguage: SITE_LANGUAGE,
      ...(offer ? { offers: offer } : {}),
      publisher: publisherRef,
      ...(related.some((r) => r.kind === "corporate") ? { sameAs: related.filter((r) => r.kind === "corporate").map((r) => r.url) } : {}),
      ...(related.some((r) => r.kind === "news")
        ? { subjectOf: related.filter((r) => r.kind === "news").map((r) => ({ "@type": "NewsArticle", headline: r.title, url: r.url, publisher: publisherRef })) }
        : {}),
    });
  }
  jsonLd.push(
    webPage({ origin, path, name: title, description, ...(release || showcase ? { mainEntity: appId } : {}), ...(image ? { image: imageObject(origin, image) } : {}) }),
    breadcrumbs(origin, [["Apps", "/apps"], [CATEGORIES[product.category].label, categoryPath(product.category)], [product.name, path]]),
  );

  return { title, socialTitle, description, path, image, noindex: seo?.noindex ?? false, jsonLd };
}

// ---- structured-data building blocks ----

type Ld = Record<string, unknown>;

function imageObject(origin: string, img: { src: string; width: number | null; height: number | null; alt: string }): Ld {
  return {
    "@type": "ImageObject",
    contentUrl: `${origin}/${img.src}`,
    ...(img.width && img.height ? { width: img.width, height: img.height } : {}),
    ...(img.alt ? { caption: img.alt } : {}),
  };
}

function breadcrumbs(origin: string, trail: [string, string][]): Ld {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [[SITE_NAME, "/"] as [string, string], ...trail].map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${origin}${path}` })),
  };
}

function webPage(o: { origin: string; path: string; name: string; description: string; mainEntity?: string; image?: Ld; type?: string }): Ld {
  return {
    "@context": "https://schema.org",
    "@type": o.type ?? "WebPage",
    "@id": `${o.origin}${o.path}#webpage`,
    url: `${o.origin}${o.path}`,
    name: o.name,
    description: o.description,
    inLanguage: SITE_LANGUAGE,
    isPartOf: { "@id": `${o.origin}/#website` },
    ...(o.mainEntity ? { mainEntity: { "@id": o.mainEntity } } : {}),
    ...(o.image ? { primaryImageOfPage: o.image } : {}),
  };
}

function itemList(origin: string, name: string, products: Product[]): Ld {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name,
    numberOfItems: products.length,
    itemListElement: products.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: `${origin}/apps/${p.slug}`, name: p.name })),
  };
}

const websiteLd = (origin: string): Ld => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${origin}/#website`,
  name: SITE_NAME,
  url: `${origin}/`,
  inLanguage: SITE_LANGUAGE,
  publisher: publisherRef,
  // The catalogue search the page offers (/apps?q=), so search engines know where it is.
  potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${origin}/apps?q={search_term_string}` }, "query-input": "required name=search_term_string" },
});

const organizationLd = (): Ld => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": ORG_ID,
  name: PUBLISHER.name,
  alternateName: PUBLISHER.alternateName,
  url: PUBLISHER.url,
});

// ---- store pages: home, browse, categories ----

/** Listed products in the order the browse page shows them with no filter (released first, then by name). */
export function publicProducts(catalogue: Catalogue, liveProductIds: string[] = []): Product[] {
  const released = new Set([...liveProductIds, ...catalogue.products.filter((p) => p.currentReleaseId).map((p) => p.id)]);
  return catalogue.products
    .filter((p) => isPublicProduct(p) && !p.seo?.noindex)
    .sort((a, b) => Number(released.has(b.id)) - Number(released.has(a.id)) || a.name.localeCompare(b.name, "en"));
}

/** A category's own page: /apps?category=<id>, the URL every category link in HCG Store already uses. */
export const categoryPath = (c: CategoryId) => `/apps?category=${c}`;

/** Categories with at least one public product (an empty category has no page worth indexing). */
export function populatedCategories(catalogue: Catalogue): CategoryId[] {
  const used = new Set(publicProducts(catalogue).map((p) => p.category));
  return CATEGORY_IDS.filter((c) => c !== "unclassified" && used.has(c));
}

/** Query parameters that only say where a visitor came from. They never make a different page. */
export const TRACKING_PARAMS = /^(utm_[a-z]+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|mc_cid|mc_eid|igshid|ttclid|twclid|li_fat_id|ref|ref_src|_ga|_gl)$/i;

/**
 * What /apps is for a query string: the plain list, a category's page (only `category`, valid, plus tracking
 * parameters), or a search or filter result. Search and filter results are not search-engine pages of their own
 * (Google advises keeping internal search results out of its index), so they are noindex and have no canonical.
 */
export function appsPageKind(params: URLSearchParams): { kind: "all" } | { kind: "category"; category: CategoryId } | { kind: "filtered" } {
  const keys = [...params.keys()].filter((k) => !TRACKING_PARAMS.test(k));
  if (keys.length === 0) return { kind: "all" };
  const c = params.get("category");
  if (keys.length === 1 && keys[0] === "category" && params.getAll("category").length === 1 && c && (CATEGORY_IDS as readonly string[]).includes(c) && c !== "unclassified") {
    return { kind: "category", category: c as CategoryId };
  }
  return { kind: "filtered" };
}

const BROWSE_DESCRIPTION = "Search and filter HCG applications and developer tools by platform, category and release availability.";

/** Title and description of /apps for a query string (shared by the server and the browser page). */
export function appsPageMeta(params: URLSearchParams): { title: string; description: string; noindex: boolean; path: string; category: CategoryId | null } {
  const k = appsPageKind(params);
  if (k.kind === "category") {
    const { label, description } = CATEGORIES[k.category];
    return { title: `${label} · Browse apps`, description: `${description} ${label} applications from HCG in HCG Store, each shown with its real status.`, noindex: false, path: categoryPath(k.category), category: k.category };
  }
  return { title: "Browse apps", description: BROWSE_DESCRIPTION, noindex: k.kind === "filtered", path: "/apps", category: null };
}

/** Site pages with a fixed description (they match each page's own PageMeta). */
const SITE_PAGES: Record<string, { title: string; description: string }> = {
  "/": { title: SITE_NAME, description: DEFAULT_DESCRIPTION },
  "/apps": { title: "Browse apps", description: BROWSE_DESCRIPTION },
  "/getting-started": { title: "Getting started", description: "How access and downloads work in HCG Store, how to verify a file, and platform-specific installation notes." },
  "/developers": DEVELOPERS_PAGE,
};

export function sitePageSeo(path: string, origin: string, opts: { catalogue?: Catalogue; search?: string; liveProductIds?: string[] } = {}): PageSeo | null {
  const page = SITE_PAGES[path];
  if (!page) return null;
  const full = (t: string) => (t === SITE_NAME ? SITE_NAME : `${t} · ${SITE_NAME}`);
  const products = opts.catalogue ? publicProducts(opts.catalogue, opts.liveProductIds) : [];
  if (path === "/apps" && opts.catalogue) {
    const m = appsPageMeta(new URLSearchParams(opts.search ?? ""));
    const listed = m.category ? products.filter((p) => p.category === m.category) : products;
    const jsonLd = m.noindex
      ? []
      : [
          webPage({ origin, path: m.path, name: full(m.title), description: m.description, type: "CollectionPage" }),
          itemList(origin, m.category ? CATEGORIES[m.category].label : "HCG Store apps", listed),
          breadcrumbs(origin, m.category ? [["Apps", "/apps"], [CATEGORIES[m.category].label, m.path]] : [["Apps", "/apps"]]),
        ];
    return { title: full(m.title), socialTitle: m.title, description: m.description, path: m.path, image: null, noindex: m.noindex, jsonLd };
  }
  const jsonLd: Ld[] =
    path === "/"
      ? [websiteLd(origin), organizationLd(), webPage({ origin, path, name: SITE_NAME, description: page.description }), ...(products.length ? [itemList(origin, "All products", products)] : [])]
      : [webPage({ origin, path, name: full(page.title), description: page.description }), breadcrumbs(origin, [[page.title, path]])];
  return { title: full(page.title), socialTitle: page.title, description: page.description, path, image: null, noindex: false, jsonLd };
}

/** A product's release history page (/apps/<slug>/releases), with the same title as the page's own PageMeta. */
export function releasesPageSeo(catalogue: Catalogue, slug: string, origin: string): PageSeo | null {
  const product = findPublicProduct(catalogue, slug);
  if (!product) return null;
  const path = `/apps/${product.slug}/releases`;
  const title = `${product.name} release history · ${SITE_NAME}`;
  const description = `Versioned release information for ${product.name}.`;
  return {
    title,
    socialTitle: `${product.name} release history`,
    description,
    path,
    image: null,
    noindex: product.seo?.noindex ?? false,
    jsonLd: [webPage({ origin, path, name: title, description }), breadcrumbs(origin, [["Apps", "/apps"], [product.name, `/apps/${product.slug}`], ["Release history", path]])],
  };
}

// ---- sitemaps ----

/**
 * Public paths for sitemap.xml: the store pages and every public product page (not drafts, superseded products or
 * products marked noindex). A release history page is listed only when the product has a release to show.
 */
export function sitemapPaths(catalogue: Catalogue, liveProductIds: string[] = []): string[] {
  const s = sitemapSections(catalogue, liveProductIds);
  return [...s.pages, ...s.categories, ...s.products];
}

export interface SitemapSections {
  pages: string[];
  products: string[];
  categories: string[];
  /** Product page → its public, official images (artwork and real screenshots; never concepts or files). */
  images: { path: string; images: { src: string; caption: string }[] }[];
}

/** What each sitemap lists. Recomputed from the live catalogue and publications on every request, so it follows them. */
export function sitemapSections(catalogue: Catalogue, liveProductIds: string[] = []): SitemapSections {
  const withReleases = new Set([...catalogue.releases.map((r) => r.productId), ...liveProductIds]);
  const products = publicProducts(catalogue, liveProductIds);
  return {
    pages: ["/", "/apps", "/getting-started", "/developers"],
    categories: populatedCategories(catalogue).map(categoryPath),
    products: products.flatMap((p) => [`/apps/${p.slug}`, ...(withReleases.has(p.id) ? [`/apps/${p.slug}/releases`] : [])]),
    images: products
      .map((p) => ({ path: `/apps/${p.slug}`, images: productImages(p) }))
      .filter((x) => x.images.length > 0),
  };
}

function productImages(p: Product): { src: string; caption: string }[] {
  const out: { src: string; caption: string }[] = [];
  const add = (src: string | null | undefined, caption: string) => {
    if (src && !out.some((x) => x.src === src)) out.push({ src, caption });
  };
  if (p.artwork.cover && p.artwork.cover.kind !== "concept") add(p.artwork.cover.src, p.artwork.cover.alt || `${p.name} by ${PUBLISHER_NAME}`);
  if (p.artwork.icon && p.artwork.icon.kind !== "concept") add(p.artwork.icon.src, `${p.name} icon`);
  for (const m of p.media) if (m.kind === "screenshot") add(m.src, m.alt);
  return out.slice(0, 50);
}

export const SITEMAP_FILES = ["sitemap-pages.xml", "sitemap-products.xml", "sitemap-categories.xml", "sitemap-images.xml"] as const;
export type SitemapFile = (typeof SITEMAP_FILES)[number];

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** No <lastmod>: HCG Store records no trustworthy page-modification date, and an invented one would mislead. */
export function sitemapXml(origin: string, paths: string[]): string {
  const urls = paths.map((p) => `  <url><loc>${xmlEsc(`${origin}${p}`)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function sitemapIndexXml(origin: string): string {
  const items = SITEMAP_FILES.map((f) => `  <sitemap><loc>${xmlEsc(`${origin}/${f}`)}</loc></sitemap>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</sitemapindex>\n`;
}

export function imageSitemapXml(origin: string, entries: SitemapSections["images"]): string {
  const urls = entries
    .map((e) => [`  <url>`, `    <loc>${xmlEsc(`${origin}${e.path}`)}</loc>`, ...e.images.map((i) => `    <image:image><image:loc>${xmlEsc(`${origin}/${i.src}`)}</image:loc></image:image>`), `  </url>`].join("\n"))
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls}\n</urlset>\n`;
}

/** The body of one sitemap file (or the index for "sitemap.xml"). Null for any other name. */
export function sitemapFile(name: string, origin: string, catalogue: Catalogue, liveProductIds: string[] = []): string | null {
  if (name === "sitemap.xml") return sitemapIndexXml(origin);
  const s = sitemapSections(catalogue, liveProductIds);
  switch (name as SitemapFile) {
    case "sitemap-pages.xml": return sitemapXml(origin, s.pages);
    case "sitemap-products.xml": return sitemapXml(origin, s.products);
    case "sitemap-categories.xml": return sitemapXml(origin, s.categories);
    case "sitemap-images.xml": return imageSitemapXml(origin, s.images);
    default: return null;
  }
}

/**
 * robots.txt. Non-indexable builds disallow everything. Production: search and attributed AI search may crawl the
 * public pages; machine and admin paths are not crawled; AI-training crawlers are disallowed (src/domain/crawlers.ts).
 */
export function robotsTxt(indexingAllowed: boolean, origin: string | null): string {
  if (!indexingAllowed || !origin) return "# Non-production build: indexing disabled.\nUser-agent: *\nDisallow: /\n";
  return [
    "# HCG Store. Account, checkout and download pages also send noindex; access control is enforced by the server.",
    "# Search engines and AI search that links back may crawl public pages. AI-training crawlers may not.",
    "User-agent: *",
    "Allow: /",
    ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
    "",
    ...disallowedCrawlerGroups(),
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** JSON inside <script>: no "</" sequence can close the element. */
const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** <head> tags for a page. Canonical only when the build may be indexed, robots noindex otherwise or when asked. */
export function headTags(seo: PageSeo, opts: { origin: string; indexingAllowed: boolean }): string {
  const url = `${opts.origin}${seo.path}`;
  const image = seo.image ? `${opts.origin}/${seo.image.src}` : null;
  const tags = [
    `<title>${esc(seo.title)}</title>`,
    `<meta name="description" content="${esc(seo.description)}" />`,
    ...(opts.indexingAllowed && !seo.noindex ? [`<link rel="canonical" href="${esc(url)}" />`] : []),
    ...(opts.indexingAllowed && seo.noindex ? [`<meta name="robots" content="noindex" />`] : []),
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:locale" content="en_GB" />`,
    `<meta property="og:title" content="${esc(seo.socialTitle)}" />`,
    `<meta property="og:description" content="${esc(seo.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
  ];
  if (image && seo.image) {
    tags.push(`<meta property="og:image" content="${esc(image)}" />`);
    if (seo.image.type) tags.push(`<meta property="og:image:type" content="${seo.image.type}" />`);
    if (seo.image.width && seo.image.height) {
      tags.push(`<meta property="og:image:width" content="${seo.image.width}" />`, `<meta property="og:image:height" content="${seo.image.height}" />`);
    }
    tags.push(`<meta property="og:image:alt" content="${esc(seo.image.alt)}" />`);
  }
  tags.push(
    `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${esc(seo.socialTitle)}" />`,
    `<meta name="twitter:description" content="${esc(seo.description)}" />`,
    ...(image && seo.image ? [`<meta name="twitter:image" content="${esc(image)}" />`, `<meta name="twitter:image:alt" content="${esc(seo.image.alt)}" />`] : []),
  );
  for (const data of seo.jsonLd) tags.push(`<script type="application/ld+json">${jsonForScript(data)}</script>`);
  return tags.join("\n    ");
}

const FEATURE_STATUS_TEXT: Record<string, string> = {
  available: "Available",
  "in-qualification": "In the release candidate",
  "in-development": "In development",
  planned: "Planned",
  "separate-product": "Separate product",
};

/**
 * Plain HTML of a product page's main content, for visitors and crawlers that do not run JavaScript. It repeats what
 * the page itself shows, with each feature's status, and adds nothing.
 */
export function productNoscript(product: Product, hasRelease: boolean): string {
  const p = (s: string) => `<p>${esc(s)}</p>`;
  const feature = (f: { title: string; status: string; text: string }) =>
    `<li><strong>${esc(f.title)}</strong> (${FEATURE_STATUS_TEXT[f.status] ?? f.status}): ${esc(f.text)}</li>`;
  const sc = hasRelease ? null : product.showcase;
  // The same <h1> as the rendered page: a showcase leads with its headline (the name is part of it for screen readers).
  const parts = [sc ? `<h1>${esc(product.name)}: ${esc(sc.headline)}</h1>` : `<h1>${esc(product.name)}</h1>`];
  if (sc) {
    parts.push(p(sc.description), `<p><strong>${esc(sc.stage.label)}.</strong> ${esc(sc.stage.text)}</p>`);
    for (const c of sc.chapters) {
      parts.push(`<h2>${esc(c.title)}</h2>`, p(c.text));
      const feats = sc.features.filter((f) => f.chapter === c.id);
      if (feats.length) parts.push("<ul>", ...feats.map(feature), "</ul>");
    }
    const loose = sc.features.filter((f) => !f.chapter || !sc.chapters.some((c) => c.id === f.chapter));
    if (loose.length) parts.push("<h2>Features</h2><ul>", ...loose.map(feature), "</ul>");
    if (sc.themes.length) parts.push("<h2>Themes</h2><ul>", ...sc.themes.map((t) => `<li><strong>${esc(t.name)}</strong>: ${esc(t.text)}</li>`), "</ul>");
    for (const ch of sc.characters) parts.push(`<h2>${esc(ch.name)}: ${esc(ch.role)}</h2>`, p(ch.text));
    parts.push("<h2>Platform</h2>", p(sc.platform.statement));
    if (sc.roadmap?.items.length) {
      parts.push(`<h2>${esc(sc.roadmap.headline)}</h2>`, p(sc.roadmap.text), "<ul>", ...sc.roadmap.items.map((r) => `<li><strong>${esc(r.title)}</strong> (${esc(r.label)}): ${esc(r.text)}</li>`), "</ul>");
    }
    if (sc.faq.length) parts.push("<h2>Frequently asked questions</h2>", ...sc.faq.flatMap((q) => [`<h3>${esc(q.question)}</h3>`, p(q.answer)]));
  } else {
    parts.push(...product.description.map(p));
    if (product.requirements.length) parts.push("<h2>Requirements</h2><ul>", ...product.requirements.map((r) => `<li>${esc(r)}</li>`), "</ul>");
  }
  parts.push('<p><a href="/apps">Browse all HCG apps</a></p>');
  return parts.join("\n        ");
}
