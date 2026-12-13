/**
 * Server-rendered <head> for product pages (/apps/<slug>), so search engines and link previews see the product's real
 * title, description, image and SoftwareApplication data without running the app's JavaScript.
 *
 * Facts come from the catalogue and HCG Store's live published releases: version, operating system, price (only when
 * the edition is free: 0 NOK), status. Never ratings, reviews or download counts, and never a file URL.
 */
import type { Catalogue } from "../../src/domain/catalogue";
import type { Product } from "../../src/domain/schema";

export interface LiveRelease {
  version: string;
  channel: string;
  files: { platform: string; architectures: string[]; minimumOs: string | null }[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** JSON inside <script>: no "</" sequence can close the element. */
const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

const OS_NAMES: Record<string, string> = { windows: "Windows", macos: "macOS", linux: "Linux", ios: "iOS", ipados: "iPadOS", android: "Android" };

export function productHead(opts: { catalogue: Catalogue; slug: string; origin: string; live: LiveRelease[] }): string | null {
  const product = opts.catalogue.products.find((p) => p.slug === opts.slug && p.visibility !== "draft" && !p.supersededBy);
  if (!product) return null;
  const url = `${opts.origin}/apps/${product.slug}`;
  // Several releases can be current at once (one per platform, e.g. Windows and macOS): the head covers all of them.
  const release = opts.live[0] ?? null;
  const free = product.editions.some((e) => e.pricingModel === "free");
  const landing = product.landing;
  const versions = [...new Set(opts.live.map((r) => r.version))];
  const status = release ? `${opts.live.every((r) => r.channel === "beta") ? "Public Beta" : "Version"} ${versions.join(" / ")}` : null;
  const osList = [...new Set(opts.live.flatMap((r) => r.files.map((f) => `${OS_NAMES[f.platform] ?? f.platform}${f.architectures.length ? ` (${[...new Set(f.architectures)].join(", ")})` : ""}`)))];
  // A pre-release showcase speaks for the product until it has a release (the page shows it in the same case).
  const showcase = !release && product.showcase ? product.showcase : null;
  const title = landing && release ? `${product.name}: ${landing.headline.replace(/\.$/, "")}` : showcase ? showcase.social.title : product.name;
  const description = landing && release
    ? `${landing.tagline} ${status} for ${osList.join(" and ")}${free ? ". Free download, no account required." : "."}`.replace(/\s+/g, " ")
    : showcase ? showcase.social.description : product.summary;
  const imagePath = (showcase ? showcase.social.ogImage : null) ?? landing?.ogImage ?? product.artwork.cover?.src ?? null;
  const image = imagePath ? `${opts.origin}/${imagePath}` : null;
  const icon = product.artwork.icon ? `${opts.origin}/${product.artwork.icon.src}` : null;

  const tags = [
    `<title>${esc(`${title} · HCG Store`)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="HCG Store" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    ...(image ? [`<meta property="og:image" content="${esc(image)}" />`, `<meta property="og:image:alt" content="${esc(`${product.name} by Hakmi Capital Group`)}" />`] : []),
    ...(showcase && image ? [`<meta property="og:image:width" content="1200" />`, `<meta property="og:image:height" content="630" />`] : []),
    `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${esc(title)}" />`,
    `<meta name="twitter:description" content="${esc(description)}" />`,
    ...(image ? [`<meta name="twitter:image" content="${esc(image)}" />`] : []),
  ];
  if (release) {
    const data: Record<string, unknown> = {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: product.name,
      description: landing?.tagline ?? product.summary,
      url,
      applicationCategory: product.category === "communication" ? "CommunicationApplication" : "BusinessApplication",
      operatingSystem: osList.join(", "),
      softwareVersion: versions.join(", "),
      ...(icon ? { image: icon } : {}),
      ...(free ? { offers: { "@type": "Offer", price: "0", priceCurrency: "NOK", url } } : {}),
      publisher: { "@type": "Organization", name: "Hakmi Capital Group" },
    };
    tags.push(`<script type="application/ld+json">${jsonForScript(data)}</script>`);
  } else if (showcase) {
    // Announced, not released: no version, no offer (nothing is for sale), no availability.
    const data = {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: product.name,
      description: showcase.description,
      url,
      applicationCategory: "LifestyleApplication",
      operatingSystem: product.platforms.map((p) => OS_NAMES[p.platform] ?? p.platform).join(", "),
      ...(icon ? { image: icon } : {}),
      publisher: { "@type": "Organization", name: "Hakmi Capital Group" },
    };
    tags.push(`<script type="application/ld+json">${jsonForScript(data)}</script>`);
  }
  return tags.join("\n    ");
}

/** Replaces the default <title> and description of the built index.html with a product's head. */
export function withProductHead(indexHtml: string, head: string): string {
  return indexHtml
    .replace(/<title>[^<]*<\/title>/, "")
    .replace(/<meta name="description"[^>]*>/, "")
    .replace("</head>", `    ${head}\n  </head>`);
}

export type { Product };
