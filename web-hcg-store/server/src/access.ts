/**
 * One access decision used by every surface (Store website, HCG Repo website, Sileo payment API),
 * so ownership is always reported the same way everywhere.
 */
import type { StoreConfig } from "./config";
import type { EntitlementAuthority } from "./entitlements";
import { currentReleaseOf, findEdition, offersFor, type Offer, type ProtectedArtifact, type PublishedFileMeta, type Registry } from "./registry";
import type { SessionStore, Session } from "./sessions";
import type { Product } from "../../src/domain/schema";

export const DOWNLOADS_NOT_AVAILABLE = "Downloads are not available yet.";

export type AccessState = "signed-out" | "owned" | "free" | "not-owned" | "not-for-sale" | "unavailable";

export interface PublicOffer {
  id: string;
  title: string;
  kind: Offer["kind"];
  interval: Offer["interval"];
  currency: string;
  unitAmount: number;
  /** Editions a purchase grants, as configured in the licence. */
  grants: string[];
  testOnly: boolean;
}

export interface EditionAccess {
  productId: string;
  editionId: string | null;
  state: AccessState;
  signedIn: boolean;
  owned: boolean;
  /** Offers approved for sale. Prices are server-authoritative. */
  offers: PublicOffer[];
  checkoutReady: boolean;
  checkoutUnavailableReason: string | null;
  downloadsAvailable: boolean;
  downloadsMessage: string;
  /** Files the person may download now; only when downloadsAvailable. */
  artifacts: AccessFile[];
  /** No HCG account is needed to download these files (product approved for downloads without an account). */
  anonymous?: boolean;
  /** A free testing period is open for this edition: free to download with an HCG account until endsAt (ms). */
  freeTesting?: { endsAt: number } | null;
  message: string | null;
}

/** A downloadable file with the public facts shown beside its button (published releases only). */
export interface AccessFile {
  id: string;
  fileName: string;
  releaseId: string;
  details?: PublishedFileMeta | null;
}

export interface AccessDeps {
  cfg: StoreConfig;
  registry: Registry;
  authority: EntitlementAuthority;
  sessions: SessionStore;
  paymentsReady: boolean;
  /** The server clock (offer windows); wall-clock time when absent. */
  now?: () => number;
}

export function publicOffer(o: Offer): PublicOffer {
  return {
    id: o.id,
    title: o.title,
    kind: o.kind,
    interval: o.interval,
    currency: o.currency,
    unitAmount: o.unitAmount,
    grants: o.grants.map((g) => g.edition),
    testOnly: o.testOnly,
  };
}

export function deliverableArtifacts(reg: Registry, product: Product, editionId: string | null): ProtectedArtifact[] {
  const fromRegistry = reg.artifacts.filter((a) => {
    if (a.productId !== product.id || a.editionId !== editionId || !a.deliveryApproved) return false;
    const rel = reg.catalogue.releases.find((r) => r.id === a.releaseId);
    return !!rel && rel.status === "approved";
  });
  // Ship to Store releases count only after a person approved them for public delivery in the Store.
  return [...fromRegistry, ...(reg.published?.publishedFor(product.id, editionId) ?? [])];
}

/**
 * @param session  An already re-confirmed session (see SessionStore.ensureFresh), or null.
 * @param sessionUnavailable  HCG Connect could not be reached to re-confirm the session.
 */
