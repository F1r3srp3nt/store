/**
 * Server-rendered page snapshots (STORE-SEO-002). The HCG Store server puts one of these inside `<div id="root">` of
 * every public page, so the first HTML response already carries the page's information for crawlers that do not run
 * JavaScript, link previews, and visitors without JavaScript. The browser app replaces it when it starts
 * (`createRoot` discards what is in the container), and visitors with JavaScript never see it: `theme-boot.js` marks
 * the document before the first paint and the stylesheet hides `.hcg-snapshot` then (src/styles/base.css). The
 * design is therefore unchanged.
 *
 * Equivalence rule: a snapshot says only what the rendered page says, from the same sources. Announced prices come
 * from the same offer registry and functions as the page's own price panel, with the same "announced" wording and
 * gate text; availability comes from HCG Store's live publications. No download links, licence data, private releases
 * or administrative information: snapshots are built only for public pages and from public catalogue fields.
 */
import type { Catalogue } from "./catalogue";
import { availability } from "./model";
import type { Product } from "./schema";
import { categoryPath, findPublicProduct, isPublicProduct, PUBLISHER_NAME, publicProducts, populatedCategories, productNoscript, SITE_NAME, type LiveRelease } from "./seo";
import { formatAmount, REASON_TEXT, snapshotCommerce, snapshotOffers } from "./showcase-offers";
import { CATEGORIES, DEVELOPMENT_STATUS, PLATFORM_SUPPORT, PLATFORMS, PRICING_MODELS, type CategoryId } from "./taxonomy";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const OS = PLATFORMS as Record<string, { label: string }>;

/** The registry offers the server has loaded (the same file the page's price panel falls back to). */
export type RegistryOffers = Parameters<typeof snapshotOffers>[3];

export interface SnapshotInput {
  catalogue: Catalogue;
  /** Product id → releases HCG Store currently delivers (its own publication records). */
  live: (productId: string) => LiveRelease[];
  /** Products with a live release (for list order and "Available"). */
  liveIds: string[];
  offers: RegistryOffers;
  now: number;
}

function wrap(kind: string, body: string[]): string {
  const nav = [
    '<nav class="hcg-snapshot__nav" aria-label="HCG Store">',
    `<a href="/">${SITE_NAME}</a> · <a href="/apps">Browse apps</a> · <a href="/getting-started">Getting started</a>`,
    "</nav>",
  ].join("");
  return [`<div class="hcg-snapshot" data-snapshot="${kind}">`, nav, "<main>", ...body, "</main>", "</div>"].join("\n        ");
}

function crumbs(trail: [string, string | null][]): string {
  const items = [[SITE_NAME, "/"] as [string, string | null], ...trail].map(([name, href]) => (href ? `<a href="${esc(href)}">${esc(name)}</a>` : esc(name)));
  return `<nav class="hcg-snapshot__crumbs" aria-label="Breadcrumb">${items.join(" › ")}</nav>`;
}

/** A product in a list: name (linked), summary, category, status and whether it can be downloaded now. */
function productItem(c: Catalogue, p: Product, liveCount: number): string {
  const avail = liveCount > 0 || availability(c, p) === "released" ? "Available" : "Coming soon";
  const status = DEVELOPMENT_STATUS[p.developmentStatus].label;
  const oses = [...new Set(p.platforms.map((x) => OS[x.platform]?.label ?? x.platform))].join(", ");
  return `<li><a href="/apps/${esc(p.slug)}"><strong>${esc(p.name)}</strong></a>: ${esc(p.summary)} <span>${esc(CATEGORIES[p.category].label)} · ${esc(oses)} · ${esc(status)} · ${avail}</span></li>`;
}

function productList(input: SnapshotInput, products: Product[]): string {
  if (!products.length) return "<p>No products in this list yet.</p>";
  return ["<ul>", ...products.map((p) => productItem(input.catalogue, p, input.live(p.id).length)), "</ul>"].join("\n        ");
}

function categoryLinks(c: Catalogue): string {
  const cats = populatedCategories(c);
  return ["<h2>Browse by category</h2>", "<ul>", ...cats.map((k) => `<li><a href="${esc(categoryPath(k))}">${esc(CATEGORIES[k].label)}</a></li>`), "</ul>"].join("\n        ");
}

export function homeSnapshot(input: SnapshotInput): string {
  const products = publicProducts(input.catalogue, input.liveIds);
  return wrap("home", [
    `<h1>${SITE_NAME}</h1>`,
    `<p>A ${PUBLISHER_NAME} Platform. The marketplace of an interconnected future.</p>`,
    "<p>Apps, infrastructure, security instruments and developer tools from HCG, each shown with its real status.</p>",
    "<h2>All products</h2>",
    productList(input, products),
    categoryLinks(input.catalogue),
  ]);
}

/** /apps: every product, a category's products, or (for a search or filter) the results the page shows. */
export function appsSnapshot(input: SnapshotInput, category: CategoryId | null, results: Product[] | null = null): string {
  const all = publicProducts(input.catalogue, input.liveIds);
  const products = results ? results.filter((p) => all.includes(p)) : category ? all.filter((p) => p.category === category) : all;
  const body = [
    crumbs(category ? [["Apps", "/apps"], [CATEGORIES[category].label, null]] : [["Apps", null]]),
    "<h1>Browse apps</h1>",
    "<p>Search by name or description, then filter by platform, category, development status and release availability.</p>",
  ];
  if (category) body.push(`<h2>${esc(CATEGORIES[category].label)}</h2>`, `<p>${esc(CATEGORIES[category].description)}</p>`);
  body.push(productList(input, products), categoryLinks(input.catalogue));
  return wrap(category ? "category" : "apps", body);
}

