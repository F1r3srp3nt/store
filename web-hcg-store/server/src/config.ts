/**
 * HCG Store server configuration. Read from environment variables only (never from VITE_ variables,
 * which end up in the public bundle). Unsafe combinations are refused at start-up.
 *
 * The defaults are deliberately closed: no sign-in, no payments, no protected downloads.
 */
import { PUBLISHING_APP_IDS, type PublishingApp } from "../../src/domain/publishing-clients";
import type { GrantSettings } from "./grants";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { VerificationKeySchema, type VerificationKey } from "./licensing";

export type StoreMode = "test" | "production";

export interface HcgConnectSettings {
  /** Exact issuer, e.g. https://<project>.supabase.co/auth/v1 */
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  /** Public client ID issued centrally by HCG. HCG Store never registers clients itself. */
  clientId: string;
  /** Exact redirect URI registered for that client, e.g. https://store.hakmicapitalgroup.com/auth/callback */
  redirectUri: string;
  scopes: string;
}

export interface HcgPaymentsSettings {
  /** Base URL of the HCG Payments server, e.g. http://127.0.0.1:8790 in the local test environment. */
  url: string;
  clientId: string;
  /** The Store server's HCG Payments client secret. Never logged or returned. */
  secret: string;
}

export interface EcosystemSettings {
  /** Base URL of HCG's ecosystem API, e.g. https://beta.hakmicapitalgroup.com/api/public/ecosystem/v1 */
  baseUrl: string;
}

export interface StoreConfig {
  mode: StoreMode;
  /** Public origin of the Store (scheme + host [+ port]); used for cookies, CSRF checks and links. */
  publicOrigin: string;
  /** Public origin of HCG Repo, allowed to read access state with credentials (CORS). */
  repoOrigins: string[];
  port: number;
  host: string;
  dataDir: string;
  /** Daily consistent copies of the database (backup.ts); null = off. */
  backup: { dir: string; keep: number } | null;
  /** Built single-page app to serve (dist/). Empty = API only. */
  staticDir: string;
  catalogueDir: string;
  offersFile: string;
  /** TEST MODE ONLY: the simulated HCG Payments' offer windows (offer-windows.ts); never read with HCG Payments. */
  simulatedPaymentsOffersFile: string;
  artifactsFile: string;
  /** Private directory holding protected files. Never inside staticDir. */
  artifactStorageDir: string;
  /** 32-byte key: seals stored tokens and signs short-lived download URLs. */
  secretKey: Buffer;
  hcgConnect: HcgConnectSettings | null;
  ecosystem: EcosystemSettings | null;
  /**
   * HCG's purchase grant endpoint (decision D5, PROPOSED). The environment is this server's mode;
   * the credential is bound to it by HCG. Null = verified purchases are not reported to HCG.
   */
  grants: GrantSettings | null;
  /** "test-ledger" exists only in test mode; "hcg-ecosystem" asks HCG's API. */
  entitlementAuthority: "none" | "test-ledger" | "hcg-ecosystem";
  /**
   * "test": the Store's own TEST provider (test mode only). "hcg-payments": HCG Payments orchestrates checkout (Stripe
   * test mode) and HCG's licensing grants ownership (test mode only until the founder approves live payments).
   */
  paymentProvider: "none" | "test" | "hcg-payments";
  testPaymentWebhookSecret: string | null;
  /** HCG Payments (provider "hcg-payments" only). */
  hcgPayments: HcgPaymentsSettings | null;
  /** Guest commerce (guest-commerce.ts, docs/GUEST-COMMERCE.md). Off unless HCG_STORE_GUEST_COMMERCE=test (test mode only). */
  guestCommerce: GuestCommerceSettings;
  /** Launch switch for protected file delivery. Off unless explicitly enabled. */
  /** Entitlement-based (licensed, purchased, owner) downloads: HCG_STORE_PROTECTED_DOWNLOADS=enabled only. */
  protectedDownloads: boolean;
  /**
   * Free public releases during an active free testing window (or of a permanently free edition):
   * HCG_STORE_PROTECTED_DOWNLOADS=free-testing-only or enabled. Never opens anything that needs a licence.
   */
  freeDownloads: boolean;
  /**
   * Products whose free public releases anyone may download WITHOUT an HCG account (HCG_STORE_ANONYMOUS_FREE_PRODUCTS,
   * comma-separated catalogue product IDs). Only files of releases a person approved as public AND free and published,
   * that are current, available and free right now (permanently free edition or open free window). Never a licensed,
   * paid or internal file, and no other product. Empty = every download needs an HCG account (the default).
   */
  anonymousFreeProducts: string[];
  /** How old a central session confirmation may be before a protected action re-confirms it. */
  sessionRecheckSeconds: number;
  sessionIdleSeconds: number;
  sessionAbsoluteSeconds: number;
  downloadUrlTtlSeconds: number;
  /** HCG Repo product pages; used for links only. */
  repoBaseUrl: string;
  /**
   * HCG Repo server-to-server contract (repo-s2s.ts): HMAC key shared with HCG Repo's servers. Off (null) unless both
   * HCG_STORE_REPO_S2S_KEY_ID and HCG_STORE_REPO_S2S_SECRET (a Fly secret, 32+ bytes base64) are set.
   */
  repoS2s: { keyId: string; secret: Buffer } | null;
  publishing: PublishingSettings;
  /** Privacy Centre governance (privacy-governance.ts, docs/privacy/CONTRACTS.md). */
  privacy: {
    /** HCG_STORE_PRIVACY_GATE: "enforce" (default) refuses approval and publication of a public release without a covering approved privacy declaration; "report" only warns. */
    gate: "enforce" | "report";
    /** HCG_STORE_PRIVACY_REQUESTS=enabled accepts privacy requests from signed-in people online. Off by default until the founder approves. */
    requestsEnabled: boolean;
  };
  /** Package-manager payment provider (sileo.ts). Its profile and availability are set in the Payment Provider Studio. */
  sileo: {
    /**
     * HCG_STORE_SILEO_PUBLIC_APPROVED=founder-approved: the Studio may make the provider available to every HCG account.
     * Without it "public" runs as internal testing (Founder and HCG Store staff only), in test mode too.
     */
    publicApproved: boolean;
  };
}

/**
 * Guest commerce: purchases with an email address only (no HCG account), paid through HCG Payments
 * (contract hcg.store-payments/1) and licensed with Store-signed offline licences (hcg.license/1).
 */
