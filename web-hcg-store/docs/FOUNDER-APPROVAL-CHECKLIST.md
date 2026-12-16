# Founder approval checklist: LifeOS 1.0 on HCG Store

Status: **prepared 16 Dec 2026 for the founder's review. This document authorises nothing.** Each step below happens
only when the founder gives that step's approval. Steps marked **Hands** need the founder in person: their Mac,
their removable media, their GitHub or Fly sign-in. Nothing in this list can be done by a Claude session.

Legend:
- **Approval:** a decision only the founder makes.
- **Hands:** a physical interaction by the founder.
- **Check:** a reading the founder compares with a written expectation.

The phases are in order. Within a phase, the steps are in order. A failed check stops the phase.

## Phase A — Access hardening (before any key exists)

Source: [LICENCE-KEY-CEREMONY.md §1.2](LICENCE-KEY-CEREMONY.md).

1. **Hands. GitHub → Settings → Collaborators.** Write and admin access founder-only, or each person reviewed by name.
2. **Hands. GitHub → Settings → Environments → `production`.**
   - Deployment branches: `main` only.
   - Required reviewer: the founder. Leave "prevent self-review" off.
3. **Hands. GitHub → Settings → Branches.** Protect `main`: pull requests required, no force push, no deletion.
4. **Hands. GitHub → Settings → Secrets → Actions.** Delete any repository-level `FLY_API_TOKEN`; keep only the
   `production` environment secret.
5. **Hands (Mac, `fly`).** Replace the Fly tokens:
   - `fly tokens list`;
   - revoke the organisation token "hcg-store github actions" and unused deploy tokens;
   - create an app deploy token (`fly tokens create deploy -a hcg-store -x 720h`) and put it into the `production`
     environment secret. Do not print it; paste it straight into GitHub.
6. **Hands (Mac).** `fly orgs show personal`: the founder is the only member and admin.
7. **Approval.** Pin `superfly/flyctl-actions/setup-flyctl` to a commit SHA. The founder reads the SHA from that
   repository; the workflow change is prepared on request and merged with step 9.
8. **Check.** Write the review result (date, who checked, what was found) in the paper ceremony record.

## Phase B — D15: controlled Store upgrade (payments stay disabled)

Source: [PRODUCTION-RECONCILIATION.md §3](PRODUCTION-RECONCILIATION.md).

9. **Approval.** Merge the reviewed branch into `main`. Write down the exact commit SHA: that is the deployment commit.
10. **Hands (GitHub Actions).** U0: run Deploy → `mode=status`. Record the machines, image, certificate and health.
11. **Hands (GitHub Actions).** U1: run `mode=migration-dry-run`.
    - **Check:** `ok: true`, integrity `ok`, 0 foreign-key problems, audit chain intact.
12. **Approval.** U3 decisions:
    - **Privacy gate:** approve HCG Mail's privacy declaration first (recommended), or deploy with
      `HCG_STORE_PRIVACY_GATE=report` for a stated period.
    - **LifeOS offers:** `announced` (prices shown, not purchasable) or `draft` (hidden) for the upgrade.
13. **Approval + Hands (GitHub Actions).** U4: run `mode=deploy`.
    - It runs the tests and the migration dry run, writes the pre-deploy backup, then deploys.
    - `HCG_STORE_PAYMENT_PROVIDER=none` stays.
14. **Check.** U5, the 8 smoke checks in order:
    - `--expect-commit <SHA from step 9>`;
    - health `payments: disabled`;
    - the same HCG Mail release, and an anonymous download with a matching SHA-256;
    - sign-in and Control Center; the Overview says "HCG confirms you as Founder for HCG Store: Yes";
    - LifeOS offers not purchasable;
    - keys and revocations answer 404.
15. **Approval + Hands.** U6 rollback, only if step 14 fails:
    - `fly deploy --image hcg-store:deployment-01M8P4J8595P2XA0G74NMNPQCT`;
    - restore the pre-deploy backup only for damaged data.
16. **Hands (browser).** Privacy & Compliance: approve HCG Mail's declaration, if not done at step 12, before the next
    public HCG Mail release.

## Phase C — D1: production licence keys (needs its own approval)

