/**
 * Server-side registries: the catalogue (public, shared with the web app), offers (prices) and
 * protected artifacts. Offers and artifacts live ONLY on the server, so a browser can never
 * choose a price or a file location.
 */
import type { OfferWindowResolver, PaymentsReleaseViewResolver, ReleaseResolver } from "./offer-windows";
import type { SalesPause } from "./release-authority";
import { existsSync, readFileSync } from "node:fs";
import { entitlementKeyProblem } from "./entitlement-keys";
import { join } from "node:path";
import { z } from "zod";
import { validateCatalogue, type Catalogue } from "../../src/domain/catalogue";
import type { Edition, Product, Release } from "../../src/domain/schema";
import { validateJailbreakPackages, type JailbreakPackage } from "../../src/domain/jailbreak-packages";
import { privacyMetadata, validatePrivacy, type PrivacyPolicyMetadata, type PrivacyRegistry } from "../../src/domain/privacy";
import { validateDeclarations, type DeclarationsDocument } from "../../src/domain/privacy-declaration";
import { sha256Hex } from "./crypto";

const kebab = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const centralId = z.string().regex(/^[a-z0-9][a-z0-9._-]{1,79}$/);

export const OfferSchema = z.strictObject({
  id: kebab,
  /** Store catalogue product ID. */
  productId: kebab,
  /** Must equal the product's confirmed central HCG product ID (registry.centralId). */
  centralProductId: centralId,
  /** Edition being sold. Null only for products without editions. */
  editionId: kebab.nullable(),
  title: z.string().min(1),
  kind: z.enum(["one-time", "subscription"]),
  interval: z.enum(["month", "year"]).nullable().default(null),
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Price in the currency's minor unit (e.g. cents). */
  unitAmount: z.number().int().positive(),
  /**
   * What a verified purchase grants. Each entry is an edition of the same central product, or "*"
   * for every edition — only when the configured licence explicitly says so.
   */
  grants: z
    .array(
      z.strictObject({
        edition: z.union([kebab, z.literal("*")]),
        /**
         * Central feature keys of the product this purchase includes (e.g. "download" once HCG registers it, D3),
         * listed explicitly; nothing is implied. Staff permissions (store.*) can never be sold.
         */
        features: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)).optional(),
      }),
    )
    .min(1),
  /**
   * draft: not shown. announced: price shown publicly (founder-supplied), never purchasable. approved-for-sale:
   * purchasable once payments are live, within its availability window.
   */
  status: z.enum(["draft", "announced", "approved-for-sale"]),
  /**
   * Availability window, enforced by the server: before `availableFrom` and from `availableUntil` on, the offer is
   * neither shown as current nor sold. ISO 8601 with an explicit offset (e.g. 2027-01-01T00:00:00+01:00 for midnight
   * in Europe/Oslo). Null means no bound. There is no reset: the instant is fixed in the offers file.
   */
  availableFrom: z.string().datetime({ offset: true }).nullable().default(null),
  availableUntil: z.string().datetime({ offset: true }).nullable().default(null),
  /**
   * Who decides the window. "catalogue" (default): availableFrom/availableUntil above. "hcg-payments": HCG Payments'
   * GET /v1/store-orders/offers alone (commercial campaigns, founder direction of 16 Dec 2026); the offer then carries
   * no dates of its own, and without fresh, consistent data from HCG Payments it is not sold (offer-windows.ts).
   */
  windowAuthority: z.enum(["catalogue", "hcg-payments"]).default("catalogue"),
  /**
   * HCG Payments product and price this offer is sold as (provider "hcg-payments"). HCG Payments prices it; the Store
   * checks that the amount and currency match this offer exactly.
   */
  payments: z.strictObject({ productId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,80}$/), priceId: z.string().regex(/^[A-Za-z0-9_-]{3,120}$/) }).optional(),
  /**
   * Who may buy it: "connected" (signed in with HCG Connect, the existing checkout) and/or "guest" (email address only,
   * docs/GUEST-COMMERCE.md). Guest purchase also needs `tax` and an `licence` description.
   */
  customerTypes: z.array(z.enum(["connected", "guest"])).min(1).default(["connected"]),
  /** Tax included in `unitAmount` (consumer prices). Null: tax treatment not decided, so no guest checkout. */
  tax: z.strictObject({ jurisdiction: z.string().regex(/^[A-Z]{2}$/), rateBasisPoints: z.number().int().min(0).max(10000), inclusive: z.literal(true), label: z.string().min(1).max(40) }).nullable().default(null),
  /** The licence a guest purchase issues (hcg.license/1). Perpetual standalone licences only until subscriptions are approved. */
  licence: z
    .strictObject({
      type: z.enum(["perpetual"]),
      updates: z.enum(["all", "same-major"]),
      major: z.number().int().min(0).nullable().default(null),
      /**
       * Entitlement keys the licence carries (claim `ent`), e.g. the Founding Player designation. Granted only to
       * orders paid within their payment window (`licenceEntitlements` in guest-commerce.ts). A key unlocks no software.
       */
      entitlements: z.array(z.string().min(1).max(100).regex(/^[a-z0-9._-]+$/)).max(32).default([]),
    })
    .nullable()
    .default(null),
  /**
   * Shown at checkout before the customer pays (STORE-LEGAL-001): the system requirements and compatibility limits as
   * declared by HCG for this product (never inferred), and any extra legal documents this offer needs accepted
   * (e.g. "early-access-terms"). A guest offer approved for sale needs its system requirements.
   */
  systemRequirements: z.array(z.string().min(1).max(200)).max(12).default([]),
  compatibility: z.array(z.string().min(1).max(300)).max(12).default([]),
  legalDocuments: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).max(8).default([]),
  /**
   * Pre-order policy (LIFEOS-PREORDER-001, docs/PREORDERS.md). Only an offer with an APPROVED policy may be approved for
   * sale before its product has an approved current release. A pre-order is paid now and delivered when the release
   * is available; the customer may cancel for a full refund at any time before delivery, and an order not delivered
   * by `longStop` is refunded automatically. Null: no pre-orders (the offer can be sold only for a released product).
   */
  preorder: z
    .strictObject({
      /** The founder approved this delivery commitment. Until then paid pre-orders stay closed (interest only). */
      approved: z.boolean(),
      /** Expected delivery, shown before payment (ISO 8601 with offset). Required once approved. */
      expectedDelivery: z.string().datetime({ offset: true }).nullable(),
      /** Long-stop: not released by then → automatic full refund (a delivery held for the withdrawal period may come later). Required once approved. */
      longStop: z.string().datetime({ offset: true }).nullable(),
      /** Platforms the delivery commitment covers, as declared by HCG (shown before payment). */
      platforms: z.array(z.string().min(1).max(200)).max(8).default([]),
      /** Features committed for delivery, as qualified by the product team (shown before payment). Never inferred. */
      includedAtDelivery: z.array(z.string().min(1).max(200)).max(24).default([]),
    })
    .nullable()
    .default(null),
  /** Test-mode offers are ignored outside test mode. */
  testOnly: z.boolean(),
});

