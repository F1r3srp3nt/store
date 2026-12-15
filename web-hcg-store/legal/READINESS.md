# STORE-LEGAL-001 — commercial marketplace legal readiness (report)

Date: 2026-12-13. Branch `claude/store-legal-readiness`, based on the commercial checkpoint `claude/store-guest-commerce`
@ `f35cc58` (contract `hcg.store-payments/1`).

**Bottom line.** Nothing is published, approved, live or merged. HCG Store is **not ready for a first paid sale**.
- The checkout mechanics a first sale needs are built and qualified in test mode on simulated payments: disclosures,
  separate consents, the no-consent alternative, per-order evidence, durable confirmation, withdrawal, notices, and a
  versioned document registry.
- The documents exist as drafts in English and Norwegian.
- Still open: founder decisions, counsel review, an email service, the VAT/EU sales strategy, LifeOS evidence and the
  HCG Payments work (§7, §8).
- Generating these documents does not make HCG Store compliant.

Implementation evidence (§6) and unresolved legal questions (§8) are kept separate on purpose.

---

## 1. Existing legal infrastructure inventory (reused, not replaced)

| Asset | Where | What it is | How STORE-LEGAL-001 uses it |
| --- | --- | --- | --- |
| **HCG ERP Legal Suite** | main site, migrations `0056`–`0059` (`leg_document_families`, `leg_documents`, `leg_document_versions`, `leg_acceptances`, `leg_entities`, `leg_jurisdictions`, `leg_audit`); `src/components/erp/LegalSuite.tsx` | System of record for legal texts. Handles families and languages, versions with draft → in_review → approved/scheduled → published → superseded, approver and `approved_at`, public index and acceptances. Published and superseded versions are immutable. | **Stays the authority.** The Store only pins approved ERP versions by hash. `legal/approvals.json` mirrors ERP approval records (`erpVersionId`, approver, date); nothing is approved in the Store. Document IDs and ERP categories line up (`category` keys = `leg_categories.key`). |
| ERP entity record | `leg_entities` seed | "Hakmi Capital Group", **"Registered details incomplete"** | `legal/seller.json` holds the verified register data the founder can enter there (§5 below). |
| ERP jurisdictions | `leg_jurisdictions` seed: norway, eu-eea, UK, US, other | All marked `unreviewed`. The EU/EEA entry already warns against assuming EU law applies in Norway. | Register §1 supplies the content for the norway and eu-eea profiles. |
| ERP acceptances | `leg_acceptances.user_id NOT NULL` | Acceptance by signed-in users only. | **Gap:** guests have no user id, so per-order evidence is kept in the Store (`order_agreements`, `order_consents`). Proposed: the ERP accepts a Store evidence reference, or the Store exports evidence. |
| Main-site General Terms v2.0 (9 Oct 2026) | `src/content/terms-en.md`, `terms-no.md` | Consulting/HCG services. The NO text still reads "[Fyll inn organisasjonsnummer]". The EN text publishes a personal email and phone number. Per the drafting review, it names Forbrukertilsynet where mediation is Forbrukerrådet's. | Not copied. The Store terms are specific terms that apply alongside it. Its issues are listed for the founder (§8, F-14). |
| Store `/terms` page | `src/pages/PrivacyPage.tsx` `TermsPage` | "Not published" placeholder | Unchanged until the founder approves texts. Drafts are readable only through the test server at `/legal/<id>/<lang>/<version>`. |
| Privacy Centre | `catalogue/privacy.json`, `privacy-drafts/` (Q1–Q17), `docs/PRIVACY.md`, `docs/privacy/STORE-AUDIT.md`, `server/src/privacy-governance.ts`, `src/privacy/*` | Notices "in preparation", product declarations with human review, a release privacy gate, rights requests | Reused. The new inventory (§5) extends STORE-AUDIT. The cookie list now includes the two guest-purchase cookies (marked "not available yet"). |
| Product privacy declarations | `hcg.privacy-declaration` v1, `hcg.privacy-manifest` v1, release privacy gate | Per-release declarations | The developer privacy requirements build on them. The LifeOS draft declaration is in `privacy/LIFEOS-DATA-FLOWS.md` §7. |
| HCG Connect | `hcg--connect`, main site | Optional identity | Optional for every consumer document; guests are never given accounts. |
| Central licensing | `CentralGrantOutbox`, ERP entitlements | Authoritative after a claim | Described as such in every document (FACTS §3). |
| HCG Payments | `hcg-payments` (`docs/COMPLIANCE.md` decisions D-PRV-1, D-TAX-1, D-CON-1, D-RET-1…) | Orchestrates Stripe; no funds held | Its D-CON-1 (consent capture) is now built on the Store side. Its D-TAX-1 is answered by the facts: not VAT-registered, so 0 %. |
| `hcg.store-payments/1` | `docs/contracts/hcg-store-payments-v1.md` | The agreed contract | Unchanged. Amendment **A1** (deferred delivery) is *proposed*, not agreed, and off toward HCG Payments. |
| `hcg.license/1` | `docs/contracts/hcg-license-v1.md` | Offline signed licence | The EULA describes it. Wording corrected: "no directly identifying data", not "no personal data". |
| HCG Executable Maker metadata | `hcg-executable-maker`; Ship to Store; Store signing verification | Signing, notarisation, hashes, provenance | The developer guidelines require them; no new mechanism. |
| "Regulatory intelligence" | `F1r3srp3nt/The-Legislator` | **Empty repository** (README: "Compliance is a neccessity.") | Nothing to reuse. The requirements register (`research/REQUIREMENTS-REGISTER.md`) is offered as its first content, for the founder to place there or in the ERP. |
| Brønnøysund | data.brreg.no | Seller identity | Verified on 2026-12-13 (`FACTS.md` §1). |

