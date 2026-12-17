# Commercial qualification sequence and launch checklist: HCG Store and LifeOS 1.0

Status: **updated 16 Dec 2026, after the founder's Commercial Readiness Authorization. This document authorises
nothing by itself.**
- **Coordination:** LifeOS receives this sequence in `docs/handoffs/LIFEOS-CONTRACT-1.0.0.md`.
- **Payments stay disabled through stages 1–10.**
- **Each stage needs the founder's approval** wherever it is marked.

Legend:
- **Approval:** a decision only the founder makes.
- **Hands:** the founder in person, on their Mac, GitHub or Fly account.
- **Check:** a reading compared with a written expectation.
- **Store / LifeOS:** work done by that session, on a branch, for the founder's review.

A failed check stops the stage.

## Dependencies (why the order is what it is)

| Stage | Needs | Because |
| --- | --- | --- |
| 1 Access hardening | — | The signing key will be readable by anyone who can deploy or run production workflows |
| 2 Contract | — (runs alongside 1) | Both apps must verify the same way before any production key exists |
| 3 D15 qualification | 1 (H3–H4: production runs need the founder's approval) | U1 runs on the production Machine |
| 4 Deployment approval | 1 (H6 pins merged with the upgrade), 3 | The merge carries the hardened workflows |
| 5 Upgrade | 4 | — |
| 5a HCG Mail declaration | 5 (privacy API from migration 17) | Otherwise the next HCG Mail release is refused by the privacy gate |
| 6 Key ceremony | 1 (H13 recorded), 2 (LifeOS confirmed 1.0.0), 5 (key endpoints exist) | — |
| 6a LifeOS pins production keys | 6 | **Added:** the canary can only be verified by a LifeOS build that embeds the production public keys |
| 7 Canary | 6a | — |
| 8 Signed-binary qualification | 6a, 7 (the revoked canary is part of it) | Proves the final binary refuses it |
| 9 Notarization | 8 | Then Gatekeeper and staple checks on the notarized build (**adjusted:** they belong after notarization) |
| 10 Private distribution | 5, 9 | Private upload is not blocked by the privacy gate (only public eligibility is) |
| 11 Commercial activation | 10, plus each item's own conditions | Separate approvals |

## Stage 1 — Production access hardening

Full instructions, consequences and undo steps: [PRODUCTION-ACCESS-HARDENING.md](PRODUCTION-ACCESS-HARDENING.md) §4.
1. **Hands.** H1: two-factor authentication on GitHub, Fly.io and the Apple Account. Recovery codes offline.
2. **Hands.** H2: review the repository collaborators.
3. **Hands.** H3: GitHub Actions settings: allowed actions, read-only default token, fork approval.
4. **Hands.** H4: the `production` environment allows `main` only, with the founder as required reviewer.
5. **Hands.** H5: list every secret store's names (`gh secret list …`); note any copy of `FLY_API_TOKEN` outside `production`.
6. **Check.** H6 and H6b: action SHAs and the flyctl checksum are reviewed and on the branch; confirm them on the Mac (`--check`, `install-flyctl.sh --verify`). They protect production only once merged to `main`.
7. **Hands.** H8: inventory the Fly tokens and who uses each.
8. **Hands + Check.** H9: create an app-scoped deploy token with a 90-day expiry, piped straight into `production`; `mode=status` passes.
9. **Approval + Hands.** H10: delete the repository-level copy; `mode=status` passes. H11: revoke the organisation
   token and unused deploy tokens; `mode=status` passes again. If a token may be compromised, H11 comes first.
10. **Hands.** H12: review `HCG_IMPORT_TOKEN`.
11. **Hands.** H7 comes later: protect `main` right after the stage 4 merge.
12. **Hands.** H13: write the access record. It is the gate for stage 6.

## Stage 2 — Shared licensing contract reconciliation

Source: [contracts/hcg-license-v1.md](contracts/hcg-license-v1.md) **1.0.0**, with its conformance vectors.
1. **Store (done).** Contract 1.0.0 covers:
   - the verification order (revocation before time, product and edition);
   - the `canary.` namespace;
   - the requirements for apps;
   - the network identity;
   - the configuration names.
   It comes with 23 licence vectors and 4 revocation-list vectors, which the Store passes.
2. **LifeOS.** Run every vector in its licence tests. Pin the contract version and the vectors' SHA-256. Fix its
   ceremony helper to use `HCG_STORE_LICENSE_SIGNING_KEY`. Confirm in a handoff.
   - **Checked 16 Dec 2026 against `claude/lifeos-licensing` @ `8cc7830`** (the branch on GitHub; the 1.0 RC
     `b7f9148` is local to LifeOS and was not visible): **not yet conformant.** It references the contract but does
     not pin version 1.0.0 or the vectors' SHA-256 (`32a0b35b…a7f6`). It does not run the 23 + 4 vectors, and it has
     no `canary.` handling. No ceremony helper or signing-key variable is on that branch. What its documentation and
     test list describe matches 1.0.0 (not re-run here; Swift is not available in this container): test kids are
     never trusted, an empty production key ring, revocation by `lic` covering re-issues, retired keys still
     verifying, and identifier-free daily revocation fetches. Requested from LifeOS (see the handoff).
   - No change to the shared contract without a coordinated version and review: any field change is a new contract
     version, agreed by both sides.
3. **Approval.** The founder accepts contract 1.0.0 once both sides confirm.

## Stage 3 — D15 upgrade qualification

Source: [PRODUCTION-RECONCILIATION.md](PRODUCTION-RECONCILIATION.md) §3, §3.1.
1. **Store (done locally).** The migration 16→25 rehearsal, the old-image rollback rehearsal, and the preservation
   matrix all pass. So do `npm run check` and the full browser suite.
2. **Hands + Check.** U0: `mode=status`, recording the machines, image, certificate and health.
3. **Hands + Check.** U1: `mode=migration-dry-run` on the Machine: `ok: true`, integrity `ok`, 0 foreign-key
   problems, audit chain intact.
4. **Approval.** U3 decisions:
   - the privacy gate: approve the HCG Mail declaration at 5a (recommended), or use `report` for a stated period;
   - the LifeOS offers: `announced` or `draft`.

## Stage 4 — Explicit founder deployment approval

1. **Approval.** Merge `claude/store-legal-readiness`, including the H6 pins, into `main`. Write down the merge
   commit SHA: it is the deployment commit.
2. **Hands.** H7: protect `main`.
3. **Approval.** Approve the deployment of exactly that SHA, with `HCG_STORE_PAYMENT_PROVIDER=none`.

## Stage 5 — Store upgrade and health verification

1. **Hands.** U4: `mode=deploy` from `main`; approve the run. It takes the pre-deploy backup and runs the dry run
   first.
2. **Check.** U5, the 8 smoke checks:
   - `--expect-commit <SHA>`;
   - health `payments: disabled`;
   - the same HCG Mail release and an anonymous download with a matching SHA-256;
   - sign-in and Control Center; the Overview shows "Founder: Yes";
   - LifeOS offers not purchasable;
   - keys and revocations answer 404.
3. **Approval + Hands.** U6, only if a check fails: roll back to the recorded image.
4. **5a. Hands.** Privacy & Compliance → HCG Mail: create, submit and approve the declaration from
   `docs/privacy/drafts/hcg-mail-windows-1.0.0-beta.1.json`. The published release is unaffected either way;
   approval removes its remediation flag and lets the next release be approved (after a revision covering its
   version).

## Stage 6 — Production key ceremony

Source: [LICENCE-KEY-CEREMONY.md](LICENCE-KEY-CEREMONY.md) §2.
1. **Approval.** Production key generation and provisioning, with the key ids.
2. **Hands.** Prepare the media:
   - an encrypted ceremony image on removable storage;
   - two further encrypted media for the recovery copies;
   - a passphrase of at least 16 characters, kept apart from them.
3. **Hands + Check.** Offline:
   - generate current and next, each with a recovery copy;
   - read the fingerprints aloud and write them on the paper record;
   - verify the copies on the second medium;
   - `check` the planned key set.
4. **Approval.** Commit the public `verification-keys.json` and `HCG_STORE_LICENSE_KEY_ID`, through a reviewed pull
   request.
5. **Hands.** `fly secrets import --stage` of the **current** key only, as `HCG_STORE_LICENSE_SIGNING_KEY`. Delete
   the plain files and eject the image.
6. **Hands + Check.** Deploy. `/api/public/v1/licences/keys` shows current and next, with fingerprints matching the
   paper. Then `record-keys`.
7. **6a. LifeOS.** Build a release candidate that embeds both production public keys (contract, requirement 1).

## Stage 7 — Production canary issuance and revocation

Source: LICENCE-KEY-CEREMONY §5.
1. **Approval.** Exactly one canary, for `canary.lifeos-ceremony`.
2. **Hands.** Deploy with `HCG_STORE_LICENCE_CANARY=authorized` and `HCG_STORE_LICENCE_CANARY_APPROVED=founder-approved`.
3. **Hands.** `licence-canary issue --ttl-hours 1`.
4. **Hands + Check.** Enter it into the 6a build. LifeOS says "another HCG product" (`wrong_product`, the signature
   verified) and unlocks nothing.
5. **Hands + Check.** `licence-canary revoke`. The id appears in the signed revocation list. LifeOS now reports
   `revoked`.
6. **Hands.** `licence-canary record` and `verify-audit`. Keep the sanitized record.
7. **Hands.** Deploy without the canary settings.

## Stage 8 — LifeOS signed-binary qualification

These are LifeOS's gates; the Store lists them and does not describe their state.
1. **Approval + Hands.** Developer ID signing of the release build.
2. **LifeOS.** On the signed binary:
   - the contract vectors;
   - the revoked canary is refused;
   - the network identity (exact headers);
   - the entitlements and hosts (`codesign -d --entitlements -`, `strings`), compared with the privacy draft;
   - every skipped test listed and explained, never counted as passing.

## Stage 9 — Apple notarization

1. **Hands.** Set up the notarization credential, following LifeOS's procedure.
2. **Approval + Hands.** Submit for notarization, then staple.
3. **Check.** Gatekeeper (`spctl -a -vv`) and staple validation on the notarized build.

## Stage 10 — Private Store distribution

1. **Approval + Hands.** Ship to Store: upload the notarized build as a **private** draft.
2. **Hands.** `verify-macos-signing.yml` from `main` records HCG Store's own notarization check of the stored bytes.
3. **Check.** Private approval and a private download work for the founder. Public eligibility stays off.

## Stage 11 — Commercial activation (each a separate founder approval)

Not prepared in this document. Each item has its own conditions and production checks:
1. **Privacy.** The LifeOS privacy declaration, reviewed and approved (draft `hcg-lifeos-macos-1.0.0.json`). Public
   approval requires it.
2. **Publication.** `HCG_STORE_PUBLICATION_PRODUCTS` includes `hcg-lifeos`, then public approval and publication.
3. **The pre-order listing and its dates** (LIFEOS-PREORDER-001).
4. **Live payments** through HCG Payments, with their own qualification.
5. **Licensed downloads and guest commerce, with mail** ([ACCESS.md](ACCESS.md)).
6. **Founding campaign opening.** Recorded once by HCG Payments after the founder's authorisation; the Store follows
   it without a deploy ([LIFEOS-FOUNDING-CAMPAIGN.md](LIFEOS-FOUNDING-CAMPAIGN.md)). Before it: confirm how the
   30 days are counted. HCG Payments ends at 24:00 on opening day + 30; the Store's withdrawn proposal ended one day
   earlier.
7. **Transactional email.** Founder actions F-E1–F-E6 in [EMAIL.md](EMAIL.md): DNS lookup, provider and domain
   choice (recommended: Amazon SES `eu-north-1`, `transactional.hakmicapitalgroup.com`), account, DNS records,
   adapter and inbox qualification. No purchase, DNS change or send without that approval.
8. **Stripe customer emails off.** Stripe's own receipts and refund emails stay disabled in the Stripe dashboard,
   so customers get one email system (HCG Store's). (HCG Payments checklist 6.4.)
9. **HCG Payments block**, verbatim from HCG Payments (17 Dec 2026). This list is the single shared commercial
   readiness checklist.
   - 11.1 Roll the previously exposed live Stripe secret key in the Stripe Dashboard. It is in no HCG system but stays valid at Stripe until rolled.
   - 11.2 Stripe Dashboard: customer emails (receipts, refunds) off.
   - 11.3 Run `npm run qualify:stripe:both` on the founder's Mac: baseline 66fc376 and A1 c58f1c6, both green, evidence kept separately.
   - 11.4 Accountant: review the provisional NS 4102 mappings and the VAT treatment.
   - 11.5 Counsel: the withdrawal-period rule, the 60-minute margin, campaign day counting, trial Option B, and the customer wording.
   - 11.6 Founding window: the reviewed catalogue ends Founding at 2027-01-01 00:00 Oslo. Before any paid pre-order after that, the founder either changes the date or adopts the 30-day-from-opening proposal. Recording the opening (`commercial-opening`) is its own founder-authorised step.
   - 11.7 Separate founder approvals for the live key, the live webhook endpoint, the live smoke purchase and its live refund, and live mode. Until then payments stay test-only and the Founding campaign stays unopened.

   Note on 11.6: the founder confirmed the rolling 30-day campaign directly to HCG Store (17 Dec 2026). This
   settles 11.6 in favour of the rolling campaign; the fixed 2027-01-01 end no longer applies. As confirmed:
   - Founding Edition 699 NOK, Standard Edition 999 NOK.
   - The campaign lasts 30 full calendar days following the opening day. The opening day does not count towards
     the 30 days. Time zone: Europe/Oslo. There is no fixed 1 January deadline.
   - An extension requires recorded founder authorisation. Shortening the campaign, or reopening one that has
     ended, is prohibited.
   - HCG Payments remains the authoritative source of campaign information. Before activation, both prices
     remain announced and unavailable for purchase.

   The Store consumes this from HCG Payments (offer-windows.ts: before the opening, both prices are announced, have
   no dates and are not purchasable; an order is refused with 409 `offer_not_open`). Recording the opening
   (`commercial-opening`) is still its own founder-authorised step.
10. **Withdrawal period.** `hcg.withdrawal-period/1` (HCG Payments authoritative) is implemented on both sides in test
   mode. Its statutory calculation (`next-working-day`) and the 60-minute operational margin remain subject to legal
   review.

## Qualified commit pairs (Store ⇄ HCG Payments, test mode)

| Pair | HCG Store | HCG Payments | Use |
| --- | --- | --- | --- |
| Baseline | `66fc376` | harness `2df18c0` (run 1 of `qualify:stripe:both`; earlier recorded by its branch name) | Real-Stripe run 1, never repeated for later Store work. Local run passed 36/0 on 17 Dec 2026 (founder's report); evidence review pending; not yet qualified |
| A1-W1 (17 Dec 2026) | `c58f1c6` | `58bc9d1` | **Superseded by A1-W2 for the real-Stripe A1 run; kept with all its evidence.** Joint e2e 32/32, full suite 231 passed / 9 skipped (sandbox). No real-Stripe run was made at this pair (dry runs only, stopped before payment) |
| **A1-W2** (17 Dec 2026) | `2392829` | `5a6f805` (harness `2df18c0`) | The current commercial candidate: the A1 real-Stripe run (11.3) is locked to exactly this pair. Status below |

### A1-W2 status (17 Dec 2026)

Exact executable references:
- HCG Store `2392829d3af77f0bfe10ea3a9ac628876d9c2290`;
- HCG Payments `5a6f805` (production code);
- qualification harness: HCG Payments `2df18c0`. It changes only tests, test environment and docs relative to
  `5a6f805`, and pins `a1` to Store `2392829` in `testenv/qualified-commits.json`.

| Step | Status |
| --- | --- |
| Joint automated qualification | **Passed.** HCG Payments, at `2392829`: full suite 243 passed / 9 skipped (Stripe sandbox), `campaign-e2e` 5/5, `a1-e2e` 11/11. Reproduced independently by HCG Store (fresh clone of `2df18c0` against a Store checkout at exactly `2392829`): the same results |
| Founder acceptance of A1-W2 as the next commercial candidate | **Approved** by the founder (17 Dec 2026), for final commercial qualification |
| Local Stripe execution (real-Stripe TEST mode, 11.3) | **Passed** on the founder's Mac (17 Dec 2026, reported by the founder): baseline `66fc376` 36 passed / 0 failed; A1-W2 `2392829` 41 passed / 0 failed; six successful test payments and four successful test refunds; no qualification check skipped. Evidence package: HCG Payments commit `d864888` (local at the time of writing; the HCG Payments session is authorised to push it to its private repository) |
| Independent evidence review | **Pending.** HCG Store has not seen the evidence package; the result above is the founder's report |
| Open item for HCG Payments | **Unresolved:** a discrepancy in the long-stop refund status, reported by the founder from the sandbox runs. Kept open for HCG Payments to investigate; it is not resolved by the passing counts above |
| Final GATE-A qualification | **Pending** the independent evidence review and the long-stop item |
| Production activation | **Not authorised** |

A1-W2 is not described as fully Stripe-qualified or production-ready until the evidence review and final GATE-A
qualification are complete; a passing local run alone does not qualify it. Later Store
commits that change only documentation or workflow settings do not change the candidate: it stays exactly `2392829`.
A1-W1 and its evidence are kept; HCG Payments keeps it under `history` in its pins file, and the historical baseline
pin (`66fc376`) is unchanged.

Note on 11.3: the HCG Payments block above is verbatim from 17 Dec 2026 and still names `c58f1c6`. HCG Payments'
runbook at `2df18c0` (`docs/qualification/STRIPE-REAL-QUALIFICATION.md`) now runs `qualify:stripe:both` as run 1,
the baseline `66fc376`, then run 2, A1 at `2392829`. No real-Stripe run was ever made at A1-W1, so none is repeated.