/** Tax included in an amount (minor units, rounded half up): amount × rate / (1 + rate). */
export function includedTax(amount: number, rateBasisPoints: number): number {
  return Math.round((amount * rateBasisPoints) / (10000 + rateBasisPoints));
}
export type Offer = z.infer<typeof OfferSchema>;

/** HCG Store's staff permissions (store.publish, store.release.approve, …): HCG grants them per person, never a purchase. */
export const STAFF_PERMISSION = /^store\./;

export const ProtectedArtifactSchema = z.strictObject({
  /** Globally unique ID used in /api/v1/downloads/<id>. */
  id: kebab,
  productId: kebab,
  releaseId: kebab,
  /** The artifact's ID inside the catalogue release. */
  catalogueArtifactId: kebab,
  editionId: kebab.nullable(),
  fileName: z.string().regex(/^[^/\\\u0000-\u001f]+$/),
  contentType: z.string().default("application/octet-stream"),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  /** Path inside the private storage directory. Never a URL. */
  storageKey: z.string().regex(/^(?!\/)(?!.*\.\.)[A-Za-z0-9._\-/]+$/),
  /** Separate from catalogue approval: delivery approval for this exact file. */
  deliveryApproved: z.boolean(),
  testOnly: z.boolean(),
});
export type ProtectedArtifact = z.infer<typeof ProtectedArtifactSchema>;

