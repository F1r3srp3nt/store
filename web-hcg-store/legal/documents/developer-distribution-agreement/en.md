---
id: developer-distribution-agreement
language: en
title: HCG Store Developer Distribution Agreement
version: 0.1.0
status: draft
phase: before-third-party
category: corporate-vendor
audience: developer
acceptance: clickwrap
products: [hcg.store]
jurisdictions: [NO, EEA]
summary: The agreement under which a third-party developer may distribute software to end users through HCG Store, once third-party distribution is enabled.
---

DRAFT — not in force. For review by the founder and qualified counsel.

## 1. Status and scope

1.1 Third-party commercial distribution on HCG Store is **disabled**. This agreement prepares it. It takes effect only after the founder approves it, the operational requirements it refers to are in place, and the founder enables third-party distribution. Until then, no developer can list, sell or be paid for software on HCG Store, whatever this text says.

1.2 This agreement governs how a developer ("you") makes software available to end users through HCG Store. These documents form part of it:
- the Developer Content and Security Guidelines (`developer-content-security-guidelines`);
- the Developer Privacy Declaration Requirements (`developer-privacy-declarations`);
- the Commission and Payout Terms (`commission-payout-terms`);
- the Reporting and Takedown Policy (`reporting-takedown-policy`), the IP Complaint Policy (`ip-complaint-policy`) and the Developer Suspension and Appeal Policy (`developer-suspension-appeal`).

1.3 You accept this agreement by clicking to accept it while signed in. The Store records the version and content hash you accepted and when. The approved text of each version is held in the HCG ERP Legal Suite. [[FOUNDER: confirm where developer acceptances are recorded, since the ERP acceptance table needs a user id]]

## 2. Who we are

