/**
 * Server-rendered <head> for storefront pages, so search engines and link previews see each page's real title,
 * description, canonical URL, image and structured data without running the app's JavaScript. The content itself is
 * decided in src/domain/seo.ts (shared with the build and the browser app).
 *
 * Facts come from the catalogue and HCG Store's live published releases. Never ratings, reviews or download counts,
 * never a file URL, and no Offer for a product that is not on sale.
 */
import type { Catalogue } from "../../src/domain/catalogue";
import { findPublicProduct, headTags, productNoscript, productSeo, sitePageSeo, type LiveRelease } from "../../src/domain/seo";

export type { LiveRelease };

export interface HeadOptions {
  catalogue: Catalogue;
  slug: string;
  origin: string;
  live: LiveRelease[];
  /** The build may be indexed (production with VITE_ALLOW_INDEXING=true). Canonical links only then. */
  indexingAllowed?: boolean;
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

export function siteHead(path: string, origin: string, indexingAllowed: boolean): string | null {
  const seo = sitePageSeo(path, origin);
  return seo ? headTags(seo, { origin, indexingAllowed }) : null;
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