export async function decideAccess(
  deps: AccessDeps,
  product: Product,
  editionId: string | null,
  session: Session | null,
  sessionUnavailable = false,
): Promise<EditionAccess> {
  const { cfg, registry, authority } = deps;
  const offers = offersFor(registry, product, editionId, deps.now?.() ?? Date.now()).map(publicOffer);
  const released = !!currentReleaseOf(registry.catalogue, product);
  const centralId = product.registry.centralId;

  let checkoutUnavailableReason: string | null = null;
  if (!offers.length) checkoutUnavailableReason = released ? "Not for sale yet." : "Coming soon. Not for sale before release.";
  else if (!deps.paymentsReady) checkoutUnavailableReason = "Checkout is not available yet.";

  const base: EditionAccess = {
    productId: product.id,
    editionId,
    state: "signed-out",
    signedIn: false,
    owned: false,
    offers,
    checkoutReady: offers.length > 0 && deps.paymentsReady,
    checkoutUnavailableReason,
    downloadsAvailable: false,
    downloadsMessage: DOWNLOADS_NOT_AVAILABLE,
    artifacts: [],
    message: null,
    freeTesting: (() => {
      const w = registry.published?.freeWindowFor?.(product.id, editionId);
      return w ? { endsAt: w.endsAt } : null;
    })(),
  };

  // Downloads without an account: only for products the founder approved for it, and only their free public files.
  const files = (list: ProtectedArtifact[]) => list.map((a) => ({ id: a.id, fileName: a.fileName, releaseId: a.releaseId, details: registry.published?.publishedMeta(a.id) ?? null }));
  if (!session && cfg.freeDownloads && cfg.anonymousFreeProducts.includes(product.id)) {
    const free = registry.published?.freePublicFor(product.id, editionId) ?? [];
    if (free.length) {
      return {
        ...base,
        state: "free",
        anonymous: true,
        downloadsAvailable: true,
        downloadsMessage: "Free download. No HCG account or payment needed.",
        artifacts: files(free),
      };
    }
  }
  if (sessionUnavailable) return { ...base, state: "unavailable", message: "Your access could not be checked right now. Try again shortly." };
  if (!session) return { ...base, message: "Sign in with HCG Connect to check access." };

  const signedIn = { ...base, signedIn: true };
  // A release a person approved in HCG Store as public AND free is available to every signed-in HCG account
  // (HCG Repo's sign-in-only "connect" level). It is not ownership: owned stays false, and only those files count.
  const freeFiles = registry.published?.freePublicFor(product.id, editionId) ?? [];
  const freeAccess = (): EditionAccess => {
    const available = cfg.freeDownloads;
    return {
      ...signedIn,
      state: "free",
      downloadsAvailable: available,
      downloadsMessage: available ? (signedIn.freeTesting ? "Free during public testing, with your HCG account." : "Free with your HCG account.") : DOWNLOADS_NOT_AVAILABLE,
      artifacts: available ? files(freeFiles) : [],
    };
  };
  if (!centralId) {
    // Without a confirmed central product ID no entitlement can exist for this product.
    if (freeFiles.length) return freeAccess();
    return { ...signedIn, state: offers.length ? "not-owned" : "not-for-sale" };
  }
  const check = await authority.check(
    { sub: session.sub, accessToken: session.accessToken },
    { centralProductId: centralId, editionId, centralEditionKey: findEdition(product, editionId)?.centralEditionKey ?? null },
  );
  if (check.status !== "granted" && freeFiles.length) return freeAccess();
  if (check.status === "unavailable") {
    return { ...signedIn, state: "unavailable", message: "Your access could not be checked right now. Nothing has changed; try again shortly." };
  }
  if (check.status === "not-granted") return { ...signedIn, state: offers.length ? "not-owned" : "not-for-sale" };

  // With only free-testing downloads switched on, an owner (licence, purchase, Founder/Owner grant) gets exactly the
  // free files anyone signed in gets, and nothing else.
  const ownedFiles = cfg.protectedDownloads ? deliverableArtifacts(registry, product, editionId) : cfg.freeDownloads ? freeFiles : [];
  const downloadsAvailable = ownedFiles.length > 0;
  return {
    ...signedIn,
    state: "owned",
    owned: true,
    downloadsAvailable,
    downloadsMessage: downloadsAvailable ? "Available to your HCG account." : DOWNLOADS_NOT_AVAILABLE,
    artifacts: downloadsAvailable ? files(ownedFiles) : [],
  };
}

/** Whether this access decision lets the person download this exact file now. */
export function mayDownload(access: EditionAccess, artifactId: string): boolean {
  return (access.owned || access.state === "free") && access.downloadsAvailable && access.artifacts.some((a) => a.id === artifactId);
}

export function editionIdsOf(product: Product): (string | null)[] {
  return product.editions.length ? product.editions.map((e) => e.id) : [null];
}

export function validEdition(product: Product, editionId: string | null): boolean {
  return product.editions.length ? !!findEdition(product, editionId) : editionId === null;
}
