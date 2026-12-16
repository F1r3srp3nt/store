/**
 * HCG Store management API, as the website uses it. The same versioned API serves HCG Executable Maker and HCG Store
 * Manager (bearer tokens); the website uses the HttpOnly Store session plus a per-session CSRF token. Nothing here is
 * trusted for access control: the server authorises every request with HCG's central permissions.
 */
import { StoreApiError, StoreServerUnavailable } from "../account/api";

const base = () => (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");

export interface Me {
  sub: string;
  email: string | null;
  /** Action permissions inside administration (HCG's central grants; publisher permissions alone never open the Control Center). */
  permissions: { submit: boolean; approve: boolean; publish: boolean; offers: boolean; admin?: boolean };
  /** True only with HCG Store's central administration grant (`adminPermission`). Product ownership, purchases and publishing permissions do not set it. */
  administrator: boolean;
  /** The central permission that opens HCG Store administration, or null when this HCG Store has none configured. */
  adminPermission?: string | null;
  publishingMode: "disabled" | "uploads" | "enabled";
  capabilities: { uploads: boolean; approval: boolean; publication: boolean; publicDelivery: boolean; offers: boolean };
  devicePolicy: { mode: string; note: string };
  csrfToken?: string;
}

export interface Target { editionId: string | null; platform: string; arch: string; channel: string; current: boolean; currentRelease: string | null }
export interface Lifecycle { review: string; availability: string; currency: "current" | "superseded" | "not-current"; label: string }
export interface AdminArtifact {
  id: string; fileName: string; platform: string; format: string; architectures: string[]; sizeBytes: number; declaredSha256: string; sha256: string | null;
  status: string; receivedBytes: number; kind?: string; readiness: { label: string; status: string; ordinaryInstall: boolean };
  validation: { problems?: string[]; signatureStructure?: string } | null; signingReported: { status: string }; evidence?: FileEvidence;
  provenance: { buildProvider: string | null; sourceCommit: string | null; passport?: { provider: string | null; runId: string | null; commit: string | null } } | null;
  customerDelivery: boolean;
  /** The certificate that signed the file, as the signing tool reported it (HCG Signing Report). Not the owner, not the publisher. */
  signer?: { commonName: string; organization: string | null; teamId: string | null; certificateSha256: string | null; issuer: string | null; scheme: string | null; reportedBy: string } | null;
  signingReport?: { tool: { name: string; version: string | null }; engine: { name: string; version: string | null } | null; status: string; notarization: { status: string; stapled: boolean | null }; checkedAt: string; matchesFile: boolean } | null;
  /** HCG Store's verification, bound to these exact bytes. */
  verification?: { sha256: string | null; sizeBytes: number; verifiedAt: number | null } | null;
}
export interface Parties {
  owner: { kind: "developer" | "first-party" | "draft"; developerId: string | null; name: string };
  publisher: { createdBy: string; submittedBy: string | null; approvedBy: string | null; publishedBy: string | null; app: { id: string; name: string } | null };
  signers: { artifactId: string; fileName: string; platform: string; signer: AdminArtifact["signer"] }[];
  note: string;
}
/** A founder-operated exception recorded for a release (no account ID). */
export interface ReleaseExceptionView {
  id: string;
  kind: string;
  reason: string;
  authorisedBy: string;
  createdAt: number;
  revokedAt: number | null;
  appliesToCurrentFiles: boolean;
}

export interface AdminRelease {
  exceptions?: ReleaseExceptionView[];
  id: string; productId: string; productTitle: string; productSource: "catalogue" | "draft"; editionId: string | null; version: string; build: string; channel: string;
  status: string; stage: string; availability: string; availabilityReason: string | null; revision: number; lifecycle: Lifecycle; targets: Target[];
  requestedEligibility: string; approvedEligibility: string | null; distribution: string; releaseNotes: string[]; knownLimitations: string[];
  createdAt: number; submittedAt: number | null; approvedAt: number | null; publishedAt: number | null; supersededBy: string | null; withdrawnReason: string | null;
  supersedePreviousOnPublish: boolean; uploadSource: { via: string; client: string | null } | null; reviewUrl: string;
  artifacts?: AdminArtifact[]; files?: number; parties?: Parties; audit?: { seq: number; at: number; actor: string; action: string; detail: Record<string, unknown> }[];
  mayApprove?: boolean; mayPublish?: boolean; mayPublication?: boolean;
  /** Distribution Studio: what the submitter asks for at publication, and requests recorded for the publishers. */
  publicationRequest?: { makeCurrent: boolean; supersedePrevious: "none" | "compatible"; note?: string } | null;
  requests?: { seq: number; at: number; by: string; action: string; reason: string; via?: string; status?: string }[];
}
export interface AdminProduct { id: string; title: string; source: "catalogue" | "draft"; editions: { id: string; name: string; platforms: unknown }[]; centralId: string | null; revision?: number }
export interface ProductDetail {
  id: string; slug: string | null; source: "catalogue" | "draft"; revision: number | null; editable: boolean; centralId: string | null; note: string;
  metadata: DraftMetadata & { visibility?: string };
  current: { editionId: string | null; platform: string; arch: string; channel: string; releaseId: string; version: string | null; build: string | null; availability: string | null; status: string | null; selectedAt: number }[];
  releaseCounts: Record<string, number>;
}
export interface DraftMetadata {
  title: string; summary: string; description: string[]; categories: string[]; platforms: string[]; editions: { id: string; name: string }[];
  systemRequirements: { platform: string; minimumOs: string | null; notes: string[] }[]; documentationUrl: string | null; supportUrl: string | null; visibility: string;
}
export interface Capabilities {
  maxUploadBytes: number; chunkBytes: number; formats: Record<string, Record<string, string>>; staffOnlyFormats: string[];
  storage: { usedBytes: number; quotaBytes: number | null }; publishingMode: string;
}
export interface NewRelease {
  productId: string; editionId: string | null; version: string; build: string; channel: "beta" | "stable"; releaseNotes: string[]; knownLimitations: string[];
  distribution: "free" | "paid" | "subscription" | "entitlement"; eligibility: "private" | "internal-testing" | "public"; supersedePreviousOnPublish: boolean;
  compatibility?: { minimumOs: Record<string, string>; architectures: string[]; notes: string[] };
}

let csrf: string | null = null;

export async function call<T>(method: string, path: string, body?: unknown, opts: { revision?: number; allow?: number[] } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  // Changes always send JSON (an empty object when there is nothing to say); reads send no body.
  const payload = method === "GET" ? undefined : JSON.stringify(body ?? {});
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") {
    if (csrf === null) await adminApi.me();
    headers["x-hcg-csrf"] = csrf ?? "";
  }
  if (opts.revision !== undefined) headers["if-match"] = `"${opts.revision}"`;
  let res: Response;
  try {
    res = await fetch(base() + path, { method, credentials: "same-origin", headers, body: payload });
  } catch {
    throw new StoreServerUnavailable("HCG Store could not be reached.");
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw new StoreServerUnavailable("This site has no HCG Store server.");
  const json = (await res.json()) as T & { error?: { code: string; message: string } | string; message?: string };
  if (!res.ok && !opts.allow?.includes(res.status)) {
    const code = typeof json.error === "string" ? json.error : json.error?.code ?? "error";
    const message = typeof json.error === "string" ? json.message ?? "Request failed." : json.error?.message ?? "Request failed.";
    throw new StoreApiError(res.status, code, message);
  }
  return json;
}

const enc = encodeURIComponent;
/** One step of the Release Readiness Inspector: allowed now, or exactly why not and what resolves it. */
export type BlockerCategory = "authorization" | "state" | "integrity" | "signing" | "notarization" | "separation" | "configuration" | "privacy";
export interface Blocker { category: BlockerCategory; message: string }
export interface Gate { allowed: boolean; reasons: string[]; blockers?: Blocker[]; resolution: { action: string; label: string } | null }
/** Evidence for one file, kept in levels: MEASURED by HCG Store, REPORTED by the uploader (never proof), VERIFIED by HCG Store's macOS check. */
export interface FileEvidence {
  integrity: { state: string; sha256: string | null; sizeBytes: number | null; verifiedAt: number | null; passport: { state: "matched" | "none"; provider?: string | null; runId?: string | null; commit?: string | null }; buildProvider: string | null };
  signing: { state: string; structure: string; verifiedBy: VerifiedBy | null; verified: { status: string; developerId: boolean; authority: string[]; teamId: string | null } | null };
  notarization: { state: string; verifiedBy: VerifiedBy | null; verified: { status: string; gatekeeper: string; source: string | null; stapled: boolean | null } | null };
  reported: { source: string; signature: string | null; notarization: string | null; detail: string | null }[];
  publicRequirementMet: boolean | null;
}
export interface VerifiedBy { id: string; runId: string; runUrl: string; checkedAt: number }
export interface Readiness {
  releaseId: string; version: string; status: string; stage: string; availability: string; revision: number; requestedEligibility: string; approvedEligibility: string | null;
  files: { verified: number; pending: number; rejected: number; list: { id: string; fileName: string; platform: string; status: string; sha256: string | null; signingReported: string;
    readiness: { status: string; label: string }; evidence?: FileEvidence; problems: string[]; passport: { matched: boolean; provider: string | null; runId: string | null; commit: string | null } | null; buildProvider: string | null }[] };
  signing: { publicBlockers: string[]; notarized: { fileName: string; artifactId?: string; state?: string; notarized: boolean | null }[] };
  requirements?: {
    authorization: { submit: boolean; approve: boolean; publication: boolean };
    integrity: { verifiedFiles: number; pending: number; rejected: number; filesDigest: string | null; approvalMatchesFiles: boolean | null };
    signing: { required: boolean; met: boolean; blockers: string[] };
    notarization: { required: boolean; met: boolean; blockers: string[] };
    separation: { required: boolean; sameParty: boolean; resolvedBy: "independent-review" | "founder-exception" | null };
  };
  permissions: { submit: boolean; approve: boolean; publication: boolean; required: { submit: string | null; approve: string | null; publish: string | null } };
  governance: { sameParty: boolean; createdBy: string; submittedBy: string | null; exception: { id: string; artifactDigest: string; createdAt: number } | null; founderConfirmedByHcg: boolean | null; filesDigest: string | null; independentReview: boolean;
    approval?: { filesDigest: string | null; matchesCurrent: boolean | null } | null };
  steps: { submit: Gate; founderException: Gate; approve: Gate; publish: Gate; reject: Gate; requestChanges: Gate; edit: Gate };
  outstanding: string[];
  reviewNotes: { at: number; action: string; reason: string | null }[];
}

/** GET /api/v1/publishing/founder-status: whether HCG confirms the caller as Founder for HCG Store (read-only; grants nothing). */
export interface FounderStatus {
  format: "hcg.store.founder-status/1";
  checkedAt: string;
  status: "confirmed" | "not-confirmed" | "unavailable";
  founderPolicy: boolean | null;
  storeOwnership: string | null;
  permissions: { submit: boolean; approve: boolean; publish: boolean };
  founderWebExceptions: "central-founder" | "off";
  canRecordFounderException: boolean;
  missing: string[];
}

export const adminApi = {
  me: async () => {
    const me = await call<Me>("GET", "/api/v1/publishing/me");
    csrf = me.csrfToken ?? null;
    return me;
  },
  capabilities: () => call<Capabilities>("GET", "/api/v1/publishing/capabilities"),
  founderStatus: () => call<FounderStatus>("GET", "/api/v1/publishing/founder-status"),
  products: (scope: "publish" | "review" = "publish") => call<{ products: AdminProduct[] }>("GET", `/api/v1/publishing/products${scope === "review" ? "?scope=review" : ""}`),
  product: (id: string) => call<ProductDetail>("GET", `/api/v1/publishing/products/${enc(id)}`),
  createDraftProduct: (id: string, title: string, metadata: Partial<DraftMetadata>) => call<{ id: string }>("POST", "/api/v1/publishing/products", { id, title, metadata }),
  updateDraftProduct: (id: string, patch: Partial<DraftMetadata>, revision: number) => call<ProductDetail>("PATCH", `/api/v1/publishing/products/${enc(id)}`, patch, { revision }),
  manager: (productId?: string, archived = false) =>
    call<{ releases: AdminRelease[]; auditIntact: boolean }>("GET", `/api/v1/publishing/manager?${new URLSearchParams({ ...(productId ? { productId } : {}), ...(archived ? { include: "archived" } : {}) })}`),
  release: (id: string) => call<AdminRelease & { auditIntact: boolean }>("GET", `/api/v1/publishing/releases/${enc(id)}`),
  createRelease: (r: NewRelease) => call<AdminRelease>("POST", "/api/v1/publishing/releases", r),
  declareArtifact: (releaseId: string, a: { fileName: string; platform: string; format: string; sizeBytes: number; sha256: string; architectures: string[]; minimumOs: string | null; signing?: { status: string; evidence: string | null } }) =>
    call<{ artifact: AdminArtifact; uploadUrl: string; chunkBytes: number; expiresAt: number }>("POST", `/api/v1/publishing/releases/${enc(releaseId)}/artifacts`, {
      ...a, buildProvider: "manual-upload",
      // What the uploader checked on their own machine (codesign/spctl/stapler or signtool), recorded as REPORTED by the website.
      signing: { status: a.signing?.status ?? "not-checked", evidence: a.signing?.evidence ?? null, tool: a.signing && a.signing.status !== "not-checked" ? "reported on the HCG Store website" : null },
    }),
  renewUploadUrl: (artifactId: string) => call<{ received: number; uploadUrl: string; chunkBytes: number }>("POST", `/api/v1/publishing/artifacts/${enc(artifactId)}/upload-url`),
  complete: (artifactId: string) => call<{ artifact: AdminArtifact; message?: string }>("POST", `/api/v1/publishing/artifacts/${enc(artifactId)}/complete`, undefined, { allow: [422] }),
  attachPassport: (artifactId: string, passport: unknown) => call<{ artifact: AdminArtifact }>("POST", `/api/v1/publishing/artifacts/${enc(artifactId)}/passport`, passport),
  removeArtifact: (artifactId: string) => call<AdminRelease>("DELETE", `/api/v1/publishing/artifacts/${enc(artifactId)}`),
  submit: (id: string, revision: number) => call<AdminRelease>("POST", `/api/v1/publishing/releases/${enc(id)}/submit`, undefined, { revision }),
  approve: (id: string, revision: number, body: { eligibility: string; confirm: string; current: boolean; filesDigest?: string }) => call<AdminRelease>("POST", `/api/v1/publishing/releases/${enc(id)}/approve`, body, { revision }),
  publish: (id: string, revision: number, body: { confirm: string; supersedePrevious: boolean }) => call<AdminRelease & { switch: SwitchResult }>("POST", `/api/v1/publishing/releases/${enc(id)}/publish`, body, { revision }),
  lifecycle: (id: string, op: "disable" | "enable" | "archive" | "revoke" | "withdraw", revision: number, reason: string, confirm?: string) =>
    call<AdminRelease>("POST", `/api/v1/publishing/releases/${enc(id)}/${op}`, op === "withdraw" ? { reason } : { reason, ...(confirm ? { confirm } : {}) }, { revision }),
  switchCurrent: (id: string, op: "supersede" | "restore", revision: number, confirm: string, reason: string) =>
    call<AdminRelease & { switch: SwitchResult }>("POST", `/api/v1/publishing/releases/${enc(id)}/${op}`, { confirm, reason }, { revision }),
  verifyChecksums: (id: string) => call<{ ok: boolean; files: { fileName: string; expected: string | null; actual: string | null; ok: boolean }[] }>("POST", `/api/v1/publishing/releases/${enc(id)}/verify-checksums`, undefined, { allow: [409] }),
  downloadUrl: (artifactId: string) => call<{ url: string; sha256: string }>("POST", `/api/v1/publishing/artifacts/${enc(artifactId)}/download-url`),
  readiness: (id: string) => call<Readiness>("GET", `/api/v1/publishing/releases/${enc(id)}/readiness`),
  updateRelease: (id: string, revision: number, patch: { releaseNotes?: string[]; knownLimitations?: string[]; requestedEligibility?: string; supersedePreviousOnPublish?: boolean }) =>
    call<AdminRelease>("PATCH", `/api/v1/publishing/releases/${enc(id)}`, patch, { revision }),
  founderException: (id: string, revision: number, body: { confirm: string; reason: string; filesDigest: string }) =>
    call<{ exception: ReleaseExceptionView; release: AdminRelease }>("POST", `/api/v1/publishing/releases/${enc(id)}/founder-exception`, body, { revision }),
  review: (id: string, op: "reject" | "request-changes", revision: number, reason: string) => call<AdminRelease>("POST", `/api/v1/publishing/releases/${enc(id)}/${op}`, { reason }, { revision }),
  changes: (since: number) => call<{ latestSeq: number; changes: { seq: number; action: string; releaseId: string | null; productId: string | null }[] }>("GET", `/api/v1/publishing/changes?since=${since}`),
};

export interface SwitchResult {
  switched: { target: { platform: string; arch: string; channel: string; editionKey: string }; previous: string | null }[];
  kept: { target: { platform: string; arch: string; channel: string }; current: string }[];
  superseded: string[];
}

/** For the existing Release Manager page: the CSRF token of this session. */
export async function csrfHeader(): Promise<Record<string, string>> {
  if (csrf === null) await adminApi.me().catch(() => undefined);
  return csrf ? { "x-hcg-csrf": csrf } : {};
}
