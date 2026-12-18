# HCG App Marketplace: announcement and developer programme architecture

Status: **prepared 18 Dec 2026 on `claude/store-marketplace-announcement`, from production `main` a763e85. Not merged,
not deployed.** This branch only announces. It opens nothing:
- no applications;
- no form, and no developer data collected;
- no agreements;
- no third-party distribution;
- no payments, commission or settlement code.

It is independent of the SEO, commerce, privacy and security branches, and can be reviewed, merged and rolled back on
its own.

## 1. Names

| Name | Meaning |
| --- | --- |
| **HCG Store** | The official HCG software destination today: catalogue, product information, release updates, authorized distribution |
| **HCG App Marketplace** | The upcoming platform for applications from independent developers and software companies. Public descriptive name until any other name has cleared trademark review |
| **Collaborative Distribution Programme** | The developer programme of HCG App Marketplace |

Any other working name stays internal until Legal Centre clears it. It is not used anywhere in this repository.

## 2. What is public on this branch

Everything public is in one file, `src/domain/marketplace.ts`; the components and tests read it.

- **Homepage announcement:** `src/components/home/MarketplaceAnnouncement.tsx`, compact since STORE-UX-003
  (docs/UX-003.md).
  - The first approved paragraph word for word, then short statements of where things stand (`KEY_FACTS`): HCG Store
    remains the official destination; the Collaborative Distribution Programme is coming soon; developer applications
    are not open yet; the proposed distribution commission is 25%, subject to commercial and legal approval (with its
    caveat). The full approved text is on `/developers`.
  - Labelled "HCG App Marketplace · In development", with an "Applications coming soon" status and a link to
    `/developers`.
  - A homepage section like the others, placed after the LifeOS flagship and the released software by
    `catalogue/storefront.json` (`"marketplace"`). Remove it there to hide the announcement without a code change.
- **`/developers`:** `src/pages/DevelopersPage.tsx`. "Applications coming soon", stating that applications are not
  open and that the page collects nothing. It shows:
  - the announcement, and how HCG Store and HCG App Marketplace differ;
  - the intended workflow, marked as not open;
  - programme principles, as intentions;
  - platforms under investigation, with iOS/iPadOS explicitly not offered;
  - commercial terms: the proposed commission with its caveat.
- **Footer:** a "For developers" link.
- **Design:** new styles in `src/styles/marketplace.css`, built from existing tokens (glass panel, hairline gradient,
  gateway title, circuit texture, status dot). It works in every theme, at 320–1440 px, and with reduced motion and
  effects off. Nothing else on the site changes.

**Tests:**
- `src/pages/DevelopersPage.test.tsx` checks that:
  - the text is verbatim;
  - nothing is collected: no form, input or button;
  - links stay inside HCG Store;
  - the announcement states the five required points (in development, HCG Store official, programme coming soon,
    25% subject to commercial and legal approval, applications not open);
  - the proposed commission appears only with its caveat, and no comparison or internal name is published;
  - iOS is mentioned only as not offered.
- `e2e/store.spec.ts`: home → `/developers` at 1440 px and 320 px, no overflow, no form, no console errors.
- `build/hosting-plugin.test.ts`: `/developers` is in `sitemap.xml` (written only by builds that allow indexing).

## 3. The proposed commission, and what is deliberately not public

- **The proposed commission** is public at the founder's direction ("The proposed distribution commission is 25%,
  subject to commercial and legal approval"):
  - 25% distribution commission, 75% of the agreed commission base to the developer, on qualifying sales through
    HCG's distribution.
  - `SHOW_PROPOSED_COMMISSION = true`. It is always shown with the caveat: a proposal, not an offer, subject to
    commercial and legal approval, with the commission base (§5) published before applications open. Hiding it again
    is one line.
- **Any comparison with another platform's commission:**
  - Not in this repository, not even hidden, because the repository is public.
  - It may only be published after Legal Centre review (§7).
  - The draft wording and the facts it depends on went to the founder in a restricted review package, not committed.
- **Trademark analysis, competition-law strategy and the distribution-barrier reporting mechanism:** also in that
  restricted package.

## 4. Developer programme architecture (proposal)

**Governance:** each concern keeps its existing authority. The marketplace creates no competing identity, licensing,
payment or legal authority.

| Concern | Authority | Marketplace use |
| --- | --- | --- |
| Identity and permissions | HCG Connect | Developer accounts and publisher membership are HCG Connect identities with a developer role. The Store keeps no passwords |
| Governance and commercial approvals | HCG ERP | Publisher qualification, agreement status, commercial approval of each application, and terms versions; ERP is the source of truth |
| Transactions | HCG Payments | Checkout, merchant of record, refunds, commission calculation and settlement records |
| Catalogue and distribution | HCG Store | Product pages, release review (Ship to Store), protected delivery, entitlements |
| Legal | HCG Legal Centre | Agreements, privacy documentation, trademark, comparative advertising, competition law |
| Installation-provider research | HCG Impactor | Which installation routes are technically and legally possible per platform |

**Planned capabilities on `/developers`:**