export interface Registry {
  catalogue: Catalogue;
  /** HCG Payments' offer windows (offer-windows.ts), set at start when HCG Payments or its simulator is configured. */
  windows?: OfferWindowResolver;
  /** HCG Payments' commercial release of a product (offer-windows.ts releaseOf); absent: never released. */
  release?: ReleaseResolver;
  /**
   * Why a product cannot be bought right now (release-authority.ts: release-verification window, unconfirmed release),
   * set at start by the server. Every purchase path checks it through offerSellable.
   */
  salesPause?: (productId: string, now: number) => SalesPause | null;
  /** HCG Payments' release, its hold and when that answer was read (offer-windows.ts releaseViewOf); absent: never authorised. */
  releaseView?: PaymentsReleaseViewResolver;
  offers: Offer[];
  artifacts: ProtectedArtifact[];
  warnings: string[];
  /** Releases published through Ship to Store and MANUALLY approved for public delivery (server/src/publishing.ts). */
  published?: PublishedSource;
  /**
   * The Jailbreak Packages distribution channel (catalogue/jailbreak-packages.json), when the catalogue has one: the
   * reviewed package ↔ product ↔ entitlement policy ↔ approved build association every channel must agree with.
   */
  jailbreakPackages?: JailbreakPackage[];
  /** Privacy-notice registry (catalogue/privacy.json): every notice's status and stable URL; text of published ones. */
  privacy?: PrivacyRegistry;
  /** Product privacy declarations (catalogue/privacy-declarations.json): prepared drafts and synced approvals. */
  privacyDeclarations?: DeclarationsDocument;
}

export interface PublishedSource {
  publishedFor(productId: string, editionId: string | null): ProtectedArtifact[];
  /** Of those, the files of releases approved as public AND free: any signed-in HCG account may download them. */
  freePublicFor(productId: string, editionId: string | null): ProtectedArtifact[];
  /** The open free testing window of this edition (when it ends), if any. Public information, no account data. */
  freeWindowFor?(productId: string, editionId: string | null): { endsAt: number; releaseId: string | null } | null;
  publishedById(id: string): ProtectedArtifact | undefined;
  publishedMeta(id: string): PublishedFileMeta | undefined;
}

/** Public facts about a published file, shown with its download button. Never a URL or an account detail. */
export interface PublishedFileMeta {
  version: string;
  channel: string;
  architectures: string[];
  platform: string;
  format: string;
  sizeBytes: number;
  sha256: string | null;
  minimumOs: string | null;
  /** As reported at import or upload and as the Store's own check found it (e.g. "unsigned"). */
  signing: string;
  publishedAt: number | null;
}

/** A deliverable file by ID: the static registry first, then approved Ship to Store releases. */
export function findArtifact(reg: Registry, id: string): ProtectedArtifact | undefined {
  return reg.artifacts.find((a) => a.id === id) ?? reg.published?.publishedById(id);
}