Source: [LICENCE-KEY-CEREMONY.md §2](LICENCE-KEY-CEREMONY.md).

17. **Approval.** Production key generation and provisioning. Name the key ids (for example `hcg-store-lic-2027-1`
    current, `-2` next).
18. **Hands.** Prepare the media:
    - one encrypted disk image on a removable drive for the ceremony;
    - two further encrypted removable media (OFFLINE-A, OFFLINE-B) for the recovery copies;
    - a passphrase of at least 16 characters, kept in a password manager and on sealed paper, apart from the media.
19. **Hands (Mac, network off).** In a clean checkout of the deployed commit, with the passphrase read by
    `read -rs` (never typed on a command line):
    - generate the current key, with a recovery copy;
    - generate the next key, with recovery copies only on offline media.
    - **Check:** read each fingerprint aloud and write it on the paper record.
20. **Hands + Check.** Copy each recovery copy to the second medium. Verify each copy with `public-entry`: the
    fingerprint must match the paper record.
21. **Check.** `licence:keys check`: exactly one `next`, no duplicates, no private material, no `test-` key.
22. **Approval.** Commit the public `verification-keys.json` and `HCG_STORE_LICENSE_KEY_ID` in `fly.toml` (reviewed,
    merged to `main`).
23. **Hands (Mac, network on).**
    - `fly secrets import --stage --app hcg-store < secret.env` from inside the encrypted image. The variable name is
      `HCG_STORE_LICENSE_SIGNING_KEY`, and only the current key goes in.
    - Delete the plain files once the recovery copies are verified, then eject the image.
24. **Hands (GitHub Actions).** Deploy.
    - **Check:** `/api/public/v1/licences/keys` shows `current` and `next`, with fingerprints matching the paper.
    - Then `record-keys` over SSH.
25. **Hands (LifeOS build).** LifeOS pins both public keys from the endpoint.

## Phase D — D16: the canary licence (needs its own approval)

Source: [LICENCE-KEY-CEREMONY.md §5](LICENCE-KEY-CEREMONY.md).

26. **Approval.** Issue exactly one canary for `canary.lifeos-ceremony`, the designated non-sellable test product.
27. **Hands (GitHub Actions).** Deploy with `HCG_STORE_LICENCE_CANARY=authorized` and
    `HCG_STORE_LICENCE_CANARY_APPROVED=founder-approved`.
28. **Hands (SSH).** `licence-canary issue --ttl-hours 1`, with the reason and names.
29. **Hands (Mac, LifeOS).** Enter the token. **Check:** LifeOS says "another HCG product" (`wrong_product` after the
    signature verifies) and unlocks nothing.
30. **Hands (SSH).** `licence-canary revoke`.
    - **Check:** the id is in `/api/public/v1/licences/revocations`.
    - LifeOS's revoked-state test passes before the canary expires.
31. **Hands (SSH).** `licence-canary record` and `verify-audit`. Keep the sanitized record with the paper record.
32. **Hands (GitHub Actions).** Deploy without the two canary settings.

## Phase E — LifeOS 1.0 release (each a separate gate)

Sources: the LifeOS release documents, and [ACCESS.md](ACCESS.md) for the Store side.

33. **Hands (Mac).** Set up the notarization credential, following LifeOS's procedure.
34. **Approval + Hands.** Developer ID signing of the release build.
35. **Approval + Hands.** Apple notarization submission.
36. **Approval + Hands.** Private upload to HCG Store (Ship to Store, a private draft).
37. **Hands (browser).** Privacy & Compliance: review and approve the LifeOS declaration (draft
    `docs/privacy/drafts/hcg-lifeos-macos-1.0.0.json`). The privacy gate requires it before public approval.
38. **Approval.** Allow LifeOS publication (`HCG_STORE_PUBLICATION_PRODUCTS` includes `hcg-lifeos`), then approve and
    publish the release in the Control Center.

## Phase F — Commercial activation (not prepared here)

The following stay off. Each needs its own approval and its own production checks: [ACCESS.md](ACCESS.md),
`docs/handoffs/`, and the HCG Payments documents.
- the pre-order listing and its dates;
- live payments;
- licensed downloads;
- guest commerce and mail.
