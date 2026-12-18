import type { z } from "zod";
import { ProductsDocumentSchema, ReleasesDocumentSchema, type Artifact, type Product, type Release } from "./schema";
import { compareSemver } from "./version";

/** HCG systems a product may integrate with besides other products (ecosystem explorer). */
export const INTEGRATION_SYSTEMS = ["hcg-connect", "hcg-repo"];

export interface Catalogue {
  products: Product[];
  releases: Release[];
}

export type ValidationResult =
  | { ok: true; catalogue: Catalogue; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] };

function formatIssues(prefix: string, error: z.ZodError, doc: unknown): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.map(String);
    // Name the offending record (e.g. products[3] "hcg-mail") instead of only its index.
    let label = `${prefix}.${path.join(".")}`;
    if (path.length >= 2 && doc && typeof doc === "object") {
      const list = (doc as Record<string, unknown>)[path[0]!];
      const rec = Array.isArray(list) ? list[Number(path[1])] : undefined;
      const id = rec && typeof rec === "object" ? (rec as { id?: unknown }).id : undefined;
      if (typeof id === "string") label = `${prefix}.${path[0]}["${id}"].${path.slice(2).join(".")}`;
    }
    return `${label.replace(/\.$/, "")}: ${issue.message}`;
  });
}

/** First path segments the storefront itself uses; a product short path cannot take one. */
export const RESERVED_SHORT_PATHS = ["apps", "getting-started", "privacy", "terms", "account", "library", "checkout", "control", "admin", "api", "auth", "media", "assets", "test-checkout", "sileo", "repo", "releases", "release-manager", "control-center", "buy", "404", "index", "robots.txt", "sitemap.xml"];

/**
 * Claims that fixed catalogue text (SEO metadata, FAQ answers) must never make: prices and dates come from HCG Payments
 * and release records; ratings, reviews, download counts and rankings are never stated by HCG Store.
 */