export class RegistryError extends Error {
  constructor(public readonly problems: string[]) {
    super(`HCG Store registry invalid:\n- ${problems.join("\n- ")}`);
  }
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

export function loadRegistry(opts: { catalogueDir: string; offersFile: string; artifactsFile: string; testMode: boolean }): Registry {
  const result = validateCatalogue(readJson(join(opts.catalogueDir, "products.json")), readJson(join(opts.catalogueDir, "releases.json")));
  if (!result.ok) throw new RegistryError(result.errors);
  const offersDoc = z.strictObject({ $comment: z.string().optional(), offers: z.array(OfferSchema) }).parse(readJson(opts.offersFile));
  const artifactsDoc = z
    .strictObject({ $comment: z.string().optional(), artifacts: z.array(ProtectedArtifactSchema) })
    .parse(readJson(opts.artifactsFile));
  const reg = buildRegistry(result.catalogue, offersDoc.offers, artifactsDoc.artifacts, opts.testMode);
  const jpFile = join(opts.catalogueDir, "jailbreak-packages.json");
  if (existsSync(jpFile)) {
    const jp = validateJailbreakPackages(result.catalogue, readJson(jpFile));
    if (!jp.ok) throw new RegistryError(jp.errors);
    reg.jailbreakPackages = jp.packages;
  }
  const pvFile = join(opts.catalogueDir, "privacy.json");
  if (existsSync(pvFile)) {
    const pv = validatePrivacy(readJson(pvFile), result.catalogue.products);
    if (!pv.ok) throw new RegistryError(pv.errors);
    reg.privacy = pv.registry;
  }
  const pdFile = join(opts.catalogueDir, "privacy-declarations.json");
  if (existsSync(pdFile)) {
    const pd = validateDeclarations(readJson(pdFile), result.catalogue.products, sha256Hex);
    if (!pd.ok) throw new RegistryError(pd.errors);
    reg.privacyDeclarations = pd.document;
  }
  return reg;
}

/** Public privacy-policy metadata of a product (null when the catalogue has no privacy registry). */
export function productPrivacy(registry: Registry, productId: string, origin: string): PrivacyPolicyMetadata | null {
  const e = registry.privacy?.notices.find((n) => n.scope === "product" && n.productId === productId);
  return e ? privacyMetadata(e, origin) : null;
}

export function buildRegistry(catalogue: Catalogue, offers: Offer[], artifacts: ProtectedArtifact[], testMode: boolean): Registry {
  const problems: string[] = [];
  const warnings: string[] = [];
  const products = new Map(catalogue.products.map((p) => [p.id, p]));
  const releases = new Map(catalogue.releases.map((r) => [r.id, r]));

  const usable = (x: { testOnly: boolean; id: string }, what: string) => {
    if (x.testOnly && !testMode) {
      warnings.push(`${what} "${x.id}" is test-only and is ignored outside test mode.`);
      return false;
    }
    return true;
  };

  const seenOffers = new Set<string>();
  // Offers built in code (tests, tools) get the schema's defaults for fields added later.
  const liveOffers = offers.map((o) => ({ ...o, customerTypes: o.customerTypes ?? ["connected"], tax: o.tax ?? null, licence: o.licence ?? null, systemRequirements: o.systemRequirements ?? [], compatibility: o.compatibility ?? [], legalDocuments: o.legalDocuments ?? [], preorder: o.preorder ? { ...o.preorder, platforms: o.preorder.platforms ?? [], includedAtDelivery: o.preorder.includedAtDelivery ?? [] } : null })).filter((o) => usable(o, "Offer"));
  for (const o of liveOffers) {
    if (seenOffers.has(o.id)) problems.push(`Duplicate offer id "${o.id}".`);
    seenOffers.add(o.id);
    const p = products.get(o.productId);
    if (!p) {
      problems.push(`Offer "${o.id}" references unknown product "${o.productId}".`);
      continue;
    }
    if (p.registry.centralId !== o.centralProductId) {
      problems.push(`Offer "${o.id}": centralProductId "${o.centralProductId}" is not the product's confirmed central ID.`);
    }
    if (p.editions.length && !o.editionId) problems.push(`Offer "${o.id}" must name an edition of "${p.id}".`);
    if (o.editionId && !p.editions.some((e) => e.id === o.editionId)) problems.push(`Offer "${o.id}" references unknown edition "${o.editionId}".`);
    for (const g of o.grants) {
      if (g.edition !== "*" && !p.editions.some((e) => e.id === g.edition) && !(p.editions.length === 0 && g.edition === "default")) {
        problems.push(`Offer "${o.id}" grants unknown edition "${g.edition}".`);
      }
      const features = g.features ?? [];
      for (const f of features) {
        if (STAFF_PERMISSION.test(f)) problems.push(`Offer "${o.id}" grants "${f}": publishing and approval permissions are never sold.`);
      }
      if (new Set(features).size !== features.length) problems.push(`Offer "${o.id}" lists a feature twice.`);
      const granted = p.editions.find((e) => e.id === g.edition);
      if (granted && !granted.centralEditionKey) {
        // D2: HCG checks editions by their central key; an unmapped edition could never be checked.
        problems.push(`Offer "${o.id}" grants edition "${g.edition}", which has no central edition key.`);
      }
    }
    if (o.availableFrom && o.availableUntil && Date.parse(o.availableFrom) >= Date.parse(o.availableUntil)) problems.push(`Offer "${o.id}": availableFrom must be before availableUntil.`);
    if (o.windowAuthority === "hcg-payments" && (o.availableFrom || o.availableUntil)) problems.push(`Offer "${o.id}": its window is HCG Payments' (windowAuthority "hcg-payments"); remove availableFrom/availableUntil, the Store keeps no deadline of its own.`);
    if (o.customerTypes.includes("guest")) {
      if (o.kind !== "one-time") problems.push(`Offer "${o.id}": guest purchase is for one-time perpetual licences only (subscriptions are not approved).`);
      if (o.status === "approved-for-sale" && (!o.tax || !o.licence)) problems.push(`Offer "${o.id}": a guest offer approved for sale needs its tax and licence described.`);
      if (o.status === "approved-for-sale" && o.systemRequirements.length === 0) problems.push(`Offer "${o.id}": a guest offer approved for sale needs its system requirements (shown before payment).`);
    }
    const ents = o.licence?.entitlements ?? [];
    if (new Set(ents).size !== ents.length) problems.push(`Offer "${o.id}" lists a licence entitlement twice.`);
    for (const k of ents) {
      if (STAFF_PERMISSION.test(k)) problems.push(`Offer "${o.id}" carries "${k}": publishing and approval permissions are never sold.`);
      else {
        const why = entitlementKeyProblem(k, o);
        if (why) problems.push(`Offer "${o.id}": ${why}.`);
      }
    }
    if ((o.kind === "subscription") !== (o.interval !== null)) problems.push(`Offer "${o.id}": subscriptions need an interval, one-time offers must not have one.`);
    const pre = o.preorder;
    if (pre) {
      if (o.kind !== "one-time") problems.push(`Offer "${o.id}": pre-orders are for one-time perpetual licences only.`);
      if (pre.approved && (!pre.expectedDelivery || !pre.longStop)) problems.push(`Offer "${o.id}": an approved pre-order needs its expected delivery and long-stop date.`);
      if (pre.expectedDelivery && pre.longStop && Date.parse(pre.expectedDelivery) >= Date.parse(pre.longStop)) problems.push(`Offer "${o.id}": the pre-order long-stop must be after the expected delivery.`);
      if (pre.approved && pre.platforms.length === 0) problems.push(`Offer "${o.id}": an approved pre-order needs the platforms it is delivered for.`);
      if (pre.approved && !o.legalDocuments.includes("early-access-terms")) problems.push(`Offer "${o.id}": an approved pre-order needs the pre-order terms (legal document "early-access-terms").`);
    }
    if (o.status === "approved-for-sale" && !releasedEdition(catalogue, p, o.editionId) && !(pre?.approved)) {
      // Only an approved pre-order policy lets an unreleased product or edition be charged for.
      problems.push(`Offer "${o.id}" is approved for sale, but "${p.id}" has no approved current release for that edition and no approved pre-order policy.`);
    }
  }

  const seenArtifacts = new Set<string>();
  const liveArtifacts = artifacts.filter((a) => usable(a, "Protected artifact"));
  for (const a of liveArtifacts) {
    if (seenArtifacts.has(a.id)) problems.push(`Duplicate protected artifact id "${a.id}".`);
    seenArtifacts.add(a.id);
    const rel = releases.get(a.releaseId);
    if (!rel || rel.productId !== a.productId) {
      problems.push(`Protected artifact "${a.id}" references unknown release "${a.releaseId}" of "${a.productId}".`);
      continue;
    }
    const ca = rel.artifacts.find((x) => x.id === a.catalogueArtifactId);
    if (!ca) problems.push(`Protected artifact "${a.id}" references unknown catalogue artifact "${a.catalogueArtifactId}".`);
    else {
      if (ca.fileName !== a.fileName) problems.push(`Protected artifact "${a.id}" file name differs from the catalogue ("${ca.fileName}").`);
      if (ca.editionId !== a.editionId) problems.push(`Protected artifact "${a.id}" edition differs from the catalogue.`);
      if (ca.sha256 && ca.sha256 !== a.sha256) problems.push(`Protected artifact "${a.id}" SHA-256 differs from the catalogue.`);
    }
  }

  // A showcase shows prices only through offers; one it names that does not exist (here) is simply not shown.
  for (const p of catalogue.products) {
    for (const id of p.showcase?.licensing.offerIds ?? []) {
      const o = liveOffers.find((x) => x.id === id);
      if (!o) warnings.push(`Product "${p.id}" showcase names offer "${id}", which is not in the offer registry; it is not shown.`);
      else if (o.productId !== p.id) problems.push(`Product "${p.id}" showcase names offer "${id}" of another product ("${o.productId}").`);
    }
  }

  if (problems.length) throw new RegistryError(problems);
  return { catalogue, offers: liveOffers, artifacts: liveArtifacts, warnings };
}

/** The approved, designated current release of a product (never inferred from version numbers). */
export function currentReleaseOf(c: Catalogue, product: Product): Release | null {
  if (!product.currentReleaseId) return null;
  const r = c.releases.find((x) => x.id === product.currentReleaseId);
  return r && r.status === "approved" && r.productId === product.id ? r : null;
}

/**
 * Whether a product edition is released, so a pre-order for it can be delivered: an approved current release in the
 * catalogue, or files of a release approved through Ship to Store. Never inferred from a version number.
 */
export function productReleased(reg: Registry, product: Product, editionId: string | null): boolean {
  return releasedEdition(reg.catalogue, product, editionId) || (reg.published?.publishedFor(product.id, editionId).length ?? 0) > 0;
}

function releasedEdition(c: Catalogue, product: Product, editionId: string | null): boolean {
  const cur = currentReleaseOf(c, product);
  if (!cur) return false;
  return editionId === null || cur.artifacts.some((a) => a.editionId === editionId);
}

export function findProduct(reg: Registry, idOrSlug: string): Product | undefined {
  return reg.catalogue.products.find((p) => p.id === idOrSlug || p.slug === idOrSlug);
}

export function findEdition(product: Product, editionId: string | null | undefined): Edition | null {
  if (!editionId) return null;
  return product.editions.find((e) => e.id === editionId) ?? null;
}

/** HCG Repo product key → Store product and edition, from the catalogue's explicit mapping. */
export function findByRepoKey(reg: Registry, key: string): { product: Product; editionId: string | null } | null {
  for (const p of reg.catalogue.products) {
    const link = p.hcgRepo.find((l) => l.key === key);
    if (link) return { product: p, editionId: link.editionId };
  }
  return null;
}

/** Debian package identifier → Store product and edition. */
export function findByPackageId(reg: Registry, packageId: string): { product: Product; edition: Edition } | null {
  for (const p of reg.catalogue.products) {
    for (const e of p.editions) {
      if (e.identifiers.some((i) => i.kind === "debian-package" && i.value === packageId)) return { product: p, edition: e };
    }
  }
  return null;
}

/**
 * Where an offer's availability window stands at `now` (epoch ms). An offer whose window is HCG Payments'
 * (`windowAuthority: "hcg-payments"`) is resolved by `resolve` (offer-windows.ts); without one it is "unavailable".
 */
export function offerWindow(o: Pick<Offer, "availableFrom" | "availableUntil"> & Partial<Pick<Offer, "windowAuthority">>, now: number, resolve?: OfferWindowResolver): "upcoming" | "open" | "ended" | "unavailable" {
  if (o.windowAuthority === "hcg-payments") return resolve ? resolve(o as Offer, now).state : "unavailable";
  if (o.availableFrom && now < Date.parse(o.availableFrom)) return "upcoming";
  if (o.availableUntil && now >= Date.parse(o.availableUntil)) return "ended";
  return "open";
}

/** True only for an offer that may be sold right now: approved for sale and inside its availability window. */
export const offerOnSale = (o: Offer, now: number = Date.now(), resolve?: OfferWindowResolver): boolean => o.status === "approved-for-sale" && offerWindow(o, now, resolve) === "open";

/**
 * True while the offer is a pre-order: an approved pre-order policy and no commercial release confirmed by HCG
 * Payments (release-authority.ts). A pre-order is only ever placed through guest checkout, which records the pre-order
 * terms, consents and long-stop; the HCG Connect and package-manager checkouts never sell one as an ordinary purchase.
 */
export const currentPreorder = (reg: Pick<Registry, "release">, o: Offer, now: number): boolean =>
  !!o.preorder?.approved && reg.release?.(o.productId, now).state !== "released";

/**
 * True only for an offer that may be sold right now: on sale (offerOnSale) and its product not paused for release
 * verification (release-authority.ts). Every purchase path and every "purchasable" flag goes through this.
 */
export const offerSellable = (reg: Pick<Registry, "windows" | "salesPause">, o: Offer, now: number): boolean =>
  offerOnSale(o, now, reg.windows) && !reg.salesPause?.(o.productId, now);

/**
 * The window a public page shows. When HCG Payments' window is not known (unreachable, stale, inconsistent), a campaign
 * offer is shown without any date: the product's Founding offer (catalogue `showcase.founding.offerId`) as the current
 * announced price, the others as following it ("after the campaign"). Never purchasable then; `windowConfirmed: false`.
 */
export function displayWindow(o: Offer, now: number, resolve?: OfferWindowResolver, foundingOfferId: string | null = null): { window: "upcoming" | "open" | "ended"; windowConfirmed: boolean } {
  const w = offerWindow(o, now, resolve);
  if (w !== "unavailable") return { window: w, windowConfirmed: true };
  return { window: o.id === foundingOfferId ? "open" : "upcoming", windowConfirmed: false };
}

/** The window customers see: the offer's own dates, or HCG Payments' for an authority offer (null when unavailable). */
export function offerDates(o: Offer, now: number, resolve?: OfferWindowResolver): { availableFrom: string | null; availableUntil: string | null } {
  if (o.windowAuthority !== "hcg-payments") return { availableFrom: o.availableFrom, availableUntil: o.availableUntil };
  const w = resolve?.(o, now);
  return { availableFrom: w?.validFrom ?? null, availableUntil: w?.validUntil ?? null };
}

/** Approved, sellable offers for a product edition (inside their availability window), for HCG Connect customers. */
export function offersFor(reg: Registry, product: Product, editionId: string | null, now: number = Date.now()): Offer[] {
  return reg.offers.filter((o) => o.productId === product.id && o.editionId === editionId && o.customerTypes.includes("connected") && offerSellable(reg, o, now) && !currentPreorder(reg, o, now));
}

/** Every offer that was approved for sale for this edition, whatever its window: purchase history must outlive an offer's end. */
export function offersEverSold(reg: Registry, product: Product, editionId: string | null): Offer[] {
  return reg.offers.filter((o) => o.productId === product.id && o.editionId === editionId && o.status === "approved-for-sale");
}

/**
 * Offers shown publicly for a product: announced or approved, not yet ended. `purchasable` is true only for an offer
 * on sale while checkout is available; an announced offer never is.
 */
export function publicOffers(reg: Registry, product: Product, now: number, checkoutAvailable: boolean) {
  return reg.offers
    .filter((o) => o.productId === product.id && (o.status === "announced" || o.status === "approved-for-sale") && offerWindow(o, now, reg.windows) !== "ended")
    .map((o) => ({
      id: o.id, title: o.title, editionId: o.editionId, kind: o.kind, interval: o.interval, currency: o.currency, unitAmount: o.unitAmount,
      status: o.status as "announced" | "approved-for-sale", ...offerDates(o, now, reg.windows),
      ...displayWindow(o, now, reg.windows, product.showcase?.founding?.offerId ?? null), purchasable: checkoutAvailable && o.customerTypes.includes("connected") && offerSellable(reg, o, now) && !currentPreorder(reg, o, now),
      /** Release verification (release-authority.ts): the offer stays listed with its real dates, but cannot be bought. */
      salesPaused: reg.salesPause?.(o.productId, now)?.reason ?? null,
    }));
}

/** Edition key used for entitlements. Products without editions use "default". */
export function editionKey(editionId: string | null | undefined): string {
  return editionId ?? "default";
}