## 2. Legal gap analysis

Columns: what the requirement is (register IDs in `research/REQUIREMENTS-REGISTER.md`), what existed at `f35cc58`, what
exists now, and what remains. "Built" means implemented and tested in **test mode**, not approved for use.

| Area | At f35cc58 | Now | Remaining gap (owner) |
| --- | --- | --- | --- |
| Seller identification before purchase (ehandelsloven § 8, angrerettloven § 8) | none | Built: the verified seller block at checkout, on the order page and on the confirmation | Support contact, and whether the owner's name is shown (founder). Live checkout refuses to open while `supportContact` is null. |
| Product description, system requirements, compatibility | none | Built: offer `systemRequirements` and `compatibility`, required for a guest offer approved for sale | Real LifeOS macOS versions and limits (LifeOS evidence) |
| Total price incl. taxes; VAT | 25 % placeholder | Built: a seller outside the VAT register can sell only at 0 %, and the page says so | VAT/EU strategy (founder + accountant): the threshold is about 72 sales at 699; EU VAT is due from the first sale |
| Introductory price 699 / planned 999 | announced offers | Rules written (register §3(a)); no "before" price anywhere | Counsel to approve the "becomes 999" wording; marketing copy review |
| Licence type and duration | perpetual flag | Built: licence scope shown and confirmed | Founder: update scope, device limit, transfer, meaning of "lifetime" |
| Delivery timing | implicit | Built: immediate, or after the withdrawal period | — |
| Separate, unticked consent and acknowledgement | one combined, required box | Built: delivery choice with no default; two separate statements for immediate delivery; versioned texts with hashes stored per order | Counsel: exact Norwegian wording |
| Alternative without consent | **none (consent required)** | Built: deferred delivery the day after the 14-day period; a withdrawal holds it | HCG Payments must agree to A1 before it can be offered with real payments |
| Payment-obligation button | "Continue to payment" | Built: "Order with obligation to pay" / "Bestill med betalingsforpliktelse" | Counsel: contract formation happens on the Stripe page |
| Durable confirmation (angrerettloven § 14 and § 22 n) | `receipt` template unused | Built: an email in the buyer's language plus a .txt download, with seller, documents and hashes, consents and withdrawal info | **No real mail service: launch blocker** (founder) |
| Document versions per transaction | a single string | Built: `order_agreements` and `order_consents`, append-only | — |
| Online withdrawal function (EU Art. 11a; Norwegian status unknown) | none | Built: order-page notice with an emailed acknowledgement; guests reach it through purchase recovery | Counsel: in-force date in Norway; ERP refund workflow |
| Refund/dispute consistency across Store, Payments, central | built at f35cc58 | Plus customer notices (revoked, refund confirmed) with data-preservation and correction wording | Correction channel: support contact (founder) |
| Customer data never deleted on revocation | contract rule | In EULA, terms and notices | LifeOS must implement this (handoff) |
| Versioned legal registry | none | Built: `legal/` workspace, `npm run legal:registry` / `legal:check`, approvals mirror, archive and hash verification, server pinning, public retrieval by version, a draft banner | Founder approves in the ERP; notifying customers of material changes (§4.9) |
| Privacy: notices, Art. 30, DPAs, retention | in preparation | Inventory written; privacy and cookie policy drafts | 20 gaps in `privacy/PROCESSING-INVENTORY.md` §8 |
| Complaints and disputes info | none | Draft (Forbrukerrådet, Forbrukerklageutvalget, courts; the ODR link duty is gone) | Response times, contact |
| Third-party marketplace (DSA/P2B-style, payouts) | none | Drafts plus a prerequisites checklist (§7.2) | Stays **disabled** |
| Bookkeeping sales document | none | Confirmation includes seller, date, description, amount and the VAT statement | Counsel: buyer name on online-sale receipts; whether HCG Payments or the ERP issues the sales document |