export function claimProblems(value: string): string[] {
  const out: string[] = [];
  if (/\b(NOK|kr|USD|EUR)\b|[$€£]|\b\d{3,}\s*(,-|kr)/i.test(value)) out.push("a price");
  if (/\b20\d\d\b|\b(january|february|april|june|july|august|september|october|november|december)\b/i.test(value)) out.push("a date");
  // "review" and "download" as verbs are fine ("review it before it becomes quests", "free download"); claims are not.
  if (/\b(rated|ratings?|\d[\d.,]*\s*stars?|five-star|reviews|reviewers|downloads|downloaded by|bestsell\w*|number one)\b|#1\b/i.test(value))
    out.push("ratings, reviews, download counts or rankings");
  return out;
}

/** Validates both catalogue documents and all cross-references. Pure: safe in Node and the browser. */
export function validateCatalogue(productsDoc: unknown, releasesDoc: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const p = ProductsDocumentSchema.safeParse(productsDoc);
  const r = ReleasesDocumentSchema.safeParse(releasesDoc);
  if (!p.success) errors.push(...formatIssues("products.json", p.error, productsDoc));
  if (!r.success) errors.push(...formatIssues("releases.json", r.error, releasesDoc));
  if (!p.success || !r.success) return { ok: false, errors, warnings };

  const products = p.data.products;
  const releases = r.data.releases;

  const dupes = (values: string[], what: string) => {
    const seen = new Set<string>();
    for (const v of values) {
      if (seen.has(v)) errors.push(`Duplicate ${what}: "${v}".`);
      seen.add(v);
    }
  };
  dupes(products.map((x) => x.id), "product id");
  dupes(products.map((x) => x.slug), "product slug");
  dupes(products.map((x) => x.name.toLowerCase()), "product name");
  dupes(releases.map((x) => x.id), "release id");
  dupes(
    products.flatMap((x) => (x.registry.centralId ? [x.registry.centralId] : [])),
    "central registry id",
  );
  dupes(products.flatMap((x) => (x.showcase?.social.shortPath ? [x.showcase.social.shortPath] : [])), "showcase short path");

  for (const product of products) {
    for (const m of product.media) {
      if (m.kind !== "screenshot" && (m.platform !== null || m.appVersion !== null))
        errors.push(`Product "${product.id}" media "${m.src}": only screenshots name a platform or app version.`);
      if (m.platform && !product.platforms.some((pl) => pl.platform === m.platform))
        errors.push(`Product "${product.id}" screenshot "${m.src}" shows ${m.platform}, which is not one of the product's platforms.`);
    }
  }

  const byId = new Map(products.map((x) => [x.id, x]));
  const releaseById = new Map(releases.map((x) => [x.id, x]));

  for (const rel of releases) {
    const product = byId.get(rel.productId);
    if (!product) errors.push(`Release "${rel.id}" references unknown product "${rel.productId}".`);
    dupes(rel.artifacts.map((a) => a.id), `artifact id in release "${rel.id}"`);
    for (const a of rel.artifacts) {
      checkArtifactWarnings(rel, a, warnings);
      if (product && a.editionId && !product.editions.some((e) => e.id === a.editionId))
        errors.push(`Release "${rel.id}" artifact "${a.id}" references unknown edition "${a.editionId}" of "${product.id}".`);
      if (product && product.editions.length > 1 && !a.editionId)
        errors.push(`Release "${rel.id}" artifact "${a.id}" must name its edition: "${product.id}" has several editions.`);
    }
  }

  dupes(
    products.flatMap((x) => x.hcgRepo.map((l) => l.key)),
    "HCG Repo product key",
  );
  dupes(
    products.flatMap((x) => x.editions.flatMap((e) => e.identifiers.filter((i) => i.kind !== "bundle-id").map((i) => `${i.kind}:${i.value}`))),
    "edition package identifier",
  );

  for (const product of products) {
    const versions = releases.filter((x) => x.productId === product.id).map((x) => x.version);
    // Two releases with the same version precedence would make history ambiguous.
    for (let i = 0; i < versions.length; i++)
      for (let j = i + 1; j < versions.length; j++)
        if (compareSemver(versions[i]!, versions[j]!) === 0)
          errors.push(`Product "${product.id}" has two releases with version ${versions[i]}.`);

    if (product.currentReleaseId) {
      const cur = releaseById.get(product.currentReleaseId);
      if (!cur) errors.push(`Product "${product.id}" currentReleaseId "${product.currentReleaseId}" does not exist.`);
      else if (cur.productId !== product.id)
        errors.push(`Product "${product.id}" currentReleaseId points to a release of "${cur.productId}".`);
      else if (cur.status !== "approved")
        errors.push(`Product "${product.id}" currentReleaseId points to withdrawn release "${cur.id}".`);
    }
    dupes(product.editions.map((e) => e.id), `edition id in product "${product.id}"`);
    for (const link of product.hcgRepo) {
      if (link.editionId && !product.editions.some((e) => e.id === link.editionId))
        errors.push(`Product "${product.id}" HCG Repo link "${link.key}" references unknown edition "${link.editionId}".`);
    }
    for (const e of product.editions) {
      if (e.channel === "jailbreak-package" && !e.identifiers.some((i) => i.kind === "debian-package"))
        errors.push(`Product "${product.id}" edition "${e.id}" is a jailbreak package but declares no package identifier.`);
    }
    if (product.supersededBy) {
      const successor = byId.get(product.supersededBy);
      if (!successor) errors.push(`Product "${product.id}" is superseded by unknown product "${product.supersededBy}".`);
      else if (successor.supersededBy) errors.push(`Product "${product.id}" is superseded by "${successor.id}", which is itself superseded.`);
      if (product.collections.length) errors.push(`Superseded product "${product.id}" must not be in storefront collections.`);
    }
    for (const rel of product.relatedProducts) {
      if (rel === product.id) errors.push(`Product "${product.id}" lists itself as related.`);
      else if (!byId.has(rel)) errors.push(`Product "${product.id}" lists unknown related product "${rel}".`);
      else if (byId.get(rel)!.visibility === "draft") errors.push(`Product "${product.id}" links to draft product "${rel}", which has no page.`);
    }
    if (new Set(product.relatedProducts).size !== product.relatedProducts.length) errors.push(`Product "${product.id}" lists a related product twice.`);
    for (const i of product.integrations) {
      const other = byId.get(i.with);
      const system = INTEGRATION_SYSTEMS.includes(i.with);
      if (!other && !system) errors.push(`Product "${product.id}" integrates with unknown "${i.with}".`);
      else if (other?.visibility === "draft") errors.push(`Product "${product.id}" integrates with draft product "${i.with}", which has no page.`);
      if (i.with === product.id) errors.push(`Product "${product.id}" lists an integration with itself.`);
      if (i.status === "available" && (!product.currentReleaseId || (other && !other.currentReleaseId))) {
        errors.push(`Product "${product.id}": the integration with "${i.with}" can be "available" only when both have an approved current release.`);
      }
    }
    if (product.showcase) {
      const sc = product.showcase;
      if (product.visibility === "draft") errors.push(`Draft product "${product.id}" cannot have a showcase.`);
      for (const f of sc.features)
        if (f.status === "available" && !product.currentReleaseId)
          errors.push(`Product "${product.id}" showcase feature "${f.id}" can be "available" only when the product has an approved current release.`);
      dupes(sc.features.map((f) => f.id), `showcase feature id in "${product.id}"`);
      dupes(sc.chapters.map((c) => c.id), `showcase chapter id in "${product.id}"`);
      dupes(sc.themes.map((t) => t.id), `showcase theme id in "${product.id}"`);
      for (const f of sc.features)
        if (f.chapter && !sc.chapters.some((c) => c.id === f.chapter)) errors.push(`Product "${product.id}" showcase feature "${f.id}" is in unknown chapter "${f.chapter}".`);
      if (sc.founding && !sc.licensing.offerIds.includes(sc.founding.offerId))
        errors.push(`Product "${product.id}" showcase founding offer "${sc.founding.offerId}" is not one of its licensing offers.`);
      if (sc.roadmap) dupes(sc.roadmap.items.map((i) => i.id), `showcase roadmap id in "${product.id}"`);
      for (const c of sc.characters) if (c.image.kind !== "official") errors.push(`Product "${product.id}" showcase character "${c.id}" must use official artwork.`);
      dupes(sc.faq.map((q) => q.id), `showcase FAQ id in "${product.id}"`);
      for (const q of sc.faq)
        for (const problem of claimProblems(`${q.question} ${q.answer}`))
          errors.push(`Product "${product.id}" showcase FAQ "${q.id}" must not state ${problem}.`);
      if (sc.social.shortPath && RESERVED_SHORT_PATHS.includes(sc.social.shortPath))
        errors.push(`Product "${product.id}" short path "/${sc.social.shortPath}" is a storefront route.`);
    }
    if (product.seo) {
      const seo = product.seo;
      for (const f of seo.formerSlugs) {
        if (products.some((x) => x.slug === f)) errors.push(`Product "${product.id}" former slug "${f}" is a current product slug.`);
        if (products.some((x) => x !== product && x.seo?.formerSlugs.includes(f))) errors.push(`Former slug "${f}" is claimed by more than one product.`);
      }
      if (product.visibility === "draft" && (seo.title || seo.description)) errors.push(`Draft product "${product.id}" has no page, so it cannot have SEO metadata.`);
      // Prices, dates and ratings come from HCG Payments and release records, never from fixed metadata text.
      for (const [field, value] of [["title", seo.title], ["description", seo.description]] as const) {
        if (!value) continue;
        for (const problem of claimProblems(value)) errors.push(`Product "${product.id}" seo.${field} must not state ${problem}.`);
      }
      if (seo.image && !product.artwork.cover && !product.media.length) warnings.push(`Product "${product.id}" seo.image: check it is approved artwork.`);
    }
    if (product.visibility === "draft") {
      if (product.currentReleaseId) errors.push(`Draft product "${product.id}" cannot have a current release.`);
      if (product.collections.length) errors.push(`Draft product "${product.id}" cannot be in storefront collections.`);
      if (releases.some((x) => x.productId === product.id)) errors.push(`Draft product "${product.id}" cannot have releases.`);
      if (product.hcgRepo.length) errors.push(`Draft product "${product.id}" cannot link to HCG Repo.`);
    }
    if (product.registry.status === "central" && !product.registry.centralId) {
      errors.push(`Product "${product.id}" is marked central but has no centralId.`);
    }
    const editionKeys = product.editions.flatMap((e) => (e.centralEditionKey ? [e.centralEditionKey] : []));
    if (editionKeys.length && !product.registry.centralId) {
      errors.push(`Product "${product.id}" maps editions to central keys but has no central product ID.`);
    }
    if (new Set(editionKeys).size !== editionKeys.length) {
      errors.push(`Product "${product.id}" maps two editions to the same central edition key.`);
    }
  }

  return errors.length ? { ok: false, errors, warnings } : { ok: true, catalogue: { products, releases }, warnings };
}

function checkArtifactWarnings(rel: Release, a: Artifact, warnings: string[]) {
  const where = `Release "${rel.id}" artifact "${a.id}"`;
  if (!a.sha256) warnings.push(`${where}: no SHA-256 checksum published.`);
  if (!a.sizeBytes) warnings.push(`${where}: file size not stated.`);
}
