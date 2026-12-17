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
import type { Product } from "./schema";

export const SITE_NAME = "HCG Store";
export const PUBLISHER_NAME = "Hakmi Capital Group";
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
export const STOREFRONT_ROUTES = ["", "apps", "getting-started", "account", "library", "release-manager", "checkout", "control-center"];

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
export function productSeo(opts: { catalogue: Catalogue; slug: string; origin: string; live: LiveRelease[] }): PageSeo | null {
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

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${origin}/` },
      { "@type": "ListItem", position: 2, name: "Apps", item: `${origin}/apps` },
      { "@type": "ListItem", position: 3, name: product.name, item: url },
    ],
  };
  const jsonLd: Record<string, unknown>[] = [];
  // SoftwareApplication only for a product HCG delivers or has announced, never for an idea or a concept.
  if (release || showcase) {
    const icon = product.artwork.icon ? `${origin}/${product.artwork.icon.src}` : null;
    const announcedOs = [...new Set(product.platforms.map((p) => OS_NAMES[p.platform] ?? p.platform))];
    jsonLd.push({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: product.name,
      description: landing?.tagline ?? showcase?.description ?? product.summary,
      url,
      applicationCategory: seo?.applicationCategory ?? CATEGORY_TO_SCHEMA[product.category] ?? "BusinessApplication",
      operatingSystem: release ? oses.join(", ") : announcedOs.join(", "),
      ...(release ? { softwareVersion: [...new Set(live.map((r) => r.version))].join(", ") } : {}),
      ...(icon ? { image: icon } : {}),
      inLanguage: SITE_LANGUAGE,
      // Free and delivered: the only Offer HCG Store states. Paid or announced products carry no Offer until HCG
      // Payments sells them; the page shows announced prices as announced, not as an offer.
      ...(release && free ? { offers: { "@type": "Offer", price: "0", priceCurrency: "NOK", url } } : {}),
      publisher: { "@type": "Organization", name: PUBLISHER_NAME },
    });
  }
  jsonLd.push(breadcrumb);

  return { title, socialTitle, description, path, image, noindex: seo?.noindex ?? false, jsonLd };
}

/** Site pages with a fixed description (they match each page's own PageMeta). */
const SITE_PAGES: Record<string, { title: string; description: string }> = {
  "/": { title: SITE_NAME, description: DEFAULT_DESCRIPTION },
  "/apps": { title: "Browse apps", description: "Search and filter HCG applications and developer tools by platform, category and release availability." },
  "/getting-started": { title: "Getting started", description: "How access and downloads work in HCG Store, how to verify a file, and platform-specific installation notes." },
};

export function sitePageSeo(path: string, origin: string): PageSeo | null {
  const page = SITE_PAGES[path];
  if (!page) return null;
  const jsonLd: Record<string, unknown>[] =
    path === "/"
      ? [
          { "@context": "https://schema.org", "@type": "WebSite", name: SITE_NAME, url: `${origin}/`, inLanguage: SITE_LANGUAGE, publisher: { "@type": "Organization", name: PUBLISHER_NAME } },
          { "@context": "https://schema.org", "@type": "Organization", name: PUBLISHER_NAME },
        ]
      : [];
  return {
    title: page.title === SITE_NAME ? SITE_NAME : `${page.title} · ${SITE_NAME}`,
    socialTitle: page.title,
    description: page.description,
    path,
    image: null,
    noindex: false,
    jsonLd,
  };
}

/**
 * Public paths for sitemap.xml: the store pages and every public product page (not drafts, superseded products or
 * products marked noindex). A release history page is listed only when the product has a release to show.
 */
export function sitemapPaths(catalogue: Catalogue, liveProductIds: string[] = []): string[] {
  const withReleases = new Set([...catalogue.releases.map((r) => r.productId), ...liveProductIds]);
  const products = catalogue.products.filter((p) => isPublicProduct(p) && !p.seo?.noindex);
  return [
    "/",
    "/apps",
    "/getting-started",
    ...products.flatMap((p) => [`/apps/${p.slug}`, ...(withReleases.has(p.id) ? [`/apps/${p.slug}/releases`] : [])]),
  ];
}

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** No <lastmod>: HCG Store records no trustworthy page-modification date, and an invented one would mislead. */
export function sitemapXml(origin: string, paths: string[]): string {
  const urls = paths.map((p) => `  <url><loc>${xmlEsc(`${origin}${p}`)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** robots.txt. Non-indexable builds disallow everything; production keeps machine and admin paths out of crawling. */
export function robotsTxt(indexingAllowed: boolean, origin: string | null): string {
  if (!indexingAllowed || !origin) return "# Non-production build: indexing disabled.\nUser-agent: *\nDisallow: /\n";
  return [
    "# HCG Store. Account, checkout and download pages also send noindex; access control is enforced by the server.",
    "User-agent: *",
    "Allow: /",
    ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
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
  const parts = [`<h1>${esc(product.name)}</h1>`];
  const sc = hasRelease ? null : product.showcase;
  if (sc) {
    parts.push(`<p><strong>${esc(sc.headline)}</strong></p>`, p(sc.description), `<p><strong>${esc(sc.stage.label)}.</strong> ${esc(sc.stage.text)}</p>`);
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