## 3. Draft document suite

All texts are in `legal/documents/<id>/<lang>.md`. All have status `draft` and open with a visible draft notice. The
registry and its hashes are in `legal/REGISTRY.md` (generated). Placeholders total 349: `[[FOUNDER: …]]` for
decisions, `[[COUNSEL: …]]` for law. A text can leave draft only when it has none.

**A. Needed for the first-party LifeOS launch** (English and Norwegian, complete drafts):

| ID | Document | Accepted at checkout? |
| --- | --- | --- |
| `store-terms` | HCG Store Terms of Service | yes |
| `digital-purchase-terms` | Digital Content Purchase Terms | yes |
| `standard-eula` | Standard EULA + Part B: LifeOS product schedule | yes |
| `refund-withdrawal-policy` | Refund, Withdrawal and Cancellation Policy | yes |
| `withdrawal-form` | Statutory withdrawal form (angreskjema) | information |
| `complaints-disputes` | Complaint and dispute resolution information | information |
| `privacy-policy` | Privacy Policy (from the verified processing inventory) | information (never consent) |
| `cookie-policy` | Cookie Policy | information |
| `vulnerability-disclosure` | Vulnerability Disclosure Policy | public |

**B. Conditional** (needed only if the founder chooses the model): `early-access-terms` (Founding Player sold before
general release; this also needs an architecture change, because offers today require an approved release, so no pre-orders) and
`subscription-terms` (no subscriptions are sold). Each has an English draft. `early-access-terms` also has Norwegian;
the Norwegian `subscription-terms` is still to be written.

**C. Before enabling third-party commercial distribution** (English drafts; Norwegian still to be written):
`developer-distribution-agreement`, `developer-content-security-guidelines`, `commission-payout-terms`,
`developer-privacy-declarations`, `ip-complaint-policy`, `reporting-takedown-policy`, `developer-suspension-appeal`.

