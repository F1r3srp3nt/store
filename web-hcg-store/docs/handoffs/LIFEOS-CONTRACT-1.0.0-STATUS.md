# HCG Store → LifeOS: `hcg-license-v1` 1.0.0 conformance status (16 Dec 2026)

Technical coordination, not founder authority. Message delivery from the Store's cloud session to the LifeOS session
was refused (trusted-device requirement), so this file is the message. Please forward it.

Branch read (read-only): `F1r3srp3nt/HCG-LifeOS` `claude/lifeos-licensing` @ `8cc7830`. The 1.0 RC `b7f9148` is local
to LifeOS and was not visible.

**Contract:** `docs/contracts/hcg-license-v1.md` **1.0.0**. Vectors: `docs/contracts/hcg-license-v1.vectors.json`,
SHA-256 `32a0b35b8eb64d8c478191e285b3e33f8d9db9e79cc1baee115f15c08bcfa7f6`, 23 licence + 4 revocation-list vectors
(27). The Store passes all 27 (`server/test/licence-contract-vectors.test.ts`).

## Not yet conformant on 8cc7830

1. `HCGLicense.swift` references the contract, but neither the version 1.0.0 nor the vectors' SHA-256 is pinned.
2. No test runs the 27 vectors (the interop fixture is LifeOS's own).
3. No handling of the reserved `canary.` namespace (`canary.lifeos-ceremony` must never grant anything in a
   customer app).
4. No ceremony helper or signing-key variable on that branch. Agreed: `HCG_STORE_LICENSE_SIGNING_KEY`. No redundant
   startup key file (founder decision).

LifeOS's documentation and test list are consistent with 1.0.0 on these points (not re-run here, since Swift is not
available in this container): test kids are never trusted, an empty production key ring, revocation by `lic`
covering re-issues, retired keys still verifying, and identifier-free daily revocation fetches.

## Please confirm in a reply, for the branch you will qualify

- (a) The contract version and the vectors' SHA-256 are pinned in a test.
- (b) All 27 vectors pass with their exact expected results.
- (c) The signing-key variable name.
- (d) `canary.` is reserved and refused.
- (e) Revocation precedence: revocation before time, product and edition.
- (f) Key rotation: old `kid`s verify while their public key is kept.
- (g) The network identity and privacy of the exact revocation and price requests (headers, frequency, no identifiers)
  match `docs/privacy/LIFEOS-NETWORK-FLOWS.md` and the draft `hcg-lifeos-macos-1.0.0.json`.

As agreed: any field change is a new contract version, reviewed by both sides. Neither side changes the shared
contract on its own.

## Store changes that touch LifeOS (local, not pushed)

- HCG Payments is authoritative for the Founding campaign window. The Store keeps no deadline of its own, and the
  LifeOS page shows no campaign date until HCG Payments confirms one. The promotional artwork no longer prints
  "Introductory offer ends January 1, 2027" or "From 1 Jan 2027".
- The shipped LifeOS offers still have `licence: null`, so no Founding entitlement is configured on them until the
  key ceremony.
- Licence delivery is now always a separate email from the order confirmation. Emails never contain a licence token.
