# Ship to Store: the shared publishing contract (contract 2)

One publishing contract serves every way software reaches HCG Store:

- the HCG Store website (Control Center);
- HCG Executable Maker;
- HCG Store Manager;
- HCG Signing Studio.

All four use **`/api/v1/publishing`**, the same records and the same rules. Contract 2 adds to API version 1 without
changing it. A client built for contract 1 keeps working; `GET /api/v1/publishing/capabilities` reports `contractVersion: 2`
and the capability flags below.

Nothing here is a second identity, entitlement or release authority:

- **Identity:** HCG Connect identifies the caller. The website uses the HttpOnly Store session plus a CSRF token. A desktop
  app uses a bearer access token issued to its own allow-listed HCG Connect client.
- **Permissions:** HCG's entitlement authority decides them, through the central grants `store.publish`,
  `store.release.approve` and `store.release.publish` on `hcg.store`. They are checked live on every request and never cached.
- **Releases:** HCG Store's release records are the only release authority. `catalogue/releases.json` is generated from
  the approved records (`npm run releases:sync`).

## 1. Four distinct actions

| Action | Who | Where | What it never does |
| --- | --- | --- | --- |
| **Upload** (declare, upload chunks, complete) | `store.publish` | website or any allow-listed app | submit, approve, publish |
| **Submit** for review | `store.publish` | website or app (imported releases: browser only) | approve, publish |
| **Approve** (private, internal testing or public) | `store.release.approve`, not the creator/submitter for public | **browser only** | publish |
| **Publish** an approved public release | `store.release.publish`, not the creator/submitter | **browser only** | anything automatic |

A desktop token is refused for approval and publication even when HCG grants its user those permissions. Uploading or
verifying a file never submits, submitting never approves, and approving never publishes.

## 2. Ship plan: what shipping this file means now

`POST /api/v1/publishing/ship-plan`. This call is read-only: it changes nothing, and every later call is checked again.

```json
{ "productId": "hcg-mail", "editionId": "windows-desktop", "version": "1.0.1", "build": "42", "channel": "beta",
  "platform": "windows", "architectures": ["x64"],
  "file": { "fileName": "HCGMail-1.0.1-x64.exe", "sizeBytes": 119023581, "sha256": "…" } }
```

The answer has these fields:

- `intent`;
- `releaseId`, `artifactId`, `received`;
- `warnings`, `problems`;
- `steps`: the API operations to call next;
- `openDrafts`: drafts of the same edition that could be resumed.

| `intent` | Meaning | Next |
| --- | --- | --- |
| `create-product` | No such product in HCG Store | create a **Store draft product**. It exists only in HCG Store until HCG registers it centrally. |
| `new-version` | No release with this version and build | `releases.create` |
| `resume-draft` | The draft exists; this platform has no file yet | `artifacts.declare` |
| `add-platform-artifact` | Another platform's file for an existing release | `artifacts.declare`. A submitted or approved release returns to draft. |
| `resume-upload` | These exact bytes were declared and partly received | `artifacts.upload-url`, then continue from byte `received` |
| `already-uploaded` | HCG Store already verified exactly these bytes in this release | nothing to upload |
| `replace-artifact` | The release has a file for this platform/architecture with other bytes | `artifacts.declare` with `replaces`. The old bytes are kept (immutable) but leave the release. |
| `new-build-required` | That version and build is published or ended | releases are immutable: use a new build number |

`GET /api/v1/publishing/drafts` lists every draft the caller may continue, with each file's `receivedBytes`, so an app
can resume after a restart. Calling it needs `store.publish`.

## 3. What a release and a file carry

- **Release:** product ID, edition, version (Semantic Versioning), build, channel (`beta`/`stable`), release notes,
  known limitations, compatibility (minimum OS per platform, architectures, notes), distribution, requested
  eligibility, destinations (`hcg-store`, `hcg-repo`) and the submitter's publication request.