export interface GuestCommerceSettings {
  enabled: boolean;
  /**
   * St-9: HCG_STORE_GUEST_COMMERCE=live (production only). The server refuses to start unless every readiness
   * condition in liveGuestCommerceProblems holds, including the founder's explicit approval. Off by default.
   */
  live: boolean;
  /** "simulated": the Store's own simulated payment service (test mode only). "hcg-payments": HCG Payments' store-orders API. */
  gateway: "simulated" | "hcg-payments";
  /** HMAC key HCG Payments signs its payment events to the Store with (never a payment provider key). */
  eventsSecret: Buffer | null;
  /**
   * Ed25519 licence-signing key, from HCG_STORE_LICENSE_SIGNING_KEY (PEM in a platform secret, e.g. a Fly secret: kept
   * off the data volume and its snapshots) or HCG_STORE_LICENSE_SIGNING_KEY_FILE. Test mode without either: an
   * ephemeral "test-" key. docs/LICENCE-KEY-CEREMONY.md.
   */
  licenseKey: { kid: string; privateKeyPem: string } | null;
  /** The restricted canary licence (licence-ceremony.ts): operator command only, explicitly authorised. */
  licenceCanary: boolean;
  /**
   * LC-F27: the non-commercial verification licence (licence-ceremony.ts): one hcg-lifeos production licence for an
   * HCG-controlled Mac, issued by the operator command only, never sold, never tied to an order or payment, revoked
   * after verification. HCG_STORE_VERIFICATION_LICENCE=authorized; outside test mode also
   * HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved and a configured (production) signing key.
   */
  licenceVerification: boolean;
  /**
   * St-7: whether a guest may add (claim) their purchases into an HCG Connect account. HCG_STORE_GUEST_CLAIMS=enabled;
   * off by default, and refused with live guest commerce until the founder approves account linking. While off, the
   * claim endpoint answers 403 claim_not_available and the storefront shows no linking controls or promises.
   * Recovery, ownership and purchases already claimed are unaffected.
   */
  claimsEnabled: boolean;
  /**
   * St-10 (HCG Payments STORE-INTEGRATION-002 Q2): "at-fulfilment" (default) needs a licence-signing key before guest
   * commerce is ready. "deferred-until-release" (HCG_STORE_LICENCE_ISSUANCE) runs with no signing key: only
   * pre-orders of unreleased products can be bought (everything else is refused at order time, before any payment),
   * and no licence is issued until the key ceremony configures a key before the release (Gate B). Choosing it is a
   * founder decision: it relaxes the safeguard that a key exists before any sale.
   */
  licenceIssuance: "at-fulfilment" | "deferred-until-release";
  /**
   * St-4: the never-paid verification offer (verification-offer.ts). Null unless HCG_STORE_VERIFICATION_OFFER=authorized
   * with the founder's authorization reference (HCG_STORE_VERIFICATION_AUTHORIZATION_REF) and HCG's support address as
   * its only identity (HCG_STORE_VERIFICATION_EMAIL).
   */
  verificationOffer: { authorizationRef: string; email: string } | null;
  /**
   * Public keys (no private key) still valid for verification besides the current signer, from
   * HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: retired keys and the announced next key (docs/contracts/hcg-license-v1.md).
   */
  verificationKeys: VerificationKey[];
  /** "test-capture": recovery mail is kept in the database for tests; "none": no approved mail service (nothing is sent). */
  mail: "none" | "test-capture";
  /** Version of the purchase terms a guest accepts when no legal registry is configured (tests only). */
  termsVersion: string;
  /**
   * HCG_STORE_LEGAL_DIR: the legal workspace (legal/registry.json and the texts it lists). When set, checkout shows and
   * records the exact document versions (server/src/legal.ts); live mode then needs approved, active texts.
   */
  legalDir: string | null;
  /**
   * Whether HCG Payments accepts orders placed WITHOUT consent to immediate delivery (terms.delivery_consent=false,
   * delivered after the withdrawal period). The simulated gateway does; HCG Payments only once the contract
   * amendment in docs/contracts/hcg-store-payments-v1.md is agreed (HCG_STORE_PAYMENTS_DEFERRED_DELIVERY=agreed).
   */
  paymentsAcceptDeferredDelivery: boolean;
  /**
   * Whether HCG Payments accepts paid pre-orders (LIFEOS-PREORDER-001): `terms.delivery_consent=false` with
   * `delivery_mode: "at-release"`, its pre-order catalogue entry for the product (release and long-stop dates), the
   * `fulfilment.released` event and the cancellation endpoint (docs/PREORDERS.md). The simulated gateway does; HCG
   * Payments only once that is qualified against the Store and the founder approves (HCG_STORE_PAYMENTS_PREORDERS=agreed).
   * Without it no paid pre-order can start (nothing is charged).
   */
  paymentsAcceptPreorders: boolean;
  /**
   * HCG_STORE_TEST_CHECKOUT_ORIGINS (test mode only): exact origins of a LOCAL simulated Stripe Checkout page that HCG
   * Payments' test environment returns (e.g. http://127.0.0.1:8793). Exact origin match, no wildcards; refused outside
   * test mode. Production only ever redirects to https://checkout.stripe.com.
   */
  testCheckoutOrigins: string[];
}

/**
 * Ship to Store (release publishing). Off unless HCG_STORE_PUBLISHING=enabled. Who may publish or approve is
 * decided by HCG's entitlement authority (central permission IDs), never by the Store.
 */
export interface PublishingSettings {
  enabled: boolean;
  /** HCG Connect client IDs whose access tokens may call the publishing API (e.g. HCG Executable Maker). */
  clientIds: string[];
  /** Allow-listed client ID → the HCG desktop app it belongs to (upload source only; grants nothing). */
  clientApps: Record<string, PublishingApp>;
  /** "uploads": private drafts, uploads and submission only; "enabled": also approval, publication and delivery. */
  mode: "disabled" | "uploads" | "enabled";
  /** Approval, publication and delivery of published releases (mode "enabled" only). */
  publicationEnabled: boolean;
  /**
   * HCG_STORE_PUBLICATION_PRODUCTS: when set, approval, publication and customer delivery of published releases are
   * limited to these catalogue product IDs (comma-separated). Every other product stays uploads-only: drafts and
   * uploads keep working, nothing is approved, published or delivered. Empty = no product limit.
   */
  publicationProducts: string[];
  /** Central permission checked for publishing (edition = Store product ID, or "*" for every product). */
  publisherCentralId: string | null;
  /** Central permission checked for approving releases (edition = Store product ID, or "*"). */
  approverCentralId: string | null;
  /** Central permission checked for publishing an approved release (making it public). Separate from approval. */
  publicationCentralId: string | null;
  /**
   * Central permission for Pricing and Offers (free testing periods) from HCG Store Manager or the browser. Unset (the
   * default) = those routes are off and free testing periods stay operator-only. Must be the key HCG issues.
   */
  offersCentralId: string | null;
  /** Central permission for Store administration (browser Control Center); null: nobody is an administrator. */
  adminCentralId: string | null;
  /**
   * HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID (proposed central ID store.privacy.review): may approve product privacy
   * declarations (a person only, personal grant). Unset: only a person HCG confirms as Founder for HCG Store approves.
   */
  privacyReviewerCentralId: string | null;
  /** HCG_STORE_PRIVACY_REQUESTS_CENTRAL_ID (proposed store.privacy.requests): handles privacy requests. Unset: nobody does. */
  privacyRequestsCentralId: string | null;
  maxUploadBytes: number;
  uploadUrlTtlSeconds: number;
  chunkBytes: number;
  /** Total bytes of release files the Store keeps (all releases, staging included); null = no quota. */
  storageQuotaBytes: number | null;
  /** Requests per minute per signed-in person for the management API (upload chunks have their own, higher limit). */
  adminRatePerMinute: number;
  /**
   * Device-aware authorisation (future HCG UEM). Only "off" is accepted until HCG UEM is implemented, reviewed and
   * approved; the operations it would cover are listed in docs/ADMINISTRATION.md.
   */
  devicePolicy: "off";
  /**
   * HCG_STORE_FOUNDER_WEB_EXCEPTIONS: "central-founder" (default) lets the Founder record the founder-operated exception
   * for their own release on the website, only while HCG's /me and /access confirm the Founder policy for HCG Store;
   * "off" keeps it to the operator path.
   */
  founderWebExceptions: "central-founder" | "off";
}

