# Founder decision register (HCG Store)

This register lists the founder decisions that govern the Store's commercial safeguards, with each decision's source and
what it does not authorise.

| Source | Meaning |
| --- | --- |
| **Direct** | Given by the founder in a Store session. Authoritative for the Store |
| **Relayed** | Relayed verbatim by another HCG session. Recorded, but not authoritative for the Store until confirmed directly |

A decision approves a policy or a design direction. Implementation, merge, deployment and production activation each
still need their own approval, unless the entry says otherwise.

## Decisions

| Id | Date | Decision | Source | Status | Recorded in |
| --- | --- | --- | --- | --- | --- |
| FD-RA-A | 20 Dec 2026 | **Option A.** All LifeOS purchase offers close during the production release-verification window, from before artefact publication until HCG Payments confirms authorised commercial release. A fail-closed safeguard is implemented and qualified, not only a checklist | Direct (directive "Commercial release authority" §1) | Approved. Implemented and qualified in the Store suite at `d243bb5`. Not activated | `docs/RELEASE-AUTHORITY.md` |
| FD-RA-2 | 20 Dec 2026 | **Commercial release authority.** HCG Payments is the authoritative source of commercial release status, subject to the protected release-authorisation contract with Legal Centre and ERP. Publishing an artefact never independently turns pre-orders into ordinary sales | Direct (§2) | Approved. Store side implemented at `d243bb5`. The contract (PR-1 to PR-5) is proposed | `docs/RELEASE-AUTHORITY.md` §5 |
| FD-RA-S1 | 20 Dec 2026 | **Verification identity.** Access comes through the existing central entitlement via HCG ERP. There is no Store-issued entitlement authority. Protected downloads are not enabled while unintended access remains possible | Direct (§3) | Approved. Verification licence implemented at `b184a1d`. The ERP grant and the access check are open | Handover Part 1 §3 |
| FD-RA-S3 | 20 Dec 2026 | **Download evidence.** Records are preserved. The six evidence stages are kept distinct. Integrity is described as it actually is | Direct (§4) | Approved. Stages 1 and 2 implemented at `16c7297` | Handover Part 1 §6 |
| FD-REV | 20 Dec 2026 | **Revocation infrastructure.** The production upgrade and the key ceremony are both prerequisites for the public key and revocation endpoints | Direct (§6) | Recorded. Both are unresolved and neither is authorised | `docs/REVOCATION-ENDPOINTS.md` |
| **FD-RF-S1** | Relayed 20 Dec 2026; **confirmed directly 21 Dec 2026** | **Refund notices** (see below) | **Direct** (founder confirmation, 21 Dec 2026), superseding the relayed record | **Approved policy.** RF-1 contract proposed. Not built, not activated | `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` |
| FD-CAMP-30 | 17 Dec 2026 | Rolling 30-day Founding campaign | Relayed by HCG Payments | Recorded as relayed; not yet confirmed in a Store session | `docs/FOUNDER-APPROVAL-CHECKLIST.md`, `docs/LIFEOS-FOUNDING-CAMPAIGN.md` |

### FD-RF-S1: refund notices (direct founder confirmation, 21 Dec 2026)

The founder confirmed in a Store session, on 21 Dec 2026, the RF-S1 policy that HCG LifeOS had relayed on 20 Dec 2026.
The confirmation includes the later correction that unknown categories are preserved. This confirmation is the
authoritative record. Approved principles:

1. HCG Store is a customer-facing entry point, but not the exclusive channel for exercising consumer rights.
2. HCG ERP handles alternative-channel intake, classification and escalation.
3. HCG Payments remains responsible for financial execution and reconciliation.
4. Original notices, receipt timestamps and relevant dispatch timestamps are preserved.
5. Duplicate notices must not reset deadlines or cause duplicate refunds.
6. Unknown categories are preserved as unclassified and escalated to ERP.
7. Legal Centre determines the applicable legal rules, deadlines and customer-facing wording.

The relayed wording of 20 Dec 2026 is kept in `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` §0 as history.

**What this decision does not authorise:**
- implementation of RF-1 in the Store;
- any change to the existing pre-order `/cancellation`;
- merge, deployment or production activation;
- customer-facing text.

Each needs separate approval. Customer-facing text needs Legal Centre's wording.

## Not authorised by any entry above

- production deployment or upgrade;
- the key ceremony;
- commercial release;
- paid pre-order activation;
- the Founding campaign;
- live payments;
- enabling protected downloads;
- merging any Store branch.
