# HCG Store's review of hcg.release-manifest/1 (as verifier and recorder)

Branch `claude/store-legal-readiness`. This is a planning review: nothing is built, no key is generated, and the
publishing contract is unchanged. LifeOS relayed the founder's approval of ES256 as the initial algorithm
("…not authorization to generate production signing keys") on 14 Dec 2026. The Store session has not received it
directly. The draft is not in a repository this session can read, so this review covers the essentials as relayed.

**Overall: the Store supports it.** It suits the Store better than Signing Reports, because the Store can check the
signature itself. The points below should be settled in the standard before the conformance vectors are frozen.

## 1. Product ids: confirmed, with two notes

`product_id` is the HCG Store catalogue id (`catalogue/products.json`), so `hcg-lifeos`, `hcg-mail` and
`hcg-executable-maker` are right.
- **LifeOS Companion already has its own id, `hcg-lifeos-companion`.** Its manifests use that id, not `hcg-lifeos`.
- **`hcg-impactor` is not in the catalogue yet.** It is reserved as the proposed id, and enters the catalogue only once
  the founder and HCG ERP confirm the product (F-22). Until then the Store refuses a manifest for an unknown id.
- **`app_id`:** the platform bundle or package id (e.g. `com.hakmicapitalgroup.impactor`). The Store compares it with
  the bundle id and Team ID that its own macOS check reads, and compares `apple_team_id` with the verified Team ID.

## 2. Points to settle in the standard (objections and clarifications)

1. **PAE bytes.** DSSE's PAE is over the *decoded* payload bytes: `"DSSEv1" SP LEN(type) SP type SP LEN(body) SP body`,
   with LEN as the ASCII decimal byte length. "Payload as transported" can be misread as the base64 text. State
   explicitly that it is the base64-decoded bytes, and include a vector that fails if base64 text is signed.
2. **Signature malleability.** For ES256 raw r‖s, require low-S (s ≤ n/2) from signers and enforce it in verifiers.
   Also refuse DER, and any length other than 64 bytes. Otherwise one signature has two valid encodings, which breaks
   "one record per production signature". In any case the Store keys its audit record on `sha256(PAE)` + `kid`, not on
   the signature bytes.
3. **Canonical form.** Strings and non-negative integers only:
   - integers ≤ 2^53 − 1 (so JavaScript verifiers agree), and no leading zeros;
   - duplicate keys refused;
   - **unknown fields refused**. The fixed optional set (`expires_at`, `min_os`, `apple_team_id`) is the only extension
     in `/1`, the same strictness as `hcg.license/1`.
   - Specify the exact formats: `issued_at` / `expires_at` as RFC 3339 UTC with `Z`, `artifact_sha256` as 64 lower-case
     hex, `build` as an integer, `version` as a string. Also state whether the verifier re-canonicalizes or checks that
     the payload is already canonical. The Store recommends the latter: refuse non-canonical bytes.
4. **Algorithm and key binding.**
   - The envelope `keyid`, payload `kid`, payload `alg` = `ES256` and the key's own `alg`/`crv` (`P-256`) must all agree.
   - The key's optional `products` scope must include `product_id`, and its `environment` must match: `test` keys are
     never trusted by a production verifier.
5. **Retired vs revoked.**
   - `retired`: no new signatures, but manifests issued before `retired_at` stay valid.
   - `revoked`: a compromise, so nothing it signed is trusted, whatever `issued_at` says. `issued_at` is the signer's own
     claim, and a compromised key can backdate it.
   - Say this explicitly, so verifiers never use `issued_at` to rescue a revoked key.
6. **What the signature proves.** It shows that a holder of an HCG release key vouched for these bytes. It does **not**
   show that the build came from `source_commit`, or that the file is notarized. The Store records `source_commit` as
   *reported by the signer*, and keeps Apple's notarization as a separate verified check.
7. **Distribution channels.**
   - Public Store downloads accept only `production` (and `beta` on a beta channel).
   - `adhoc`, `development` and `founder` manifests are recorded, but never make a file a public download. This matches
     the "no public IPA" rule in LIFEOS-DISTRIBUTION-REPLY.md.