/**
 * HCG Connect clients issued for local development only (not secrets). Production refuses them, so
 * a development configuration can never be deployed by mistake.
 * - af487795-…: "hcg-store-web-development", redirect http://127.0.0.1:8787/auth/callback (16 Nov 2026).
 */
export const DEVELOPMENT_CLIENT_IDS = ["af487795-ead1-4671-8b09-76301762ee2c"];

/**
 * HCG's synthetic STAGING backend (main site docs/staging/handoffs/hcg-store-web.md and hcg-store-manager.md,
 * 2 Dec 2026). Synthetic accounts only. A test Store may trust it; production never does, and a staging Store never
 * talks to production HCG. Not secrets: public clients, no client secret.
 * - 11f1d8dd-…: HCG Store's staging web client ("hcg-store-web-development"), callback http://127.0.0.1:8787/auth/callback.
 * - 2bf540c6-…: HCG Store Manager's staging client ("hcg-store-manager-macos-testing"), loopbacks 127.0.0.1:47830-47832.
 */
export const STAGING_HCG = {
  issuer: "https://pkpbtkucqecpuphcwouz.supabase.co/auth/v1",
  issuerHost: "pkpbtkucqecpuphcwouz.supabase.co",
  apiHost: "migration.hakmicapitalgroup.com",
  storeWebClientId: "11f1d8dd-82ed-4a4d-be69-2b11fd8a2d83",
  storeManagerClientId: "2bf540c6-9313-428f-b60b-f6c40e4fa595",
} as const;
const STAGING_CLIENT_IDS: string[] = [STAGING_HCG.storeWebClientId, STAGING_HCG.storeManagerClientId];
/** Production HCG Connect and HCG's production central API (fly.toml). */
const PRODUCTION_HCG_HOSTS = ["qggdyzoydveafkmjgkpq.supabase.co", "beta.hakmicapitalgroup.com", "hakmicapitalgroup.com", "www.hakmicapitalgroup.com"];
const PRODUCTION_STORE_HOSTS = ["store.hakmicapitalgroup.com", "hcg-store.fly.dev"];

/** Which HCG backend an issuer belongs to (decided by the issuer alone). */
export function hcgEnvironmentOf(issuer: string | null | undefined): "production" | "staging" | "other" | null {
  if (!issuer) return null;
  let host = "";
  try { host = new URL(issuer).host; } catch { return "other"; }
  return host === STAGING_HCG.issuerHost ? "staging" : PRODUCTION_HCG_HOSTS.includes(host) ? "production" : "other";
}
const hostOf = (u: string | null | undefined) => { try { return u ? new URL(u).host : ""; } catch { return ""; } };

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`HCG Store server configuration refused:\n- ${problems.join("\n- ")}`);
  }
}

type Env = Record<string, string | undefined>;

function httpsUrl(value: string | undefined, name: string, problems: string[], allowLoopbackHttp: boolean): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(allowLoopbackHttp && loopback && u.protocol === "http:")) {
      problems.push(`${name} must use https.`);
      return null;
    }
    if (u.username || u.password) {
      problems.push(`${name} must not contain credentials.`);
      return null;
    }
    return u.toString();
  } catch {
    problems.push(`${name} is not a valid URL.`);
    return null;
  }
}

function origin(value: string, name: string, problems: string[], allowLoopbackHttp: boolean): string | null {
  const u = httpsUrl(value, name, problems, allowLoopbackHttp);
  return u ? new URL(u).origin : null;
}

/**
 * Customer e-mail transports approved for production (St-2). None is wired yet, so live guest commerce cannot start:
 * customers must receive their order confirmation and recovery codes.
 */
export const PRODUCTION_MAIL_TRANSPORTS: readonly string[] = [];

/**
 * St-9: the readiness conditions for live guest commerce, each as a problem when unmet. Static configuration only;
 * the legal texts and the database are checked again when the server starts (guest-commerce.ts, liveStartupProblems).
 */
export function liveGuestCommerceProblems(
  env: Env,
  s: { test: boolean; gateway: string; hcgPayments: boolean; mail: string; claims: string; licenceKey: { kid: string } | null; licenceIssuance?: string },
  approvedMailTransports: readonly string[] = PRODUCTION_MAIL_TRANSPORTS,
): string[] {
  const p: string[] = [];
  const need = (ok: boolean, msg: string) => void (ok || p.push(`Live guest commerce: ${msg}`));
  need(!s.test, "only in production mode (HCG_STORE_MODE=production). Test mode uses HCG_STORE_GUEST_COMMERCE=test.");
  need(env.HCG_STORE_GUEST_COMMERCE_APPROVED === "founder-approved", "commercial activation needs the founder's explicit authorization (HCG_STORE_GUEST_COMMERCE_APPROVED=founder-approved).");
  need(s.gateway === "hcg-payments" && s.hcgPayments, "HCG Payments must be the payment provider (HCG_STORE_GUEST_PAYMENTS=hcg-payments with HCG_STORE_PAYMENTS_URL, _CLIENT_ID and _CLIENT_SECRET).");
  need(!env.HCG_STORE_PAYMENTS_URL || env.HCG_STORE_PAYMENTS_URL.startsWith("https://"), "HCG_STORE_PAYMENTS_URL must be https.");
  need(!!env.HCG_STORE_PAYMENTS_EVENTS_SECRET, "HCG_STORE_PAYMENTS_EVENTS_SECRET must be set (the key HCG Payments signs its events with).");
  need(!!env.HCG_STORE_LEGAL_DIR?.trim(), "the approved legal documents must be configured (HCG_STORE_LEGAL_DIR).");
  need(approvedMailTransports.includes(s.mail), "customer confirmation e-mails need an approved production mail transport (St-2); none is configured.");
  need(s.claims === "disabled", "account linking stays off at the opening (HCG_STORE_GUEST_CLAIMS must be disabled).");
  need(env.HCG_STORE_PAYMENTS_DEFERRED_DELIVERY === "agreed", "deferred delivery must be enabled (HCG_STORE_PAYMENTS_DEFERRED_DELIVERY=agreed).");
  need(env.HCG_STORE_PAYMENTS_PREORDERS === "agreed", "paid pre-orders must be agreed with HCG Payments (HCG_STORE_PAYMENTS_PREORDERS=agreed).");
  need((!!s.licenceKey && !s.licenceKey.kid.startsWith("test-")) || (!s.licenceKey && s.licenceIssuance === "deferred-until-release"), "a production licence-signing key must be configured (docs/LICENCE-KEY-CEREMONY.md), or licence issuance deferred until the release (HCG_STORE_LICENCE_ISSUANCE=deferred-until-release, a founder decision).");
  need(!!env.HCG_STORE_SECRET_KEY, "HCG_STORE_SECRET_KEY must be set: sealed customer data must stay readable across restarts.");
  const dir = env.HCG_STORE_DATA_DIR ?? "";
  need(dir.startsWith("/") && dir !== ":memory:", "HCG_STORE_DATA_DIR must be an absolute path to the production database volume.");
  need(!env.HCG_STORE_SIMULATED_PAYMENTS_OFFERS_FILE, "no simulated-payments settings may be present.");
  return p;
}