export function gettingStartedSnapshot(): string {
  return wrap("getting-started", [
    crumbs([["Getting started", null]]),
    "<h1>Getting started</h1>",
    "<p>How access and downloads work in HCG Store, how to verify a file, and platform-specific installation notes.</p>",
    '<p><a href="/apps">Browse all HCG apps</a></p>',
  ]);
}

/** The facts a product page states: publisher, category, platforms, requirements, status, availability and price. */
function productFacts(input: SnapshotInput, p: Product, live: LiveRelease[]): string[] {
  const rows: [string, string][] = [
    ["Publisher", PUBLISHER_NAME],
    ["Category", CATEGORIES[p.category].label],
    ["Platforms", p.platforms.map((x) => `${OS[x.platform]?.label ?? x.platform} (${PLATFORM_SUPPORT[x.support].label})`).join(", ")],
    ["Development status", DEVELOPMENT_STATUS[p.developmentStatus].label],
  ];
  if (live.length) {
    const versions = [...new Set(live.map((r) => `${r.channel === "beta" ? "Public Beta" : "Version"} ${r.version}`))].join(", ");
    rows.push(["Availability", `Available from HCG Store: ${versions}`]);
  } else {
    rows.push(["Availability", "Not released yet. Nothing can be downloaded or bought from this page yet."]);
  }
  const out = ["<h2>Product facts</h2>", "<dl>", ...rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`), "</dl>"];
  if (p.requirements.length && p.showcase) out.push("<h2>Requirements</h2><ul>", ...p.requirements.map((r) => `<li>${esc(r)}</li>`), "</ul>");
  out.push(...pricing(input, p, live));
  return out;
}

/** Prices exactly as the page's panel shows them: announced prices labelled as announced, with the same gate text. */
function pricing(input: SnapshotInput, p: Product, live: LiveRelease[]): string[] {
  const sc = live.length ? null : p.showcase;
  if (!sc) {
    if (!p.editions.length) return [];
    return ["<h2>Editions</h2><ul>", ...p.editions.map((e) => `<li><strong>${esc(e.name)}</strong>: ${esc(PRICING_MODELS[e.pricingModel].label)}</li>`), "</ul>"];
  }
  const foundingId = sc.founding?.offerId ?? null;
  const offers = snapshotOffers(p.id, input.now, foundingId, input.offers);
  const commerce = snapshotCommerce(p.id, input.now, foundingId, input.offers);
  const named = sc.licensing.offerIds.map((id) => offers.find((o) => o.id === id)).filter((o) => !!o);
  const out = ["<h2>Announced pricing</h2>"];
  if (!named.length) out.push(`<p>${commerce.foundingEnded ? "The Founding Edition offer has ended." : "Prices have not been announced yet."}</p>`);
  else {
    out.push(
      "<ul>",
      ...named.map((o) => {
        const tag = o.id === foundingId ? "Introductory · limited time" : "After the Founding campaign";
        return `<li><strong>${esc(o.title)}</strong>: ${esc(formatAmount(o))}, ${o.kind === "one-time" ? "one-time purchase" : `per ${esc(o.interval ?? "")}`} (${tag})</li>`;
      }),
      "</ul>",
    );
  }
  const label = commerce.state === "founding-expired" ? "Standard Edition opening soon" : "Pre-order opening soon";
  out.push(
    `<p><strong>${label}.</strong> ${esc(REASON_TEXT[commerce.reason ?? ""] ?? "Nothing can be bought or charged yet.")}</p>`,
    "<p>Announced prices in Norwegian kroner. One-time purchase, no subscription, subject to the terms HCG approves before sale.</p>",
  );
  return out;
}

export function productSnapshot(input: SnapshotInput, slug: string): string | null {
  const p = findPublicProduct(input.catalogue, slug);
  if (!p || !isPublicProduct(p)) return null;
  const live = input.live(p.id);
  const content = productNoscript(p, live.length > 0).split("\n        ");
  // productNoscript starts with the page's <h1> and ends with the "Browse all" link.
  const [h1, ...rest] = content;
  const tail = rest.pop();
  return wrap("product", [
    crumbs([["Apps", "/apps"], [CATEGORIES[p.category].label, categoryPath(p.category)], [p.name, null]]),
    h1!,
    ...rest,
    ...productFacts(input, p, live),
    `<p><a href="${esc(categoryPath(p.category))}">More ${esc(CATEGORIES[p.category].label)} apps</a></p>`,
    tail!,
  ]);
}

/** A release history page: the versions HCG Store delivers now (from its publications), never a file link. */
export function releasesSnapshot(input: SnapshotInput, slug: string): string | null {
  const p = findPublicProduct(input.catalogue, slug);
  if (!p) return null;
  const live = input.live(p.id);
  const versions = [...new Set(live.map((r) => `${r.channel === "beta" ? "Public Beta" : "Version"} ${r.version}`))];
  return wrap("releases", [
    crumbs([["Apps", "/apps"], [p.name, `/apps/${p.slug}`], ["Release history", null]]),
    `<h1>${esc(p.name)}</h1>`,
    "<h2>Release history</h2>",
    versions.length ? ["<ul>", ...versions.map((v) => `<li>${esc(v)}</li>`), "</ul>"].join("") : "<p>No release is available yet.</p>",
    `<p><a href="/apps/${esc(p.slug)}">${esc(p.name)}</a></p>`,
  ]);
}