8. **Rollback.** `build` is monotonic per `product_id` + `platform` + `arch` + `distribution`. On submission the Store
   refuses a build that is not higher than the last approved one for the same tuple (`integrity` blocker). Verifiers
   that cache the last build can do the same.
9. **Expiry.** If `expires_at` is present, the Store does not serve the file after it. A production manifest normally
   omits it.

## 3. Where (a)–(e) sit in the publishing contract (docs/PUBLISHING-CONTRACT.md)

| Proposal | Place | Notes |
| --- | --- | --- |
| (a) Verify on upload against the embedded production ring; record "verified by HCG Store" | **New §4b "HCG Release Manifest (`hcg.release-manifest/1`)"**, next to §4 Signing Report. The evidence level is **Verified** in §4a: a new state `manifest.state`, either `verified-valid` or `verified-invalid` / `-revoked` / `-mismatch` / `-unknown-key`, with `not-checked` when absent. | A manifest attaches to one stored file (ID **and** SHA-256), like a verification. It must match the stored file's name, size and SHA-256, and the release's product, version and platform, or the result is `mismatch`. Append-only, and recorded in the hash-chained audit as `artifact.manifest-verified`. The ring is server configuration (a file, like `HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE`), never a `VITE_` variable. |
| (b) Reject revoked keys on upload and on download | §4b and §6 (bound to exact bytes) | On upload: refused. On download: a file whose manifest key is revoked later stops being served, and its release shows a `signing` blocker until it is re-signed. Staff are alerted, and approval is not silently withdrawn. |
| (c) "Signed by HCG" on download pages | docs/PRODUCT-PAGES.md, shown only for `manifest.state = verified-valid` with a `production` key | Shown next to the existing macOS signing and notarization lines, never in place of them. It never implies notarization or source provenance (§2.6). |
| (d) Serve the public key document (`GET /api/public/v1/release-keys`) | Optional mirror; not part of the publishing contract | Consistent with the earlier recommendation: verifiers pin the ring in their own signed binaries, and the Store only mirrors it. Separate from `/api/public/v1/licences/keys`; never mixes licence and release keys. Served only after the founder approves production keys. |
| (e) Signature audit chain, one record per production signature | §4b, existing hash-chained audit | Keyed on `sha256(PAE)` + `kid` (§2.2). |
| Capability flag | §9 | `releaseManifests` (contract 2, additive). Executable Maker sends a manifest only when the flag is present. |

## 4. (f) The TypeScript verifier

The Store can build it with `node:crypto` (`verify` with `dsaEncoding: "ieee-p1363"`, P-256 JWK import), with no new
dependency. It needs the **48 conformance vectors**, so please push them to a repository this session can read, or
relay them as text. Build it only after §2 is settled, so the vectors already cover low-S, PAE-over-decoded-bytes,
unknown fields and retired-vs-revoked.

## 5. Still open from earlier

**"Optional: HCG Impactor" beside LifeOS:** answered in docs/handoffs/LIFEOS-DISTRIBUTION-REPLY.md §2.
- On the product page, it uses the existing `relatedProducts`. It shows only while both products have an approved
  release, and LifeOS's own approval never depends on it.
- On the post-purchase page, it is a link to Impactor's product page, proposed but not built. Never a download URL.

It also needs `hcg-impactor` in the catalogue (F-22).

This session cannot message the LifeOS session directly (cloud to local is refused), so this file is the channel.

## 6. Addendum: carrying manifests through HCG Store (LifeOS's follow-up, 14 Dec 2026)

LifeOS reports that Executable Maker, HCG Impactor (.NET), the Swift reference and a Python/OpenSSL check agree on
14/14 end-to-end cases (test keys, synthetic artifacts), and that the Store is the one product not yet compatible.
Checked against the Store's current code, not the 27 Nov snapshot:
- **File names are already exact.** Downloads are served with `Content-Disposition` carrying the stored file name
  unchanged (`server/src/app.ts`). The declared name is checked against the uploaded file, and a Release Passport is
  refused if it names another file.