export function parseStoreConfig(env: Env): StoreConfig {
  const problems: string[] = [];
  const mode: StoreMode = env.HCG_STORE_MODE === "test" ? "test" : "production";
  if (env.HCG_STORE_MODE && !["test", "production"].includes(env.HCG_STORE_MODE)) {
    problems.push(`HCG_STORE_MODE must be "test" or "production".`);
  }
  const test = mode === "test";

  const publicOrigin = origin(env.HCG_STORE_PUBLIC_ORIGIN ?? (test ? "http://127.0.0.1:8787" : ""), "HCG_STORE_PUBLIC_ORIGIN", problems, test) ?? "";
  if (!publicOrigin && !test) problems.push("HCG_STORE_PUBLIC_ORIGIN is required.");
  const repoOrigins = (env.HCG_STORE_REPO_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((o) => origin(o, "HCG_STORE_REPO_ORIGINS", problems, test))
    .filter((o): o is string => !!o);

  let repoS2s: StoreConfig["repoS2s"] = null;
  if (env.HCG_STORE_REPO_S2S_KEY_ID || env.HCG_STORE_REPO_S2S_SECRET) {
    const keyId = (env.HCG_STORE_REPO_S2S_KEY_ID ?? "").trim();
    const secret = Buffer.from(env.HCG_STORE_REPO_S2S_SECRET ?? "", "base64");
    if (!/^[A-Za-z0-9._-]{3,64}$/.test(keyId)) problems.push("HCG_STORE_REPO_S2S_KEY_ID must be 3-64 letters, digits, . _ or -.");
    if (secret.length < 32) problems.push("HCG_STORE_REPO_S2S_SECRET must be at least 32 bytes, base64-encoded (a Fly secret, never in fly.toml).");
    repoS2s = { keyId, secret };
  }
  let secretKey: Buffer;
  if (env.HCG_STORE_SECRET_KEY) {
    secretKey = Buffer.from(env.HCG_STORE_SECRET_KEY, "base64");
    if (secretKey.length !== 32) problems.push("HCG_STORE_SECRET_KEY must be 32 bytes, base64-encoded.");
  } else if (test) {
    secretKey = randomBytes(32);
  } else {
    secretKey = Buffer.alloc(32);
    problems.push("HCG_STORE_SECRET_KEY is required in production.");
  }

  const connectFields = {
    issuer: env.HCG_CONNECT_ISSUER,
    authorizationEndpoint: env.HCG_CONNECT_AUTHORIZATION_ENDPOINT,
    tokenEndpoint: env.HCG_CONNECT_TOKEN_ENDPOINT,
    jwksUri: env.HCG_CONNECT_JWKS_URI,
    clientId: env.HCG_CONNECT_CLIENT_ID,
    redirectUri: env.HCG_CONNECT_REDIRECT_URI,
  };
  const setCount = Object.values(connectFields).filter(Boolean).length;
  let hcgConnect: HcgConnectSettings | null = null;
  if (setCount > 0 && setCount < Object.keys(connectFields).length) {
    const missing = Object.entries(connectFields)
      .filter(([, v]) => !v)
      .map(([k]) => k);
    problems.push(`HCG Connect is partly configured; missing: ${missing.join(", ")}.`);
  } else if (setCount > 0) {
    const issuer = httpsUrl(connectFields.issuer, "HCG_CONNECT_ISSUER", problems, test);
    const authorizationEndpoint = httpsUrl(connectFields.authorizationEndpoint, "HCG_CONNECT_AUTHORIZATION_ENDPOINT", problems, test);
    const tokenEndpoint = httpsUrl(connectFields.tokenEndpoint, "HCG_CONNECT_TOKEN_ENDPOINT", problems, test);
    const jwksUri = httpsUrl(connectFields.jwksUri, "HCG_CONNECT_JWKS_URI", problems, test);
    const redirectUri = httpsUrl(connectFields.redirectUri, "HCG_CONNECT_REDIRECT_URI", problems, test);
    if (!test && DEVELOPMENT_CLIENT_IDS.includes(connectFields.clientId ?? "")) {
      problems.push("HCG_CONNECT_CLIENT_ID is HCG Store's development client. Production needs its own client, issued for the production callback.");
    }
    if (redirectUri && publicOrigin && new URL(redirectUri).origin !== publicOrigin) {
      problems.push("HCG_CONNECT_REDIRECT_URI must be on HCG_STORE_PUBLIC_ORIGIN.");
    }
    if (issuer && authorizationEndpoint && tokenEndpoint && jwksUri && redirectUri) {
      hcgConnect = {
        // The issuer is compared exactly with the token's `iss`; keep it as configured (no trailing slash added).
        issuer: connectFields.issuer!,
        authorizationEndpoint,
        tokenEndpoint,
        jwksUri,
        clientId: connectFields.clientId!,
        redirectUri,
        scopes: env.HCG_CONNECT_SCOPES ?? "openid email profile",
      };
    }
  }

  const ecosystemUrl = httpsUrl(env.HCG_ECOSYSTEM_API_URL, "HCG_ECOSYSTEM_API_URL", problems, test);
  const ecosystem = ecosystemUrl ? { baseUrl: ecosystemUrl.replace(/\/$/, "") } : null;

  const grantUrl = httpsUrl(env.HCG_STORE_GRANT_API_URL, "HCG_STORE_GRANT_API_URL", problems, test);
  const grantCredential = env.HCG_STORE_GRANT_CREDENTIAL;
  let grants: GrantSettings | null = null;
  if (!!grantUrl !== !!grantCredential) {
    problems.push("HCG_STORE_GRANT_API_URL and HCG_STORE_GRANT_CREDENTIAL must be set together.");
  } else if (grantUrl && grantCredential) {
    // The value is never repeated in an error message.
    if (grantCredential.length < 32 || /\s/.test(grantCredential)) problems.push("HCG_STORE_GRANT_CREDENTIAL is not a valid credential (at least 32 characters, no spaces).");
    else grants = { url: grantUrl, credential: grantCredential, environment: test ? "test" : "production" };
  }

  const authority = (env.HCG_STORE_ENTITLEMENT_AUTHORITY ?? "none") as StoreConfig["entitlementAuthority"];
  if (!["none", "test-ledger", "hcg-ecosystem"].includes(authority)) problems.push("HCG_STORE_ENTITLEMENT_AUTHORITY is not recognised.");
  if (authority === "test-ledger" && !test) problems.push("The test entitlement ledger can only be used in test mode.");
  if (authority === "hcg-ecosystem" && !ecosystem) problems.push("HCG_STORE_ENTITLEMENT_AUTHORITY=hcg-ecosystem needs HCG_ECOSYSTEM_API_URL.");

  const paymentProvider = (env.HCG_STORE_PAYMENT_PROVIDER ?? "none") as StoreConfig["paymentProvider"];
  if (!["none", "test", "hcg-payments"].includes(paymentProvider)) {
    problems.push(
      "HCG_STORE_PAYMENT_PROVIDER must be \"none\", \"test\" or \"hcg-payments\". No live payment provider is approved: live payments are disabled.",
    );
  }
  if (paymentProvider === "test" && !test) problems.push("The test payment provider can only be used in test mode. Live payments are disabled.");
  let hcgPayments: HcgPaymentsSettings | null = null;
  if (paymentProvider === "hcg-payments") {
    // HCG Payments is test-mode only (Stripe test mode); live checkout needs the founder's explicit approval and a reviewed change.
    if (!test) problems.push("HCG Payments can only be used in test mode. Live payments need the founder's explicit approval.");
    if (authority !== "hcg-ecosystem") problems.push("HCG Payments purchases are licensed centrally: use HCG_STORE_ENTITLEMENT_AUTHORITY=hcg-ecosystem.");
    const url = httpsUrl(env.HCG_STORE_PAYMENTS_URL, "HCG_STORE_PAYMENTS_URL", problems, test);
    const clientId = env.HCG_STORE_PAYMENTS_CLIENT_ID ?? "";
    const secret = env.HCG_STORE_PAYMENTS_CLIENT_SECRET ?? "";
    if (!url) problems.push("HCG Payments needs HCG_STORE_PAYMENTS_URL.");
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(clientId)) problems.push("HCG Payments needs HCG_STORE_PAYMENTS_CLIENT_ID.");
    // The value is never repeated in an error message.
    if (secret.length < 32 || /\s/.test(secret)) problems.push("HCG_STORE_PAYMENTS_CLIENT_SECRET is missing or not valid (at least 32 characters, no spaces).");
    if (url && clientId && secret.length >= 32 && !/\s/.test(secret)) hcgPayments = { url: url.replace(/\/$/, ""), clientId, secret };
  }
  const guestMode = env.HCG_STORE_GUEST_COMMERCE ?? "disabled";
  if (!["disabled", "test", "live"].includes(guestMode)) problems.push('HCG_STORE_GUEST_COMMERCE must be "disabled", "test" or "live".');
  if (guestMode === "test" && !test) problems.push("Guest commerce can only be used in test mode. Live purchases need the founder's explicit approval.");
  const guestGateway = (env.HCG_STORE_GUEST_PAYMENTS ?? "simulated") as GuestCommerceSettings["gateway"];
  if (!["simulated", "hcg-payments"].includes(guestGateway)) problems.push('HCG_STORE_GUEST_PAYMENTS must be "simulated" or "hcg-payments".');
  if (guestMode === "test" && guestGateway === "hcg-payments" && !hcgPayments) problems.push("Guest purchases through HCG Payments need HCG_STORE_PAYMENTS_URL, _CLIENT_ID and _CLIENT_SECRET.");
  let eventsSecret: Buffer | null = null;
  if (env.HCG_STORE_PAYMENTS_EVENTS_SECRET) {
    eventsSecret = Buffer.from(env.HCG_STORE_PAYMENTS_EVENTS_SECRET, "base64");
    if (eventsSecret.length < 32) problems.push("HCG_STORE_PAYMENTS_EVENTS_SECRET must be at least 32 bytes, base64-encoded.");
  } else if (guestMode === "test") eventsSecret = randomBytes(32);
  let licenseKey: GuestCommerceSettings["licenseKey"] = null;
  if (env.HCG_STORE_LICENSE_SIGNING_KEY && env.HCG_STORE_LICENSE_SIGNING_KEY_FILE) {
    problems.push("Set HCG_STORE_LICENSE_SIGNING_KEY or HCG_STORE_LICENSE_SIGNING_KEY_FILE, not both.");
  } else if (env.HCG_STORE_LICENSE_SIGNING_KEY || env.HCG_STORE_LICENSE_SIGNING_KEY_FILE) {
    const kid = env.HCG_STORE_LICENSE_KEY_ID ?? "";
    const source = env.HCG_STORE_LICENSE_SIGNING_KEY ? "HCG_STORE_LICENSE_SIGNING_KEY" : "HCG_STORE_LICENSE_SIGNING_KEY_FILE";
    if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(kid)) problems.push("HCG_STORE_LICENSE_KEY_ID is missing or not valid.");
    if (test === false && kid.startsWith("test-")) problems.push('A "test-" licence key cannot be used outside test mode.');
    try {
      // A platform secret may carry the PEM with literal "\n" sequences; restore the line breaks.
      const pem = env.HCG_STORE_LICENSE_SIGNING_KEY ? env.HCG_STORE_LICENSE_SIGNING_KEY.replace(/\\n/g, "\n") : readFileSync(env.HCG_STORE_LICENSE_SIGNING_KEY_FILE!, "utf8");
      if (!pem.includes("PRIVATE KEY") || pem.includes("ENCRYPTED PRIVATE KEY")) problems.push(`${source} is not an unencrypted PEM private key.`);
      else licenseKey = { kid, privateKeyPem: pem };
    } catch {
      problems.push(`${source} could not be read.`);
    }
  } else if (guestMode === "test") {
    const { privateKey } = generateKeyPairSync("ed25519");
    licenseKey = { kid: `test-${randomBytes(4).toString("hex")}`, privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
  }
  const verificationKeys: VerificationKey[] = [];
  if (env.HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE) {
    try {
      const doc = z.strictObject({ $comment: z.string().optional(), keys: z.array(VerificationKeySchema).max(16) }).parse(JSON.parse(readFileSync(env.HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE, "utf8")));
      const kids = new Set<string>(licenseKey ? [licenseKey.kid] : []);
      for (const k of doc.keys) {
        if (kids.has(k.kid)) problems.push(`HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE lists key "${k.kid}" twice (or the current signer).`);
        else if (test === false && k.kid.startsWith("test-")) problems.push('A "test-" licence key cannot be published outside test mode.');
        else verificationKeys.push(k);
        kids.add(k.kid);
      }
      if (verificationKeys.filter((k) => k.status === "next").length > 1) problems.push("HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE may announce at most one next key.");
    } catch {
      problems.push("HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE could not be read, or is not a list of public Ed25519 keys (no private keys).");
    }
  }
  const canary = (env.HCG_STORE_LICENCE_CANARY ?? "disabled").trim();
  if (canary !== "disabled" && canary !== "authorized") problems.push('HCG_STORE_LICENCE_CANARY must be "disabled" or "authorized".');
  if (canary === "authorized" && !test && env.HCG_STORE_LICENCE_CANARY_APPROVED !== "founder-approved") problems.push("HCG_STORE_LICENCE_CANARY=authorized outside test mode needs HCG_STORE_LICENCE_CANARY_APPROVED=founder-approved.");
  if (canary === "authorized" && !env.HCG_STORE_LICENSE_SIGNING_KEY && !env.HCG_STORE_LICENSE_SIGNING_KEY_FILE && !test) problems.push("HCG_STORE_LICENCE_CANARY=authorized needs a configured licence signing key.");
  const verificationLicence = (env.HCG_STORE_VERIFICATION_LICENCE ?? "disabled").trim();
  if (verificationLicence !== "disabled" && verificationLicence !== "authorized") problems.push('HCG_STORE_VERIFICATION_LICENCE must be "disabled" or "authorized".');
  if (verificationLicence === "authorized" && !test && env.HCG_STORE_VERIFICATION_LICENCE_APPROVED !== "founder-approved") problems.push("HCG_STORE_VERIFICATION_LICENCE=authorized outside test mode needs HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved.");
  if (verificationLicence === "authorized" && !env.HCG_STORE_LICENSE_SIGNING_KEY && !env.HCG_STORE_LICENSE_SIGNING_KEY_FILE && !test) problems.push("HCG_STORE_VERIFICATION_LICENCE=authorized needs the production licence signing key (after the key ceremony).");
  const testCheckoutOrigins: string[] = [];
  for (const raw of (env.HCG_STORE_TEST_CHECKOUT_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    if (!test) {
      problems.push("HCG_STORE_TEST_CHECKOUT_ORIGINS is only allowed in test mode.");
      break;
    }
    let origin: string | null = null;
    try {
      const u = new URL(raw);
      if ((u.protocol === "http:" || u.protocol === "https:") && u.origin === raw && !raw.includes("*")) origin = u.origin;
    } catch {
      origin = null;
    }
    if (origin) testCheckoutOrigins.push(origin);
    else problems.push(`HCG_STORE_TEST_CHECKOUT_ORIGINS: "${raw}" is not an exact origin (scheme://host[:port], no path, no wildcard).`);
  }
  const mail = (env.HCG_STORE_MAIL ?? (guestMode === "test" ? "test-capture" : "none")) as GuestCommerceSettings["mail"];
  if (!["none", "test-capture"].includes(mail)) problems.push('HCG_STORE_MAIL must be "none" or "test-capture" (no mail service is approved yet).');
  if (mail === "test-capture" && !test) problems.push("Captured test mail can only be used in test mode.");
  const guestClaims = (env.HCG_STORE_GUEST_CLAIMS ?? "disabled").trim();
  if (guestClaims !== "disabled" && guestClaims !== "enabled") problems.push('HCG_STORE_GUEST_CLAIMS must be "disabled" or "enabled".');
  const issuance = (env.HCG_STORE_LICENCE_ISSUANCE ?? "at-fulfilment").trim();
  if (issuance !== "at-fulfilment" && issuance !== "deferred-until-release") problems.push('HCG_STORE_LICENCE_ISSUANCE must be "at-fulfilment" or "deferred-until-release".');
  if (issuance === "deferred-until-release" && licenseKey && !licenseKey.kid.startsWith("test-")) problems.push("HCG_STORE_LICENCE_ISSUANCE=deferred-until-release is for running without a signing key: remove it once the key is configured.");
  if (issuance === "deferred-until-release" && licenseKey?.kid.startsWith("test-") && !env.HCG_STORE_LICENSE_SIGNING_KEY && !env.HCG_STORE_LICENSE_SIGNING_KEY_FILE) licenseKey = null;
  const vo = (env.HCG_STORE_VERIFICATION_OFFER ?? "disabled").trim();
  let verificationOffer: GuestCommerceSettings["verificationOffer"] = null;
  if (vo !== "disabled" && vo !== "authorized") problems.push('HCG_STORE_VERIFICATION_OFFER must be "disabled" or "authorized".');
  if (vo === "authorized") {
    const ref = env.HCG_STORE_VERIFICATION_AUTHORIZATION_REF?.trim() ?? "";
    const email = env.HCG_STORE_VERIFICATION_EMAIL?.trim() ?? "";
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,63}$/.test(ref)) problems.push("The verification offer needs the founder's authorization reference (HCG_STORE_VERIFICATION_AUTHORIZATION_REF).");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push("The verification offer needs HCG's support address as its identity (HCG_STORE_VERIFICATION_EMAIL), never a customer's.");
    if (guestMode === "disabled") problems.push("The verification offer needs guest commerce (HCG_STORE_GUEST_COMMERCE).");
    if (ref && email) verificationOffer = { authorizationRef: ref, email };
  }
  // St-9: live guest commerce. Every condition is checked and every failure is listed; the server does not start
  // with any of them unmet (docs/COMMERCIAL-READINESS-003.md §St-9). Setting it is a founder decision.
  if (guestMode === "live") problems.push(...liveGuestCommerceProblems(env, { test, gateway: guestGateway, hcgPayments: !!hcgPayments, mail, claims: guestClaims, licenceKey: licenseKey, licenceIssuance: issuance }));
  const testPaymentWebhookSecret = env.HCG_STORE_TEST_PAYMENT_WEBHOOK_SECRET ?? (paymentProvider === "test" ? randomBytes(24).toString("hex") : null);

  const downloadsMode = env.HCG_STORE_PROTECTED_DOWNLOADS ?? "disabled";
  if (!["enabled", "free-testing-only", "disabled"].includes(downloadsMode)) {
    problems.push(`HCG_STORE_PROTECTED_DOWNLOADS must be "disabled", "free-testing-only" or "enabled".`);
  }
  const protectedDownloads = downloadsMode === "enabled";
  const freeDownloads = downloadsMode === "enabled" || downloadsMode === "free-testing-only";
  if (downloadsMode === "free-testing-only") {
    // Free public testing: only files of releases a person published as public and free, during an active free
    // testing window. Licensed and paid downloads stay off.
    if (!hcgConnect) problems.push("Free testing downloads need HCG Connect sign-in to be configured.");
    if (!test && env.HCG_STORE_FREE_TESTING_APPROVED !== "founder-approved") {
      problems.push("Free testing downloads are a release decision. In production they also need HCG_STORE_FREE_TESTING_APPROVED=founder-approved, set only after the founder approves the release.");
    }
  }
  if (protectedDownloads) {
    if (!hcgConnect) problems.push("Protected downloads need HCG Connect sign-in to be configured.");
    if (authority === "none") problems.push("Protected downloads need an entitlement authority.");
    if (!test && env.HCG_STORE_LAUNCH_APPROVED !== "founder-approved") {
      problems.push(
        "Protected downloads are a launch decision. In production they also need HCG_STORE_LAUNCH_APPROVED=founder-approved, set only after the founder approves launch.",
      );
    }
  }

  const anonymousFreeProducts = (env.HCG_STORE_ANONYMOUS_FREE_PRODUCTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (anonymousFreeProducts.length) {
    if (anonymousFreeProducts.some((x) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x))) problems.push("HCG_STORE_ANONYMOUS_FREE_PRODUCTS must list catalogue product IDs, separated by commas.");
    if (!freeDownloads) problems.push("HCG_STORE_ANONYMOUS_FREE_PRODUCTS needs HCG_STORE_PROTECTED_DOWNLOADS=free-testing-only or enabled.");
    if (!test && env.HCG_STORE_ANONYMOUS_FREE_APPROVED !== "founder-approved") {
      problems.push("Downloads without an HCG account are a founder decision per product. In production they also need HCG_STORE_ANONYMOUS_FREE_APPROVED=founder-approved.");
    }
  }

  const int = (name: string, def: number, min: number, max: number) => {
    const raw = env[name];
    if (raw === undefined) return def;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} must be an integer between ${min} and ${max}.`);
      return def;
    }
    return n;
  };

  const staticDir = env.HCG_STORE_STATIC_DIR ?? "dist";
  const artifactStorageDir = env.HCG_STORE_ARTIFACT_STORAGE_DIR ?? "";
  if (freeDownloads && !artifactStorageDir) problems.push("Protected downloads need HCG_STORE_ARTIFACT_STORAGE_DIR (a private directory).");

  const repoBaseUrl = httpsUrl(env.HCG_REPO_BASE_URL ?? "https://repo.hakmicapitalgroup.com/", "HCG_REPO_BASE_URL", problems, test) ?? "";

  // disabled: no publishing API. uploads: authorised staff can list products, create PRIVATE drafts, upload, resume,
  // attach passports and submit for review; nothing can be approved, published or delivered to customers.
  // enabled: everything, including approval and publication (each with its own central permission).
  const publishingMode = (env.HCG_STORE_PUBLISHING ?? "disabled") as "disabled" | "uploads" | "enabled";
  if (!["enabled", "uploads", "disabled"].includes(publishingMode)) problems.push(`HCG_STORE_PUBLISHING must be "enabled", "uploads" or "disabled".`);
  // HCG UEM (device-aware administration) is not implemented: nothing but "off" may be configured yet.
  if ((env.HCG_STORE_DEVICE_POLICY ?? "off") !== "off") problems.push(`HCG_STORE_DEVICE_POLICY must be "off" until HCG UEM is implemented, reviewed and approved.`);
  const publishingEnabled = publishingMode === "enabled" || publishingMode === "uploads";
  const publicationEnabled = publishingMode === "enabled";
  const centralPermission = /^[a-z0-9][a-z0-9._-]{1,79}$/;
  const publisherCentralId = env.HCG_STORE_PUBLISHER_CENTRAL_ID?.trim() || null;
  const approverCentralId = env.HCG_STORE_RELEASE_APPROVER_CENTRAL_ID?.trim() || null;
  const publicationCentralId = env.HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID?.trim() || null;
  const offersCentralId = env.HCG_STORE_OFFERS_CENTRAL_ID?.trim() || null;
  // Store administration (the Control Center in the browser): its own central personal grant on hcg.store, e.g.
  // store.admin. Publishing, approval, publication, product ownership, purchases and the Founder policy never imply it.
  // Unset: nobody can open the Control Center (desktop submission keeps working with its own permissions).
  const adminCentralId = env.HCG_STORE_ADMIN_CENTRAL_ID?.trim() || null;
  if (adminCentralId && (!centralPermission.test(adminCentralId) || [publisherCentralId, approverCentralId, publicationCentralId, offersCentralId].includes(adminCentralId))) {
    problems.push("HCG_STORE_ADMIN_CENTRAL_ID must be its own central permission, different from the publishing, approval, publication and offers permissions.");
  }
  if (offersCentralId && (!centralPermission.test(offersCentralId) || [publisherCentralId, approverCentralId, publicationCentralId].includes(offersCentralId))) {
    problems.push("HCG_STORE_OFFERS_CENTRAL_ID must be its own central permission, different from the three release permissions.");
  }
  const privacyReviewerCentralId = env.HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID?.trim() || null;
  const privacyRequestsCentralId = env.HCG_STORE_PRIVACY_REQUESTS_CENTRAL_ID?.trim() || null;
  for (const [name, v] of [["HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID", privacyReviewerCentralId], ["HCG_STORE_PRIVACY_REQUESTS_CENTRAL_ID", privacyRequestsCentralId]] as const) {
    if (v && (!centralPermission.test(v) || [publisherCentralId, approverCentralId, publicationCentralId, offersCentralId, adminCentralId].includes(v))) problems.push(`${name} must be its own central permission, different from the publishing, approval, publication, offers and administration permissions.`);
  }
  if (privacyReviewerCentralId && privacyReviewerCentralId === privacyRequestsCentralId) problems.push("HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID and HCG_STORE_PRIVACY_REQUESTS_CENTRAL_ID must differ.");
  const privacyGate = (env.HCG_STORE_PRIVACY_GATE ?? "enforce").trim();
  if (privacyGate !== "enforce" && privacyGate !== "report") problems.push(`HCG_STORE_PRIVACY_GATE must be "enforce" or "report".`);
  const privacyRequests = (env.HCG_STORE_PRIVACY_REQUESTS ?? "disabled").trim();
  if (privacyRequests !== "enabled" && privacyRequests !== "disabled") problems.push(`HCG_STORE_PRIVACY_REQUESTS must be "enabled" or "disabled".`);
  if (privacyRequests === "enabled" && !privacyRequestsCentralId) problems.push("HCG_STORE_PRIVACY_REQUESTS=enabled needs HCG_STORE_PRIVACY_REQUESTS_CENTRAL_ID: somebody must be able to handle the requests.");
  const publicationProducts = (env.HCG_STORE_PUBLICATION_PRODUCTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (publicationProducts.some((x) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x))) problems.push("HCG_STORE_PUBLICATION_PRODUCTS must list catalogue product IDs, separated by commas.");
  // HCG_STORE_PUBLISHING_CLIENT_APPS: "<client-id>=<app>,…" names the desktop app behind an allow-listed client
  // (hcg-executable-maker, hcg-store-manager, hcg-signing-studio), shown as the upload source. A client named here is
  // allow-listed too. Naming grants nothing: HCG's central permissions decide every request.
  const publishingClientApps: Record<string, PublishingApp> = {};
  for (const pair of (env.HCG_STORE_PUBLISHING_CLIENT_APPS ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const [id, app] = pair.split("=").map((x) => x.trim());
    if (!id || !app || !(PUBLISHING_APP_IDS as string[]).includes(app)) {
      problems.push(`HCG_STORE_PUBLISHING_CLIENT_APPS: "${pair}" must be <client-id>=<app>, with app one of ${PUBLISHING_APP_IDS.join(", ")}.`);
      continue;
    }
    publishingClientApps[id] = app as PublishingApp;
  }
  const publishingClientIds = [...new Set([...(env.HCG_STORE_PUBLISHING_CLIENT_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean), ...Object.keys(publishingClientApps)])];
  if (publishingEnabled) {
    if (!hcgConnect) problems.push("Publishing needs HCG Connect to be configured.");
    if (authority === "none") problems.push("Publishing needs an entitlement authority (HCG decides who may publish).");
    if (!artifactStorageDir) problems.push("Publishing needs HCG_STORE_ARTIFACT_STORAGE_DIR (a private directory).");
    if (!publisherCentralId || !centralPermission.test(publisherCentralId)) problems.push("Publishing needs HCG_STORE_PUBLISHER_CENTRAL_ID: the central permission HCG grants to publishers.");
    // Approval and publication keys are required to approve or publish (mode "enabled"); in "uploads" mode they are
    // optional (when set, approvers and publishers may also open private drafts to review them).
    if (publicationEnabled ? !approverCentralId || !centralPermission.test(approverCentralId) : approverCentralId && !centralPermission.test(approverCentralId)) problems.push("Publishing needs HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: the central permission HCG grants to release approvers.");
    if (publicationEnabled ? !publicationCentralId || !centralPermission.test(publicationCentralId) : publicationCentralId && !centralPermission.test(publicationCentralId)) problems.push("Publishing needs HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: the central permission HCG grants to the people who may publish an approved release.");
    if (new Set([publisherCentralId, approverCentralId, publicationCentralId].filter(Boolean)).size !== [publisherCentralId, approverCentralId, publicationCentralId].filter(Boolean).length) {
      problems.push("Draft submission, release approval and publication must be three different central permission IDs.");
    }
    // No desktop client is required: releases can also arrive through the operator import (release-import.ts).
  }
  // Staging and production never mix (main-site staging handoffs): production refuses every staging identifier, and a
  // Store trusting the staging issuer refuses production HCG, the production Store address and non-staging clients.
  const connectEnv = hcgEnvironmentOf(hcgConnect?.issuer);
  const apiHost = hostOf(ecosystem?.baseUrl);
  if (!test) {
    if (connectEnv === "staging") problems.push("HCG_CONNECT_ISSUER is HCG's STAGING issuer. A production Store never trusts staging.");
    if (STAGING_CLIENT_IDS.includes(hcgConnect?.clientId ?? "")) problems.push("HCG_CONNECT_CLIENT_ID is a STAGING client and is refused in production.");
    if (apiHost === STAGING_HCG.apiHost) problems.push("HCG_ECOSYSTEM_API_URL is HCG's STAGING API and is refused in production.");
    for (const id of publishingClientIds) if (STAGING_CLIENT_IDS.includes(id)) problems.push(`HCG_STORE_PUBLISHING_CLIENT_IDS: ${id} is a STAGING client and is refused in production.`);
  }
  if (connectEnv === "staging") {
    if (hcgConnect!.issuer !== STAGING_HCG.issuer) problems.push(`HCG_CONNECT_ISSUER must be exactly ${STAGING_HCG.issuer}.`);
    if (hcgConnect!.clientId !== STAGING_HCG.storeWebClientId) problems.push(`With the staging issuer, HCG_CONNECT_CLIENT_ID must be HCG Store's staging client ${STAGING_HCG.storeWebClientId} (never a production client).`);
    if (ecosystem && apiHost !== STAGING_HCG.apiHost) problems.push(`With the staging issuer, HCG_ECOSYSTEM_API_URL must be on ${STAGING_HCG.apiHost}, never production HCG.`);
    if (PRODUCTION_STORE_HOSTS.includes(hostOf(publicOrigin))) problems.push("The production Store address must never trust HCG's staging issuer.");
    for (const id of publishingClientIds) if (!STAGING_CLIENT_IDS.includes(id)) problems.push(`HCG_STORE_PUBLISHING_CLIENT_IDS: ${id} is not a staging client; a staging Store accepts only staging desktop clients.`);
  } else if (connectEnv === "production" && apiHost === STAGING_HCG.apiHost) {
    problems.push("Production HCG Connect cannot be combined with HCG's STAGING API.");
  }

  for (const id of publishingClientIds) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) problems.push(`HCG_STORE_PUBLISHING_CLIENT_IDS: "${id}" is not an issued HCG Connect client ID.`);
    // A desktop app publishes with its own client. The Store's own sign-in client, and development clients in
    // production, never call the publishing API.
    if (id === hcgConnect?.clientId) problems.push("HCG_STORE_PUBLISHING_CLIENT_IDS must not contain HCG Store's own sign-in client.");
    if (!test && DEVELOPMENT_CLIENT_IDS.includes(id)) problems.push(`HCG_STORE_PUBLISHING_CLIENT_IDS: ${id} is a development client and is refused in production.`);
  }

  const backupDirValue = env.HCG_STORE_BACKUP_DIR?.trim();
  if (backupDirValue && artifactStorageDir) {
    const b = backupDirValue.replace(/\/+$/, "");
    const a = artifactStorageDir.replace(/\/+$/, "");
    if (b === a || b.startsWith(a + "/")) problems.push("HCG_STORE_BACKUP_DIR must not be inside HCG_STORE_ARTIFACT_STORAGE_DIR (backups would copy themselves).");
  }

  const sileoPublic = env.HCG_STORE_SILEO_PUBLIC_APPROVED || undefined;
  if (sileoPublic !== undefined && sileoPublic !== "founder-approved") problems.push(`HCG_STORE_SILEO_PUBLIC_APPROVED must be "founder-approved" or unset.`);

  if (problems.length) throw new ConfigError(problems);

  return {
    mode,
    publicOrigin,
    repoOrigins,
    port: int("PORT", 8787, 1, 65535),
    host: env.HOST ?? "127.0.0.1",
    dataDir: env.HCG_STORE_DATA_DIR ?? (test ? ":memory:" : "data"),
    backup: env.HCG_STORE_BACKUP_DIR?.trim() ? { dir: env.HCG_STORE_BACKUP_DIR.trim(), keep: int("HCG_STORE_BACKUP_KEEP", 7, 1, 60) } : null,
    staticDir,
    catalogueDir: env.HCG_CATALOGUE_DIR ?? "catalogue",
    offersFile: env.HCG_STORE_OFFERS_FILE ?? "server/data/offers.json",
    simulatedPaymentsOffersFile: env.HCG_STORE_SIMULATED_PAYMENTS_OFFERS_FILE ?? "server/data/simulated-payments-offers.json",
    artifactsFile: env.HCG_STORE_ARTIFACTS_FILE ?? "server/data/artifacts.json",
    artifactStorageDir,
    secretKey,
    hcgConnect,
    ecosystem,
    grants,
    entitlementAuthority: authority,
    paymentProvider,
    testPaymentWebhookSecret,
    hcgPayments,
    guestCommerce: {
      enabled: guestMode === "test" || guestMode === "live",
      live: guestMode === "live",
      gateway: guestGateway,
      eventsSecret,
      licenseKey,
      licenceCanary: canary === "authorized",
      licenceVerification: verificationLicence === "authorized",
      claimsEnabled: guestClaims === "enabled",
      licenceIssuance: issuance === "deferred-until-release" ? "deferred-until-release" : "at-fulfilment",
      verificationOffer,
      verificationKeys,
      mail,
      termsVersion: env.HCG_STORE_TERMS_VERSION ?? "draft-2026-12-13",
      legalDir: env.HCG_STORE_LEGAL_DIR?.trim() || null,
      paymentsAcceptDeferredDelivery: guestGateway === "simulated" || env.HCG_STORE_PAYMENTS_DEFERRED_DELIVERY === "agreed",
      paymentsAcceptPreorders: guestGateway === "simulated" || env.HCG_STORE_PAYMENTS_PREORDERS === "agreed",
      testCheckoutOrigins,
    },
    protectedDownloads,
    freeDownloads,
    anonymousFreeProducts,
    sessionRecheckSeconds: int("HCG_STORE_SESSION_RECHECK_SECONDS", 60, 0, 900),
    sessionIdleSeconds: int("HCG_STORE_SESSION_IDLE_SECONDS", 7 * 24 * 3600, 300, 30 * 24 * 3600),
    sessionAbsoluteSeconds: int("HCG_STORE_SESSION_ABSOLUTE_SECONDS", 30 * 24 * 3600, 3600, 90 * 24 * 3600),
    downloadUrlTtlSeconds: int("HCG_STORE_DOWNLOAD_URL_TTL_SECONDS", 120, 10, 900),
    repoBaseUrl,
    repoS2s,
    publishing: {
      enabled: publishingEnabled,
      mode: publishingMode,
      publicationEnabled,
      publicationProducts,
      clientIds: publishingClientIds,
      clientApps: publishingClientApps,
      publisherCentralId,
      approverCentralId,
      publicationCentralId,
      offersCentralId,
      adminCentralId,
      privacyReviewerCentralId,
      privacyRequestsCentralId,
      maxUploadBytes: int("HCG_STORE_UPLOAD_MAX_MB", 4096, 1, 16384) * 1024 * 1024,
      uploadUrlTtlSeconds: int("HCG_STORE_UPLOAD_URL_TTL_SECONDS", 900, 60, 3600),
      chunkBytes: int("HCG_STORE_UPLOAD_CHUNK_MB", 8, 1, 64) * 1024 * 1024,
      storageQuotaBytes: env.HCG_STORE_STORAGE_QUOTA_MB ? int("HCG_STORE_STORAGE_QUOTA_MB", 0, 1, 10_000_000) * 1024 * 1024 : null,
      adminRatePerMinute: int("HCG_STORE_ADMIN_RATE_PER_MINUTE", 300, 10, 10_000),
      devicePolicy: "off",
      founderWebExceptions: env.HCG_STORE_FOUNDER_WEB_EXCEPTIONS === "off" ? "off" : "central-founder",
    },
    sileo: { publicApproved: sileoPublic === "founder-approved" },
    privacy: { gate: privacyGate === "report" ? "report" : "enforce", requestsEnabled: privacyRequests === "enabled" },
  };
}
