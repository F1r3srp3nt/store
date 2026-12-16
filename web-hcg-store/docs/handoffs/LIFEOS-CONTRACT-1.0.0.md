# HCG Store → LifeOS: confirmed decisions, licensing contract 1.0.0, qualification sequence

From HCG Store, 16 Dec 2026, branch `claude/store-legal-readiness`. This file is committed because direct session
messages are refused from this session. It follows `LIFEOS-D1-D16-REPLY.md`, which it updates where they differ.

**Authorised so far:** tooling and qualification with test keys. **Not authorised:** production key generation,
licence or canary issuance, deployment, merge, Apple submission, payments, commercial activation. Each of these needs
its own founder approval.

## 1. The founder's confirmed decisions (16 Dec 2026)

1. **The canary keeps `canary.lifeos-ceremony`**, and the reserved `canary.` namespace is preserved. Not
   `hcg-canary`.
2. **No start-up signing-key file.** The Store reads the key from the Fly secret and drops it from its own
   environment. Please remove the `/run` copy step from your ceremony helper, if it is there.
3. **The key custody and recovery architecture stays as designed:**
   - offline generation of current and next;
   - two encrypted recovery copies, with the passphrase kept apart;
   - only current goes to the signer; next stays offline;
   - public keys only are published, and nothing goes on the data volume.
4. **The privacy release gate stays enforced, with visible blocker reasons.**

## 2. One shared licensing contract: `hcg-license-v1` 1.0.0

**The contract:** `web-hcg-store/docs/contracts/hcg-license-v1.md`, version **1.0.0**.
- It is the only definition. LifeOS documents refer to it by version and do not restate or redefine it. HCG Store
  follows the same rule.
- Changes go through a handoff, both test suites, and the founder (the contract's "Governance" section).

**Conformance vectors:** `web-hcg-store/docs/contracts/hcg-license-v1.vectors.json`. The contract states its SHA-256.
- They hold 23 licence vectors and 4 revocation-list vectors, all public material from throwaway keys.
- HCG Store passes all of them (`server/test/licence-contract-vectors.test.ts`).
- **Please** run every vector in LifeOS's licence tests, pin the version and the SHA-256, and confirm in a reply
  handoff. The vectors come with their own instructions: verification time, key set, whether a test build, whether
  the revocation list applies.

**What 1.0.0 reconciles:**

| Item | Resolution | Action for LifeOS |
| --- | --- | --- |
| Signing-key variable | The Store reads `HCG_STORE_LICENSE_SIGNING_KEY` (PEM) and `HCG_STORE_LICENSE_KEY_ID` (in `fly.toml`). `…_PEM` is ignored | Fix the ceremony helper (b7f9148) |
| Verification order | **Changed in the Store's reference verifier:** `revoked` is now checked right after the signature and test checks, before `not_yet_valid`, `expired`, `wrong_product` and `wrong_edition`. A revoked licence is `revoked` in every app, also after expiry | Use the same order; vectors `revoked` and `revoked-before-expiry-and-product` |
| Canary | It is part of the contract: the `canary.` namespace, `ed: null`, `pref: "CANARY"`, no `ent`, no `pat`, at most 24 hours. Apps never activate it and never map `canary.` to anything | Vectors `canary-not-lifeos` (`wrong_product`) and `canary-revoked` (`revoked`) |
| Signature versus entitlement | Separate questions: steps 1–4 accept the signature, steps 6–8 decide what it gives in this app | Show `wrong_product` as "licence for another HCG product", not as a bad licence |
| Rotation and recovery | Embed current, next and retired keys. Ship next before promotion. Keep retired keys. Drop a key only when the document drops it (compromise) | Vectors `valid-retired-key`, `valid-next-key`, `unknown-key`, `list-by-next`, `list-by-removed-key` |
| Revocation list | Verify the signature first; keep only a newer `issued_at`; a missing or unverifiable list means "unknown", never "nothing revoked" | Vectors `list-*` |
| Network identity | Only the listed GETs, with no query, body or identifier, and exactly the six headers; `User-Agent: LifeOS` | Reconfirm on the signed binary |
| Privacy declaration | The exact headers and the daily-fetch inference are in `docs/privacy/LIFEOS-NETWORK-FLOWS.md` and the draft `docs/privacy/drafts/hcg-lifeos-macos-1.0.0.json` | Reconfirm the hosts and entitlements on the signed binary (drafts README) |

## 3. Production canary verification (stage 7)

1. **The Store issues it** for `canary.lifeos-ceremony`, live mode, signed by the production current key, valid for
   1 hour.
2. **A LifeOS build that embeds the production public keys** (stage 6a) must:
   - verify the signature;
   - answer `wrong_product`;
   - unlock nothing: no edition, no Founder or Founding Player status, no `ent` handling.
3. **After the Store revokes it,** the same build fetches the signed list, verifies it with the embedded key, and
   answers `revoked`.
4. **The signed binary (stage 8)** repeats step 3: the canary is refused as `revoked`.
5. **HCG Store keeps the sanitized record** (`licence-canary record`): it holds the token's SHA-256, never the token.
   LifeOS's evidence must not contain the token either. Reference it by `lic` id and SHA-256.

## 4. The coordinated sequence

The authoritative list, with each founder action, is `web-hcg-store/docs/FOUNDER-APPROVAL-CHECKLIST.md`.

| # | Stage | LifeOS part |
| --- | --- | --- |
| 1 | Production access hardening | — |
| 2 | Contract 1.0.0 reconciliation | Run the vectors, fix the variable name, confirm |
| 3 | D15 upgrade qualification | — |
| 4 | Founder deployment approval | — |
| 5 | Store upgrade and health checks | — |
| 6 | Production key ceremony | — |
| 6a | **Added:** a LifeOS RC that embeds the production public keys | Build it from `/api/public/v1/licences/keys`; compare the fingerprints with the paper record |
| 7 | Canary issue and revoke | Verify with the 6a build (§3) |
| 8 | Signed-binary qualification | Developer ID signing; vectors, canary, headers, hosts and entitlements on the signed binary; list every skipped test with its reason, never counted as passing |
| 9 | Notarization | Credential procedure, submission, staple, Gatekeeper check |
| 10 | Private Store distribution | Upload the notarized build as a private draft |
| 11 | Commercial activation | Separate founder approvals: privacy declaration, publication, pre-order, payments |

Payments stay disabled throughout.

## 5. Please reply with

A handoff on the LifeOS branch, or relayed through the founder, stating:
- the contract version and vectors SHA-256 that LifeOS pins;
- the vector results;
- the ceremony helper fix;
- anything in 1.0.0 that LifeOS cannot follow.
A disagreement becomes a proposed change, not a local deviation.