- **File:**
  - file name, platform, format, architectures, minimum OS, exact size, SHA-256;
  - declared kind;
  - Debian control fields (HCG Repo);
  - build provenance (source commit, build provider, toolchain, the tool's own validation report);
  - an optional HCG Release Passport (§5) and an optional HCG Signing Report (§4).

HCG Store validates the content itself:
- it re-hashes the bytes;
- it checks the format and the archive's safety;
- it determines the kind;
- for Debian packages, it reads the control file.

It refuses any mismatch. Supported formats are the ones `capabilities.formats` lists. Staff-only formats (AAB) are
never delivered to customers.

## 4. HCG Signing Report v1 (`hcg.signing-report`)

A signing tool can report what it checked about **one file**:
- **HCG Signing Studio** and **HCG Executable Maker**, both on Executable Maker's local signing engine;
- **a CI job**.

HCG Store records the report **as reported**: it never claims to have verified a signature itself. Certificates and
private keys never leave the signing machine; HCG Store never receives them.

```json
{
  "format": "hcg.signing-report", "formatVersion": 1,
  "tool": { "name": "HCG Signing Studio", "version": "0.1.0" },
  "engine": { "name": "HCG Executable Maker signing engine", "version": "2.4.0" },
  "artifact": { "fileName": "Quasar.app.zip", "sizeBytes": 123456, "sha256": "<64 hex>" },
  "signature": {
    "status": "signed", "scheme": "apple-developer-id",
    "signer": { "commonName": "Developer ID Application: Example Ltd (ABCDE12345)", "organization": "Example Ltd",
                "teamId": "ABCDE12345", "certificateSha256": "<64 hex>", "issuer": "Developer ID Certification Authority" },
    "timestamp": { "authority": "Apple Timestamp Authority", "at": "2026-11-28T12:00:00Z" }
  },
  "notarization": { "status": "notarized", "submissionId": "…", "stapled": true },
  "checks": [{ "name": "spctl --assess", "passed": true, "detail": "accepted, source=Notarized Developer ID" }],
  "checkedAt": "2026-11-28T12:00:00Z"
}
```

- **Schemes:** `apple-developer-id`, `apple-distribution`, `apple-development`, `authenticode`, `android-apk`,
  `debian`, `other`.
- **Notarization:** `notarized`, `not-notarized`, `rejected`, `not-applicable`.
- **Bound to the bytes.** The report's `artifact.sha256`, `sizeBytes` and `fileName` must be the file's own, otherwise
  `400 artifact_refused` at declaration or `422 signing_report_mismatch` when attached later. A replacement file
  needs its own report.
- **How to send it.** Either inline as `signingReport` when declaring the file, or with
  `POST /api/v1/publishing/artifacts/:id/signing-report` after HCG Store has verified the file, while the release is a draft.
- **Reported status:**
  - `invalid` if the signature is invalid, notarization was rejected, or any check failed;
  - `notarized` if the file is signed and notarized;
  - otherwise `signed` or `unsigned`.

  This status is **reported** evidence. It is shown to reviewers and never satisfies the public macOS requirement
  (section 4a). No exception changes that requirement.

## 4a. Evidence levels: measured, reported, verified

HCG Store keeps three levels of signing evidence apart, everywhere (API `files[].evidence`, Control Center, audit):

| Level | What | Satisfies the public macOS requirement? |
| --- | --- | --- |
| **Measured** by HCG Store | Kind of file; whether a signature **structure** is present (`_CodeSignature`, a code-signing blob). Presence is not validity. | No (but "no structure" is a definite "unsigned") |
| **Reported** by the uploader | The upload form's "signing, as you checked it"; Executable Maker's local `codesign`/`spctl`/`stapler` result (Ship to Store `signing`); an HCG Signing Report; a Release Passport's `code_signing`. Each is bound to the bytes by SHA-256, which anyone holding the file can compute, so it is a claim, not proof. | **No** |
| **Verified** by HCG Store | Apple's own `codesign --verify --deep --strict`, `codesign --display`, `spctl --assess` and `stapler validate`, run by HCG Store's **Verify macOS signing (HCG Store)** workflow on a macOS runner, on bytes it fetched from HCG Store's own server, then recorded by the operator CLI on the server. There is **no HTTP route** that writes a verification. | **Yes**, when it says "valid Developer ID signature" **and** "notarized" |

The HCG Store server runs Linux and cannot run Apple's tools; a file name, a checksum or a signature structure never
stands in for them. Classification is conservative: `notarized` only when Gatekeeper accepts with source
`Notarized Developer ID`; `not-notarized` only on a definite answer (rejected, or accepted from another source);
anything else (tool error, no network) is `undetermined`.

States per file (`evidence.signing.state` / `evidence.notarization.state`):

| State | Meaning |
| --- | --- |
| `not-checked` | No verification of these bytes yet. **Not** a finding that the file fails. |
| `measured-unsigned` | HCG Store found no signature structure: unsigned, hence not notarized. |
| `verified-valid` · `verified-not-developer-id` · `verified-invalid` · `verified-unsigned` | Signature as HCG Store's macOS check found it (run ID shown). |
| `verified-notarized` · `verified-not-notarized` · `verified-undetermined` | Notarization as HCG Store's macOS check found it. |

A verification belongs to one stored file (ID **and** SHA-256). Replacement bytes are a new file with no verification;
verifications are append-only (database triggers refuse UPDATE and DELETE) and each is in the hash-chained audit as
`artifact.signing-verified`.

Readiness (`GET /releases/:id/readiness`) gives every blocker a **category** — `authorization`, `state`, `integrity`,
`signing`, `notarization`, `separation`, `configuration` — in `steps.*.blockers`, and each requirement on its own in
`requirements`. A founder exception resolves `separation` only; the exception, approval and publication steps each
still require `signing` and `notarization`.

## 5. Owner, publisher and signer are shown separately

Every release view has `parties`; every file view has `signer` and `signingReport`.

| Party | Source | Example |
| --- | --- | --- |
| **Registered owner** | HCG Store's developer marketplace record (`product_developers`). Otherwise a catalogue product is **Hakmi Capital Group (first party)**, and a Store draft product is "not registered with HCG yet". | Hakmi Capital Group (first party) |
| **Publisher** | The HCG accounts that created, submitted, approved and published, plus the app they used (`uploadSource.app`) | created by account …a1b2c3 via HCG Signing Studio |
| **Signer** | The certificate that signed each file, from its signing report | Developer ID Application: Example Contractor Ltd (ABCDE12345) |

A signer that differs from the owner is shown as it is, never hidden. The Control Center shows all three in each
release's readiness panel.

## 6. Validation and approval are bound to exact bytes

- **Verification** of a file is for its exact bytes (`verification.sha256`). Verified files are immutable: a database
  trigger refuses any change to their hash, size, name, storage key or release.
- **Replacing bytes** creates a new file that HCG Store verifies again. The replaced file leaves the release. A
  submitted or approved release returns to **draft** (`release.approval-invalidated`).
- **Release Passports and signing reports** must match the stored file exactly (name, size, SHA-256; a passport also
  SHA-512). A signing report is attached only to a draft; a Release Passport may be attached until the release is
  approved (it is reported evidence and decides nothing). File names are unique within a release: a replacement
  (`replaces`) needs a new file name.
- **Submission** records the digest of the exact file set (SHA-256 of the sorted `sha256  fileName` lines).
- **Approval:**
  - Approval records the digest and every file's SHA-256 in the audit chain.
  - The website sends the digest the approver reviewed (`filesDigest`). If the files changed meanwhile, the approval is
    refused with `409 files_changed`.
- **Publication:**
  - Every stored file is re-hashed first.
  - Publication is refused with `409 approval_stale` if the release's files are not exactly the approved set.
  - Nothing changes when it is refused.

## 7. Resumable uploads and idempotent retries

- Chunks go to a short-lived upload URL (`PUT /publishing-upload/v1/:token` with `Content-Range`).
  `GET` on the same URL reports the bytes received. A broken chunk is cut back to the last good byte. An expired URL is
  renewed with `POST /artifacts/:id/upload-url`.
- **Idempotent retries.** These calls return the existing record with `reused: true` and duplicate nothing:
  - `releases.create`, for the same product, edition, version and build. It is still a draft and the same person sent the same details.
  - `artifacts.declare`, for the same file name, size and SHA-256. It returns a fresh upload URL and the bytes received so far, or the verified file.
  - `artifacts.complete`, which repeats the earlier verdict.
  - `releases.submit`, if the same person already submitted the same files.

  The idempotent re-declare is checked before `If-Match`, so a retry after a lost response does not fail on the
  revision it changed.
- `If-Match: "<revision>"` on every other change; `409 revision_conflict` when another client changed it first.

## 8. Clients

`HCG_STORE_PUBLISHING_CLIENT_APPS=<client-id>=<app>,…` names the desktop app behind an allow-listed HCG Connect client:
`hcg-executable-maker`, `hcg-store-manager` or `hcg-signing-studio` (`src/domain/publishing-clients.ts`). A client named
here is allow-listed. The name only labels the upload source: `uploadSource.app`, `whoami.client` and the publisher
row of `parties`. It grants nothing. `HCG_STORE_PUBLISHING_CLIENT_IDS` still allow-lists clients without a name.

## 8a. Sign-in outcomes for desktop apps (AUTH-02)

A desktop app sends its HCG Connect access token as `Authorization: Bearer …`. HCG Store checks it against HCG
Connect's published signing keys (JWKS). There are three possible failures, and they are deliberately different:

| Answer | Meaning | What the app does |
| --- | --- | --- |
| `401 invalid_token`, `error.retryable: false`, `WWW-Authenticate: Bearer error="invalid_token"` | HCG Connect's keys prove this token is not valid. `error.reason` is one of `expired`, `invalid_signature`, `invalid_claims`, `malformed`, `unknown_signing_key`, `no_subject`, `client_not_allowed` | For `expired`, refresh the token with HCG Connect. Sign out only if HCG Connect itself refuses the refresh (`invalid_grant`, `session_not_found` …). Never sign out because of a 401 alone if a refresh has not been tried |
| `503 hcg_unavailable`, `error.retryable: true`, `Retry-After: 30` | The token could not be checked: the keys could not be fetched (`jwks_network`, `jwks_timeout`, `jwks_http_<status>`, `jwks_malformed`) or the token uses a key HCG Connect had not yet published when the keys were last fetched (`signing_key_not_yet_known`, during a key rotation) | Keep the saved sign-in. Show "HCG could not be reached", and retry after `Retry-After` or when the network returns |
| `500 sign_in_check_failed`, `error.retryable: true` | An unexpected failure inside HCG Store while checking | Keep the saved sign-in and retry later. HCG Store logs the failure (never the token) |

None of these grants access, and none changes anything. Before AUTH-02 every failure was a 401, so a desktop app
that woke from sleep before its network was ready, or that called during an HCG Connect outage, was told its
sign-in was invalid.

- **Key caching.** The keys are cached for 1 hour. While cached keys are fresh, an HCG Connect outage does not affect
  desktop calls. After the cache expires, the keys must be fetched again: there is no "use stale keys" grace period,
  so that a key HCG Connect withdraws stops working within the hour even during an outage.
- **Key rotation.** A token naming an unknown key makes HCG Store fetch the keys again (at most every 30 seconds).
  If the key is still missing from a freshly fetched set, the answer is 401 `unknown_signing_key`. If the keys were
  fetched within the last 30 seconds, it is 503 `signing_key_not_yet_known`, so a rotation in progress never looks
  like a sign-out.
- **Capability.** `authOutcomes: true` in `capabilities` and `whoami`. A client that sees it can trust that a 401
  is a real verdict on the token.
- **Tests:** `server/test/auth-resilience.test.ts`. It covers network interruption, JWKS timeout, error and
  maintenance answers, cache expiry, key rotation (published, not yet published, never published, retired),
  invalid signatures, expired and malformed tokens, unexpected failures, and recovery once the network returns.

## 9. Capability flags (contract 2)

`shipPlan`, `draftsListing`, `idempotentRetries`, `signingReports`, `parties`, `hashBoundApproval`, `authOutcomes` (§8a). Together with the
contract-1 flags (`resumableUploads`, `passports`, `submission`, `approval`, `publication`, …), they are in
`GET /api/v1/publishing/capabilities` and `GET /api/v1/publishing/whoami`.

## 10. Tests

- `server/test/publishing-contract.test.ts` covers:
  - server-side authorisation of every operation;
  - every ship-plan intent;
  - idempotent create, declare (resume), complete and submit;
  - Signing Studio signing reports bound to bytes, with signer, owner and publisher kept apart;
  - approval bound to file hashes (`files_changed`, `approval_stale`, invalidation on replacement);
  - the four actions kept distinct.
- The contract-1 suites (`admin-lifecycle`, `publishing`, `distribution-studio`) are unchanged.