- **Attachments already exist.** `POST /api/v1/publishing/artifacts/:id/passport` attaches an HCG Release Passport to a
  verified file and refuses one that does not describe those exact bytes. A Signing Report attaches the same way.
- **No manifest is accepted today.** `.json` is not an artifact format, so a `.hcgmanifest.json` uploaded as a file
  would be refused.

### Proposed placement (publishing contract §4b, additive; capability flag `releaseManifests`)

| # | LifeOS asked | Store proposal |
| --- | --- | --- |
| 1 | Accept `<artifact file name>.hcgmanifest.json` beside its artifact, or as an attachment like Release Passports | **As an attachment, not a sibling file:** `POST /api/v1/publishing/artifacts/:id/manifest` (action `artifacts.manifest` in Ship to Store's prepare steps). The body is the DSSE envelope bytes, exactly as signed, with no wrapping. It is accepted only after HCG Store has verified the file (`status = verified`), like a passport. A sibling upload would be a second artifact with its own validation, approval and download, which is the wrong model for evidence about one file. The `<artifact file name>.hcgmanifest.json` name stays the name it is **served** under (item 4). One manifest per file; a second, different manifest for the same bytes is refused (`409 manifest_exists`). The same bytes again are an idempotent success. |
| 2 | Verify on upload | As in §2 and §3(a). DSSE shape, PAE over the decoded payload, ES256 raw r‖s (64 bytes, low-S), canonical payload with unknown fields refused, `kid` in the configured ring with a matching `alg`/`crv`, product scope and environment, and the key not revoked. Then the binding: `artifact_name` = stored file name, `artifact_size` = stored size, `artifact_sha256` = stored SHA-256. `product_id`, `version`, `platform` must match the release and file, and `build` must equal the release's build (the Store holds it as a string, `"42"`, so it is compared as `String(build)`). Any failure → `422 manifest_invalid` with the reasons; nothing is stored. Success → evidence `manifest.state = verified-valid`, audit `artifact.manifest-verified`. **Verified by HCG Store, superseding "reported".** |
| 3 | At approval for `internal-testing` or `public`, refuse `founder`/`development` and any test-environment key | **Agreed, a little stricter.** A readiness blocker (category `signing`) at the approval step, by eligibility:<br>• `private`: any manifest, test keys included (drafts only).<br>• `internal-testing`: production-environment key; `distribution` ∈ `production`, `beta`, `adhoc`.<br>• `public`: production-environment key; `production` on the `stable` channel, `beta` on the `beta` channel. `adhoc` is never public (no public IPA, LIFEOS-DISTRIBUTION-REPLY.md §4).<br>`founder` and `development` never pass beyond `private`. Whether a manifest is **required** for approval, or optional at first, is the founder's call (F-24). The Store proposes optional until production keys exist, then required for products that adopt it. |
| 4 | Serve the manifest bytes unchanged, and the artifact under its exact name | Artifact: already the case. Manifest: `GET …/files/:id/manifest` beside each download path (public and protected), served as `application/vnd.hcg.release-manifest.v1+json` (DSSE envelope), named `<artifact file name>.hcgmanifest.json`, byte-for-byte as received. It is never reformatted or re-serialized, and the response has no extra JSON envelope. It is available wherever the artifact itself is downloadable, and nowhere else. A download refused for a revoked key refuses the manifest too. |

**Before building it, the Store needs:**
- the 14 end-to-end cases and the 48 vectors (`cases.json`, `keys/test-ring.json`, public keys only);
- answers on §2.1–§2.5;
- the founder's go-ahead to change the publishing contract (F-24).

The vectors should be pushed to a repository this session can read, or relayed through the founder, because this
session cannot reach the LifeOS session. With them, the build is about a day: the verifier on `node:crypto`, the attach
route, evidence and readiness, the serve route, contract §4b, and tests that run the shared cases.