HCG Store is operated by HAKMI CAPITAL GROUP, an enkeltpersonforetak (sole proprietorship) registered in Norway, organisation number 936 378 625, Jerpefaret 4B, 0788 Oslo, Norway ("HCG", "we"). An enkeltpersonforetak is not a separate legal person: its owner is personally liable for its obligations. [[FOUNDER: decide whether the owner's name appears in the operator block]] Developer contact: [[FOUNDER: developer contact channel]].

## 3. Definitions

- **Product**: software you make available through HCG Store, with its editions, listing and releases.
- **Listing**: the public product page and catalogue entry, including name, description, images, platforms, development status and privacy information.
- **Release**: a version and build of a product, with its files, as recorded in HCG Store's release records.
- **End user**: a person or organisation that obtains a licence to a product through HCG Store.
- **Ship to Store**: HCG Store's publishing workflow (upload, submit, approve, publish), used from the HCG Store website or an allow-listed HCG desktop client.

## 4. Roles

4.1 **HCG is the platform operator.** HCG runs HCG Store: the catalogue, product pages, release review, protected delivery, and the checkout that HCG Payments orchestrates. Stripe is the payment service provider. HCG Payments is an internal HCG service, not a separate legal entity or a payment service provider, and it holds no card data, funds or balances.

4.2 **You are the developer and licensor.** You own or control the rights in your product and grant end users the licence to use it.

4.3 **Contractual seller.** [[COUNSEL: agent vs. reseller]]. The two models under consideration are:
- **Agent model**: you sell the licence to the end user; HCG acts as your commercial agent and platform; you are the trader towards the end user for consumer-law purposes.
- **Reseller model**: HCG sells the licence to the end user in its own name under a licence from you; HCG is the trader towards the end user, and you support HCG's obligations back to back.

The model chosen decides who carries the consumer-law obligations in section 11, how the commission in the Commission and Payout Terms is characterised, and what the checkout shows as the seller. This section will be completed when the model is chosen.

4.4 **Data protection.** HCG is the controller for HCG Store, HCG Payments, sign-in, delivery and HCG's own support. You are a separate controller for the processing your product carries out. Neither party processes personal data on the other's behalf unless a separate written agreement says so.

## 5. Eligibility and onboarding

5.1 HCG keeps a developer record for you. Its status is `draft`, `active` or `suspended`. Only an `active` developer may have products listed. Onboarding tracks identity verification, tax details and the payout account separately; each must be complete before payouts could ever be made (see the Commission and Payout Terms).

5.2 Each person who uploads or submits releases for you needs their own HCG Connect account and HCG's personal publishing grant for your product. Grants are personal and checked on every action. They are never implied by owning a product, an organisation membership or a role. You are responsible for who you ask HCG to grant access to, and for asking HCG to revoke access when someone leaves.

## 6. Trader identification and traceability

6.1 Before your product is listed, you give HCG: your legal name; address; telephone number and electronic contact address; a copy of an identification document or equivalent evidence; the trade register you are entered in and your registration number, if any; payment account details (collected and verified by the payment service provider, not stored by HCG); and a self-certification that you offer only products that comply with applicable law.

6.2 HCG makes reasonable efforts to assess whether this information is reliable before listing, and may ask you to correct it. HCG shows the consumer-relevant parts (at least your name, address, contact details and registration number) on your listing.

6.3 You keep this information up to date. HCG may suspend a listing while information is missing or appears inaccurate, with a statement of reasons.

6.4 HCG keeps this information for the duration of the relationship and afterwards for [[COUNSEL: retention period; the DSA text uses six months after the relationship ends]], and then deletes it.

6.5 [[COUNSEL: whether the Digital Services Act (including Art. 30) applies in Norway and the EEA yet, how Norway implements it, and whether HCG as a micro enterprise is exempt; this section is written to that standard either way]]

## 7. Listings

7.1 Your listing must be accurate and kept current. In particular:
- never invent or buy ratings, reviews, download counts, awards, endorsements or user numbers. HCG Store does not show ratings or reviews today;
- screenshots and videos must show the actual product;
- the development status (for example announced, in development, released) and release availability are separate facts and must both be stated truthfully. A product is "released" only when a published release exists;
- prices, editions and what a purchase includes must match the offer HCG has recorded. [[FOUNDER: price-setting process for third-party offers; under the agent model the developer sets the price]]

7.2 The public catalogue never contains download links. Delivery happens only through HCG Store's protected delivery after its access checks.

7.3 HCG may edit the presentation of a listing (layout, length, translation, categories) without changing its meaning, and will not change factual claims without telling you.

## 8. Release review (Ship to Store)

8.1 Every release goes through Ship to Store. Uploading, submitting, approving and publishing are separate actions:
- you or your authorised people upload files and submit the release, with release notes and build provenance (source commit, build provider and toolchain) for each file. HCG never asks for access to your source repository;
- HCG Store re-hashes every file, checks its format and archive safety, and records any signing report you attach as reported evidence;
- **approval is a manual review by a person** holding HCG's approval permission, in a browser session. For public releases, the approver must be a different person from the creator and the submitter;
- publication is a further explicit step. Nothing is published automatically.

8.2 Approval is bound to the exact files reviewed. Changing a file returns the release to draft and requires a new review. Published releases are immutable; a fix is a new release.

8.3 Public approval is refused while a release does not meet the signing requirements in the Guidelines, or while it is not covered by an approved privacy declaration.

8.4 HCG decides whether to approve. Approval is not a certification that your product is secure, lawful or fit for purpose; you remain responsible for it.

## 9. Privacy declaration

You must keep an approved privacy declaration for each product, as set out in the Developer Privacy Declaration Requirements, and a privacy policy of your own for the processing your product carries out.

## 10. Security

You must follow the Guidelines, keep your signing keys and accounts secure, fix vulnerabilities in your product within [[FOUNDER: developer remediation timelines by severity]], and tell HCG without undue delay of any vulnerability, compromise or incident that affects end users of your product or HCG Store.

## 11. Support, consumer law and updates

11.1 You provide support for your product to end users through the support channel shown on your listing, and respond within [[FOUNDER: minimum developer support response time]].

11.2 You comply with consumer law that applies to your product and to the sale, including pre-contract information, the right of withdrawal and its exceptions, and the rules on conformity of digital content and services in the Norwegian Digital Services Act (digitalytelsesloven) and equivalent EEA laws. Which of these obligations are yours directly or are owed through HCG depends on section 4.3.

11.3 You supply the updates, including security updates, that end users need to keep the product in conformity for the period the law requires and the listing promises. You describe on the listing which updates a licence includes (for example all updates, or updates within the same major version).

11.4 You handle refund and conformity claims as the Commission and Payout Terms and the chosen seller model require. Refunds are executed only through HCG Payments.

## 12. End-user licence

You license your product to end users under licence terms that you provide and HCG has accepted for the listing, or under a version of HCG's Standard End User License Agreement (`standard-eula`) adapted for third-party products, if you choose it. [[FOUNDER: whether HCG offers standard end-user terms for third-party products]] Your terms must not conflict with mandatory consumer law, this agreement, or the HCG Store Terms of Service (`store-terms`). An end user receives a licence, not ownership of the software.

## 13. Licence to HCG

13.1 You grant HCG a non-exclusive, royalty-free licence, for the term of this agreement and the period in section 19, to: store, copy, hash, inspect and verify your files; deliver them to entitled end users; display your listing content, names, logos and screenshots on HCG Store and in HCG's channels that promote listings; and translate and reformat listing text.

13.2 Territory: [[COUNSEL: territory of the licence and of distribution]].

13.3 HCG does not acquire ownership of your product or your trademarks.

## 14. Your warranties

You warrant that you have the rights to grant the licences in this agreement; that your product and listing do not infringe anyone's rights or break the law; that the information you give HCG is accurate; and that your product does what its listing and privacy declaration say.

## 15. Fees and payouts

Commission and payouts are governed by the Commission and Payout Terms. **Payouts are not available** until a payout model using a payment service provider's marketplace product, with seller verification, has been approved by counsel and the founder. HCG holds no balances for developers.

## 16. Transparency: ranking, data and differentiated treatment

16.1 **Ranking today.** Search results are ordered by how many search terms match the product name, then released products before unreleased ones, then alphabetically. Homepage collections and spotlights are curated by HCG. Paid or partner placements are always labelled "Sponsored". No payment influences search order. HCG will update this section before any change. [[FOUNDER: confirm these ranking parameters and whether any paid ranking will be offered]]

16.2 **HCG's own products.** HCG's first-party products are listed as such. [[FOUNDER: describe any differentiated treatment of first-party products, for example in curation]]

16.3 **Data you get.** You get the sales report for your products (purchases, refunds, disputes and commission, computed from HCG Store's purchase records). You do not get end users' personal data by default. [[COUNSEL: whether and on what basis buyer data is shared with developers under the chosen seller model]]

16.4 [[COUNSEL: P2B Regulation status in Norway]]

## 17. Restriction, suspension and termination

17.1 HCG may restrict, suspend or end the listing of a product, a release or your developer account under the Developer Suspension and Appeal Policy. HCG gives you a statement of reasons and access to an internal appeal.

17.2 You may end this agreement on [[FOUNDER: developer notice period]] notice. HCG may end it on [[COUNSEL: notice period for termination of all services; the P2B text requires 30 days with exceptions]] notice, or immediately for the reasons the Suspension Policy lists as immediate.

## 18. Complaints

You can complain about HCG's handling of any matter under this agreement through [[FOUNDER: developer complaint channel]]. HCG acknowledges complaints, considers them, and answers in writing within [[FOUNDER: complaint response time]]. [[COUNSEL: mediators to name, if required]]

## 19. Effect on end users

When a product is delisted or this agreement ends, end users keep the licences they already obtained [[COUNSEL: confirm, including for the agent and reseller models]]. HCG may continue to deliver already published releases to existing licensees for [[FOUNDER: re-download period after delisting]], unless the release is withdrawn for a security or legal reason. Delisting never deletes, encrypts or locks data that end users created with your product, and you must not design your product to do so.

## 20. Liability

20.1 You are responsible for your product, your listing, your own processing of personal data and your obligations to end users. You indemnify HCG against third-party claims arising from your breach of this agreement or from your product infringing third-party rights. [[COUNSEL: scope of indemnity]]

20.2 HCG's total liability under this agreement is limited to [[FOUNDER: liability cap]], and HCG is not liable for indirect loss, including lost profit. [[COUNSEL: enforceability under Norwegian law]]

20.3 Nothing limits liability that cannot be limited by law, including for intent or gross negligence.

## 21. Confidentiality

Each party keeps confidential the non-public information it receives from the other under this agreement and uses it only for this agreement.

## 22. Changes

HCG gives you at least [[COUNSEL: minimum notice of changes; the P2B text requires at least 15 days]] notice of changes on a durable medium, and you may end the agreement before they take effect. Changes required by law may take effect sooner.

## 23. Law and disputes

This agreement is governed by Norwegian law. [[COUNSEL: governing law and venue]]