| Capability | Built on | Prerequisite |
| --- | --- | --- |
| Programme introduction, eligibility, supported platforms, submission requirements | Static Store pages (like today) | Approved texts |
| Distribution terms | Versioned terms document from Legal Centre | §5 definitions; Legal Centre approval |
| Application and application status | HCG Connect sign-in; application record in ERP; Store shows status | Approved privacy documentation (what is collected, why, retention, rights); founder approval |
| Publisher profiles | Catalogue `publisher` per product (today every product is HCG's); profile approved in ERP | Same as above |
| Product submission and release management | The existing release pipeline: upload, verification, manual review in Ship to Store | Security qualification rules for third-party software; isolated storage per publisher |
| Security qualification | Store verification (checksums, signatures, malware scanning) plus manual review | Per-platform qualification rules |
| Commercial agreement management | ERP holds the agreement state; Legal Centre the documents | Binding agreements authorised by the founder |
| Sales and payout reporting | Read-only reports from HCG Payments settlement records | §5 definitions; settlements stay manual and approved until automated settlement is separately authorised |

**Phases.** Each phase needs its own approval.

| Phase | Content | Status |
| --- | --- | --- |
| 0 | Announcement and `/developers` coming soon | This branch |
| 1 | Programme terms, privacy documentation, eligibility and submission requirements published | Not started |
| 2 | Applications through HCG Connect; review in ERP | Not authorised |
| 3 | First qualified third-party product, distributed free or through approved commercial terms | Not authorised |
| 4 | Commission, settlements and reporting through HCG Payments | Not authorised |

**Developer independence (founder principles):**
- Developers keep their intellectual property and commercial independence.
- Agreements are non-exclusive by default.
- Developers stay free to distribute through other compatible channels.
- The Store must not require exclusivity or price parity.

## 5. Commercial definitions required before binding applications

To be defined with HCG Payments, ERP and Legal Centre. No automatic commission deduction or settlement is
implemented.

- **Commissionable sale** and the commission base: gross or net of VAT; whether processing fees are deducted before
  the split.
- **VAT and other taxes:** who collects and remits them, per territory. This follows from merchant-of-record status.
- **Payment-processing fees:** who bears them.
- **Refunds, chargebacks and disputes:** how commission is reversed.
- **Currency conversion:** settlement currency and rate source.
- **Settlements:** payout schedule and minimum payout; statements; holdbacks.
- **Territories** where sales are offered.
- **Merchant of record**, and the customer contract (HCG or the developer).
- **Licensing:** licence format (the existing HCG licence contract) versus developer licences.
- **Intellectual property:** ownership and the licence granted to HCG to distribute.
- **Security responsibilities**, vulnerability handling and takedown.
- **Termination and withdrawal:** delisting, and existing customers' access after termination.
- **Customer support:** who supports what.

## 6. Platform and territory compatibility matrix

The status of each platform is to be confirmed by Legal Centre and HCG Impactor before anything is offered.

| Platform | Status | Notes |
| --- | --- | --- |
| macOS | Under investigation | Signing and notarisation requirements for third-party software distributed by HCG |
| Windows | Under investigation | Code signing; installer formats the Store already verifies |
| Linux | Under investigation | Package formats and signing |
| Android | Under investigation | Sideloading and installer-permission requirements; developer verification rules |
| Web applications | Under investigation | Hosting, licensing and access model |
| iOS / iPadOS | **Not offered** | Separate technical qualification and regulatory authorisation; HCG App Marketplace is not an authorised alternative iOS marketplace |

| Territory | Status |
| --- | --- |
| Norway (HCG's home) | EEA. The EU Digital Markets Act is not yet part of the EEA Agreement; Norway's consultation on a Digital Markets Act was opened in October 2026 and is not in force. Legal Centre monitors it |
| EU | Platform rules under the Digital Markets Act apply; to be assessed per platform before any offer |
| Other territories | Not assessed |

## 7. Review requirements (Legal Centre, before any publication or activation)

1. **Trademark clearance** of any name other than "HCG App Marketplace", in Norway, the EU and the other markets
   intended.
2. **Programme terms:** the §5 definitions, and the developer agreement (non-exclusive, IP retained, termination,
   support).
3. **Privacy documentation** for developer applications, before any field is collected.
4. **Comparative advertising:** any comparison with another platform's commission must meet Directive 2006/114/EC
   Art. 4 and Norwegian marketing law. It needs to:
   - be dated and sourced;
   - acknowledge reduced and regional rates;
   - make no "universally cheaper" claim;
   - imply no affiliation.
5. **Competition law:** the voluntary distribution-barrier reporting mechanism needs competition-law counsel before
   it starts.
6. **Platform claims:** wording for each platform before it is offered.

## 8. Merging with the SEO branches

`claude/store-seo-001` and `claude/store-seo-002` list every public page for server-rendered heads, sitemaps and the
route-coverage test. When this branch and either of them both reach `main`:

- add `/developers` to `STOREFRONT_ROUTES` and `SITE_PAGES`, with its own title and description;
- add a snapshot for crawlers (SEO-002);
- add the homepage announcement to the home snapshot, with the same text;
- `SECTION_IDS` gains `marketplace`.

The route-coverage test points at anything missing.

## 9. Rollback

Each step can be rolled back independently:

- **Hide the announcement:** remove `"marketplace"` from `catalogue/storefront.json` `sections` and redeploy.
  `/developers` stays.
- **Remove everything:** revert this branch's commit and redeploy. The footer link, route and styles all go with it.
  No data, database or contract changes are involved.
