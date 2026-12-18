/**
 * Server-rendered <head> for storefront pages, so search engines and link previews see each page's real title,
 * description, canonical URL, image and structured data without running the app's JavaScript. The content itself is
 * decided in src/domain/seo.ts (shared with the build and the browser app).
 *
 * Facts come from the catalogue and HCG Store's live published releases. Never ratings, reviews or download counts,
 * never a file URL, and no Offer for a product that is not on sale.
 */
import type { Catalogue } from "../../src/domain/catalogue";
import { findPublicProduct, headTags, productNoscript, productSeo, releasesPageSeo, sitePageSeo, type LiveRelease, type OpenOffer } from "../../src/domain/seo";

export type { LiveRelease };

export interface HeadOptions {
  catalogue: Catalogue;
  slug: string;
  origin: string;
  live: LiveRelease[];
  /** The build may be indexed (production with VITE_ALLOW_INDEXING=true). Canonical links only then. */
  indexingAllowed?: boolean;
  /** An offer HCG Store's server says is open now (never on `main`, where payments are off). */
  offer?: OpenOffer | null;
}

export function productHead(opts: HeadOptions): string | null {
  const seo = productSeo(opts);
  return seo ? headTags(seo, { origin: opts.origin, indexingAllowed: opts.indexingAllowed ?? false }) : null;
}

/** <noscript> content of a product page: what the page says, for visitors and crawlers without JavaScript. */
export function productBody(opts: HeadOptions): string | null {
  const product = findPublicProduct(opts.catalogue, opts.slug);
  return product ? productNoscript(product, opts.live.length > 0) : null;
}

export function siteHead(path: string, origin: string, indexingAllowed: boolean, opts: Parameters<typeof sitePageSeo>[2] = {}): string | null {
  const seo = sitePageSeo(path, origin, opts);
  return seo ? headTags(seo, { origin, indexingAllowed }) : null;
}

/**
 * The built index.html with a page's head and, when there is one, its server-rendered snapshot inside #root (the app
 * replaces it on start; see src/domain/seo-snapshot.ts). With a snapshot, the generic "needs JavaScript" notice goes:
 * the snapshot is the page for visitors without JavaScript.
 */
export function withPageHtml(indexHtml: string, head: string | null, snapshot: string | null): string {
  let html = head ? withProductHead(indexHtml, head) : indexHtml;
  if (snapshot) {
    html = html.replace('<div id="root"></div>', `<div id="root">\n        ${snapshot}\n    </div>`).replace(/\s*<noscript>[\s\S]*?<\/noscript>/, "");
  }
  return html;
}

/** Replaces the default <title> and description of the built index.html with a page's head (and noscript body). */
export function withProductHead(indexHtml: string, head: string, noscript?: string | null): string {
  let html = indexHtml
    .replace(/<title>[^<]*<\/title>/, "")
    .replace(/<meta name="description"[^>]*>/, "")
    .replace("</head>", `    ${head}\n  </head>`);
  if (noscript) html = html.replace(/<noscript>[\s\S]*?<\/noscript>/, `<noscript>\n      <main class="noscript">\n        ${noscript}\n      </main>\n    </noscript>`);
  return html;
}

export function releasesHead(opts: HeadOptions): string | null {
  const seo = releasesPageSeo(opts.catalogue, opts.slug, opts.origin);
  return seo ? headTags(seo, { origin: opts.origin, indexingAllowed: opts.indexingAllowed ?? false }) : null;
}