**D. Organisational** (on request; English drafts): `organisational-licensing-terms`, `dpa-template` (only once HCG
processes data on an organisation's behalf; LifeOS licensing does not), `enterprise-support-terms`.

## 4. Checkout implementation requirements (status)

| # | Requirement | Status |
| --- | --- | --- |
| 4.1 | Seller block: name, legal form, org. no., address, VAT status, support contact | Built; the support contact is a placeholder |
| 4.2 | Product summary, system requirements, compatibility limits before payment | Built; LifeOS values pending |
| 4.3 | Total price; a VAT line consistent with the seller's VAT status | Built |
| 4.4 | Licence type, scope and duration; "no cloud services or other products"; FR33D0M never mentioned as included | Built (scope text pending founder decisions) |
| 4.5 | Delivery timing for each choice; offer end in Oslo time | Built |
| 4.6 | Links to the exact document versions; drafts labelled; privacy policy shown as information, not consent | Built |
| 4.7 | Terms acceptance, unticked | Built |
| 4.8 | Delivery choice with no default; immediate = express request + acknowledgement (two boxes); deferred = keep the right | Built |
| 4.9 | Material-change notification | Registry carries `materialChange` and `changeSummary`. Per-order evidence identifies who agreed to what. One-time purchases keep their agreed version, and the next purchase shows the new text (`409 terms_changed`). **Not built:** a notice to account holders about changed account terms (needs ERP acceptances and the mail service). |
| 4.10 | Button states the obligation to pay | Built |
| 4.11 | Durable confirmation with document versions, hashes and consents | Built (email + download); **email delivery blocked** |
| 4.12 | Online withdrawal notice with acknowledgement | Built |
| 4.13 | Revocation, refund and delivery notices with a correction route | Built (support contact pending) |
| 4.14 | Country of sale: Norway-only gate or EU VAT handling | **Not built: founder decision** (register §3(b)) |
| 4.15 | Buyer name on the sales document | **Not built: counsel decision** |
| 4.16 | Live mode refuses drafts, placeholders, unapproved texts, tampered texts and a missing support contact | Built (library + readiness flag) |

## 5. Privacy processing inventory

Full inventory: `legal/privacy/PROCESSING-INVENTORY.md`. LifeOS evidence: `legal/privacy/LIFEOS-DATA-FLOWS.md`. Policies:
`documents/privacy-policy`, `documents/cookie-policy`. Key findings:

- **LifeOS:** the default public release build at `3ea9df7` sends no personal data off the Mac (high confidence for
  the source, medium for a shipped binary; not built or traffic-captured). But **"all data stays local" is not
  unconditionally true.** The release app contains working HCG Connect sign-in and workspace sync, and holds the
  network-client entitlement. Quests can contain health data (Art. 9), and the sync payload includes the Mac's computer
  name. The in-app About text ("No accounts, no cloud…") becomes untrue once sign-in or sync is used. Accurate wording:
  *works fully offline and sends nothing unless you choose to sign in with HCG Connect and sync.*
- **Store guest commerce** processes an email address (sealed, keyed hash), orders, consent evidence, licences
  (pseudonymous), recovery codes, two strictly necessary cookies, and IP addresses briefly for rate limiting.
  **No analytics or third-party scripts.**
- **Gaps:**
  - no Art. 30 record;
  - no verified DPAs (Fly.io, Supabase, Stripe, a future mail provider);
  - **no retention jobs**;
  - no real mail provider;
  - no privacy contact;
  - guests cannot use the online rights-request form (it needs HCG Connect; proposal: verify with the recovery code);
  - erasure design versus bookkeeping retention;
  - recovery stores a keyed hash of every address entered, even with no purchase (keeps answers identical; needs a retention period);
  - minimum age.
- **Contradictions found and fixed here:**
  - The Privacy Centre's "one cookie" claim: the guest cookies are now listed.
  - FACTS hosting line: Fly.io serves the site.
  - "Licence contains no personal data" is now "no directly identifying data".
- **Contradictions for others:**
  - `privacy-drafts/store.json` ("takes no payments"; IP retention wording);
  - HCG Payments' "no email to Stripe" claim versus the contract's `customer_email`;
  - the LifeOS About screen.

## 6. Legal qualification evidence (implementation; simulated payments only)

| Check | Result |
| --- | --- |
| `server/test/legal-commerce.test.ts`: registry rules; historical retrieval and live-mode refusal; seller/VAT/documents/consents disclosure (en and nb); delivery choice validation; immediate delivery with evidence, confirmation and lapsed withdrawal; deferred delivery and release after the period; withdrawal within the period then refund (nothing delivered); HCG Payments not agreed → deferred refused; revocation notices on refund and lost dispute; document version change (new set, old order keeps its version, old text retrievable by hash) | **10/10 passed** |
| `server/test/guest-commerce.test.ts` (27 tests from the f35cc58 checkpoint: purchase, claim, recovery, refunds, disputes, central revocation, licence security) | **27/27 passed** (two assertions adjusted for the new receipt and notice records) |
| Full unit suite (`npx vitest run`) | **514 passed, 2 skipped** |
| `e2e/guest-purchase.spec.ts` (Chromium): EN immediate path at 390 px (seller, VAT line, system requirements, draft labels, nothing preselected, button disabled until both statements, licence, confirmation link, copied link opens nothing elsewhere); NB deferred path (no licence, deferred notice, online withdrawal acknowledged, document page with draft banner and SHA-256) | **2/2 passed** |
| `npm run legal:check` | passes (drafts only) |
| Claim → central licensing → refund/dispute revocation | covered by the guest suite at f35cc58 plus the notice assertions above |
| Privacy controls | privacy policy is "informed" and never a consent statement (test); cookie list matches the code (test) |
| **Store ⇄ HCG Payments across real processes** (HCG Payments `test/store-orders-e2e.test.ts` at a149de7; real Store server, real HCG Payments, simulated Stripe, signed webhooks and signed events; local test licensing) | Commerce branch e800e3b: **7/7 passed**. Legal branch b8cbb04: **7/7 passed** after adding `systemRequirements` to the Payments test offers (the Store now refuses a guest offer approved for sale without them). With `HCG_STORE_LEGAL_DIR` set, 0 % tax on the test offers, and orders sent with the legal set and an explicit immediate-delivery choice: **8/8 passed**. The Store disclosed the nb legal set `legalset-2022bcce53653507aa7e08ac` (4 accepted and 5 informed documents, all drafts, none missing), the seller lines and the "no MVA" line. It did not offer deferred delivery, because amendment A1 has not been agreed. |

**Not qualified:**
- HCG Payments with genuine Stripe test mode (its configured Stripe key is live, so only simulated Stripe runs are possible);
- deferred delivery through HCG Payments (amendment A1 is not agreed);
- connected (HCG Connect) purchases through HCG Payments with central licensing (`hcg.lifeos` is not registered centrally);
- real email delivery;
- live mode end to end (guest commerce is test-only by configuration);
- LifeOS licence verification;
- any approved document.

## 7. First-sale readiness checklist (HCG-developed LifeOS licences)

### 7.1 First-party launch
- [ ] Founder decisions F-1 … F-19 (§8).
- [ ] Counsel review of the documents in §3A, with every placeholder resolved.
- [ ] Texts entered and approved in the HCG ERP Legal Suite; `approvals.json` updated; `legal:check` passes with `active` texts.
- [ ] VAT and EU strategy decided. Either a Norway-only gate is built, or EU OSS registration is done. MVA threshold monitoring is set up.
- [ ] An approved transactional mail service with a DPA, plugged into `mailer.ts`. This is required for the durable confirmation, recovery and notices.
- [ ] Support, privacy and security contacts published (not personal addresses in public files).
- [ ] The LifeOS evidence package (§14 of the earlier handoff) is delivered: supported macOS versions, a qualified feature inventory, a signed and notarised Release build, and licence verification implemented and tested in the app. The handoff `docs/handoffs/LIFEOS-LICENCE-AND-EVIDENCE-REQUEST.md` must first reach the LifeOS session.
- [ ] LifeOS About text corrected, and the product privacy declaration reviewed and approved in the Privacy Centre.
- [ ] HCG Payments: direct founder authorisation in its own session; implementation against simulated Stripe; amendment A1 agreed or declined.
- [x] Store ⇄ Payments end-to-end qualification against simulated Stripe (§6).
- [ ] Store ⇄ Payments end-to-end qualification on genuine Stripe test mode (blocked: the configured Stripe key is live).
- [ ] Offer data for LifeOS: tax block (0 % while not registered), licence scope, system requirements, compatibility. Status moves to approved-for-sale only after a release is approved.
- [ ] Retention jobs and an Art. 30 record; the privacy notices published through the Privacy Centre process.
- [ ] Production payment and payout readiness (HCG Payments `PRODUCTION-READINESS.md`), and the launch conditions in `docs/ACCESS.md`.
- [ ] Founder's explicit approval to activate live payments, publish the documents and merge.

### 7.2 Before third-party commercial distribution (stays disabled)
- [ ] Counsel: agent or reseller model; DSA and P2B applicability in Norway/EEA; payment-institution questions for payouts.
- [ ] A PSP marketplace product with seller KYC (no custodial balances); payouts built in HCG Payments.
- [ ] Trader identity and traceability shown on listings; notice-and-action intake, statements of reasons and appeals log.
- [ ] Developer clickwrap acceptance recorded with version and hash (needs an ERP acceptance path without `user_id`, or a Store table).
- [ ] Separation of duties for publish/approve; the privacy gate enforced; signing rules for Windows and Linux.
- [ ] Norwegian translations; approval in the ERP.

## 8. Questions for the founder or qualified counsel

**Founder (business decisions):**
- **F-1** Support, privacy and security contact addresses for publication. The register's addresses must not be copied; these should be role addresses.
- **F-2** Whether the owner's name appears in the seller block (it is public in Enhetsregisteret).
- **F-3** VAT and market: Norway-only at launch (checkout gate), or EU OSS registration before EU sales? Also MVA registration timing given the NOK 50,000 threshold (about 72 sales at 699), and consulting turnover counts towards it.
- **F-4** LifeOS licence scope:
  - updates: all, or same major version;
  - future major versions;
  - device limit and moving to a new Mac;
  - transfer;
  - end-of-life notice;
  - what "lifetime" means.
- **F-5** Is the Founding Player sold before general release? If so, a pre-order design and the `early-access-terms` are needed, plus the delivery date and long-stop date.
- **F-6** The no-consent alternative: deferred delivery (built), delivery with the right kept, or both. Approve amendment A1 with HCG Payments.
- **F-7** Mail provider (EEA region, DPA).
- **F-8** Voluntary refund policy beyond the law; complaint response times; notice periods for changes and closure.
- **F-9** Minimum age for buying and for HCG Connect.
- **F-10** Retention periods per record type.
- **F-11** Whether the "becomes 999 kr after 31 December 2026" statement will be used. If it is, 999 must really be charged from 1 January 2027, the deadline must never be extended, and there must be no early discount on 999.
- **F-12** Registered activity in Enhetsregisteret: software sales are not described (code "Uoppgitt").
- **F-13** Where the requirements register lives long-term: The-Legislator repository or the ERP.
- **F-14** Main-site General Terms: replace the personal contact details, fill the Norwegian org. no. placeholder, and correct the mediation body.
- **F-15** Founding Player boundary: an order created under the founding offer before midnight and paid after it. **Decision B6, as relayed by LifeOS on 14 Dec 2026 (please confirm):** founding if HCG Payments confirmed the money (`succeeded_at`) within the order's 30-minute reservation; a payment confirmed after it gets **no licence of any kind**, is never fulfilled, and is refunded in full automatically, and the customer is told (`foundingLate()`). Implemented in test mode: the Store marks such orders for HCG Payments (`late_payment_policy: "refund"`), holds them, and tracks the refund (requested → completed | failed). A failed refund stays listed for staff (`server-dist/founding-late-refunds.mjs`) until HCG Payments reports a refund; it is never asked for twice. Standard offers are unchanged (a late payment is honoured and flagged). Needs HCG Payments' refund policy (off by default) before it works outside the simulator. Replaces the provisional rule (a late payment got the lifetime licence without the keys). A founding payment whose time cannot be established is held for reconciliation, never decided on the Store's receipt time (ruling relayed by HCG Payments). HCG Payments reports implementing and qualifying its side in test mode (caad91c) and that you confirmed the decisions in its session.
- **F-20** PIP scope (LifeOS LIFEOS-PIP-002). **Founder-directed (LIFEOS-PREORDER-001, 15 Dec 2026): Founding Player gets the catalogue-wide PIP cosmetic entitlement (current and future eligible skins in compatible HCG applications), derived from `pip.founding-player.2026`. Drafted as EULA B13.5 (en/nb); awaiting counsel review.** Original note: LifeOS proposes that a Founding Player gets **every current and future PIP skin**, derived from the founding licence. The draft EULA (B13.1) promises only "the PIP Founding Player cosmetic". If you want the wider promise, B13 must say so (it is a lasting commitment to all future skins, including ones that might otherwise be sold), and counsel should review it. Otherwise LifeOS should unlock only `pip.founding-player.2026` (and the free Basic skin, `pip.basic.2026`, reserved and never sold).
- **F-21** Founder Class authority (LifeOS LIFEOS-PIP-002): no signed source of a "Founder Class" grant exists. Decide whether one is wanted, who issues it (HCG Store in the licence `ent`, or central licensing in the account grant) and what it grants. Nothing is defined until you decide; until then it grants nothing.
- **F-22** HCG Impactor (relayed by LifeOS, 14 Dec 2026): a free, optional macOS installation utility shipped as its own product. Confirm the product so it can enter the catalogue. Approve a short terms schedule for it, and a privacy declaration if it handles an Apple ID, certificates or device identifiers. Counsel should check Apple's developer terms for Ad Hoc installation. Decide whether release manifests are signed (a dedicated key, separate from the licence key), and whether the Store publishes that key or only records manifests (docs/handoffs/LIFEOS-DISTRIBUTION-REPLY.md §5).
- **F-23** LifeOS Companion for iOS: App Store distribution (the Store's readiness text currently says HCG never submits to the App Store) and Apple's rules on honouring a licence bought on the Store. Also decide whether an Ad Hoc programme for registered devices is wanted; the Store has no gated delivery for one, and no public IPA download is offered.
- **F-24** Release manifests in HCG Store (`hcg.release-manifest/1`; ES256 relayed as approved for development and qualification): the go-ahead to add manifests to the publishing contract (attach, verify, gate approval, serve; docs/handoffs/HCG-RELEASE-MANIFEST-REPLY.md §6). Decide whether a manifest is required for approval or optional at first, and later who holds production release keys.
- **F-25** Continuity guarantees on product pages (HCG-CONTINUITY-001): whether the Store shows a release's declared guarantees (e.g. "Works without an account", "Backup and restore"), with fixed, approved wording per value, only for the approved current release. Stated features become part of what the customer buys, so counsel should review the wording.
- **F-16** Confirm the LifeOS licence terms reported by the LifeOS session (standard-eula 0.2.0 B4, B5, B13, B14): all updates including future major versions for both lifetime offers; what is not included; Founding Player recognition and PIP in other HCG apps; the 14-day trial. Then set `licence` (with the three Founding Player keys) on the Founding Player offer, together with its tax (F-3).
- **F-17** Production licence signing key: a dedicated Ed25519 key in protected signing infrastructure (never in the repository or a `VITE_` variable), its `kid` (proposal `hcg-store-lic-2027-1`), who holds it, and how its public JWK reaches LifeOS (docs/handoffs/LIFEOS-FOUNDING-ENTITLEMENTS-REPLY.md §4). Not created or activated.
- **F-18** Central recognition of the Founding Player keys (PIP in other HCG apps). The LifeOS session reports your ruling that PIP cosmetics are permanent HCG ecosystem entitlements. The Store now sends the licence's keys on the central grant (`entitlements`, an additive field in the proposed D5 contract, docs/MAIN-SITE-INTEGRATION.md). HCG's central licensing must still accept, store and expose them, and the outbox stays off until D5 is deployed.
- **F-19** Permanent purchase evidence: the Store now never deletes an order or its licence record and never rewrites the order's offer, reference or purchase time. The email address stays erasable. Confirm this against the retention periods (F-10) and with counsel: accounting law needs years, while permanence is a business choice for founding status. The evidence held permanently is pseudonymous, but it can be linked to a person while their email is kept.

**Counsel (law):**
- **C-1** Current Norwegian wording of angrerettloven § 22 n (as amended) and the exact consent and confirmation requirements. Is the Store's two-statement design sufficient?
- **C-2** Whether consent to immediate delivery may be a condition of purchase (CJEU C-234/25 reading).
- **C-3** In-force date in Norway of the online withdrawal function (EU Art. 11a, 2023/2673).
- **C-4** Contract formation moment (order on the Store, payment on Stripe) and the button wording.
- **C-5** Whether receipts for online sales to guests must name the buyer (bokføringsforskriften); which system issues the sales document; retention period.
- **C-6** Whether zero-rated foreign sales count toward the MVA threshold; EU OSS obligations; geo-blocking limits on a Norway-only checkout.
- **C-7** "Lifetime" licence wording under markedsføringsloven; the update duty under digitalytelsesloven for a lifetime licence.
- **C-8** Transfer restrictions on a perpetual downloaded licence after UsedSoft (exhaustion).
- **C-9** Revocation for material breach; the limits of liability clauses for consumers; choice of law and venue for EEA consumers.
- **C-10** Art. 9 safeguards for LifeOS sync of free-text and health-category quests (explicit consent before first upload?).
- **C-11** Stripe's role (independent controller or processor) and contracting entity; transfer mechanisms for US-based processors; whether a DPO is required.
- **C-12** Third-party model: agent vs. reseller; DSA/P2B status and timing in the EEA; payment-institution licensing for payouts; DAC7-type reporting.
- **C-13** Whether the ENK structure (unlimited personal liability) is suitable for a marketplace; registered activity.
- **C-14** Introductory price wording (register §3(a)) and countdown use.
- **C-15** The 20 further questions in `research/REQUIREMENTS-REGISTER.md` §5.
