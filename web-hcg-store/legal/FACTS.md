# HCG Store legal facts sheet (verified inputs for every draft)

Status: working document for founder and counsel review. Nothing here is published. Every legal document in
`legal/documents/` is a **draft** until the founder approves it in the HCG ERP Legal Suite.

Placeholders use the form `[[FOUNDER: …]]` or `[[COUNSEL: …]]`. Never replace a placeholder with a guess.

## 1. Seller identity — verified 2026-12-13 against Enhetsregisteret (data.brreg.no, org. no. 936378625)

| Field | Register value | Use in documents |
| --- | --- | --- |
| Registered name | HAKMI CAPITAL GROUP | Contractual seller and licensor for first-party products |
| Legal form | Enkeltpersonforetak (ENK, sole proprietorship) | State "enkeltpersonforetak / sole proprietorship". The owner is personally liable; an ENK is not a separate legal person. |
| Organisation number | 936 378 625 | Show before purchase, in terms and on receipts |
| Business address | Jerpefaret 4B, 0788 Oslo, Norway | Show before purchase, in terms and on receipts |
| Foretaksregisteret | Registered 2025-10-21 | — |
| Merverdiavgiftsregisteret (VAT) | **Not registered** (`registrertIMvaregisteret: false`) | Do **not** add, show or describe MVA/VAT. No "inkl. mva". Prices are final prices. Do not use the "MVA" suffix after the organisation number. |
| Industry code | "Uoppgitt" (not given) | Counsel/founder question: the registered activity describes trading, analysis and advisory, not software sales |
| Owner name | in the public register | Do not write it into repository files; `[[FOUNDER: decide whether the owner's name appears in the seller block]]` |
| Email / phone | in the public register | **Never** copy them into repository files. Support and privacy contacts are `[[FOUNDER: …]]` placeholders |

Unverified, so placeholders: customer-support email, privacy contact, security contact, postal address for
withdrawal notices (defaults to the business address only if the founder confirms it).

## 2. Roles (who is what)

| Role | Party today (first-party LifeOS sale) | Future third-party sale |
| --- | --- | --- |
| Platform operator (HCG Store) | HAKMI CAPITAL GROUP | HAKMI CAPITAL GROUP |
| Contractual seller | HAKMI CAPITAL GROUP | `[[COUNSEL: agent model (developer sells) or reseller model (HCG sells)]]` — third-party sales stay disabled |
| Developer and licensor | HAKMI CAPITAL GROUP (HCG builds LifeOS) | The third-party developer |
| Payment service provider | Stripe (via HCG Payments). Stripe contracting entity `[[COUNSEL: confirm]]` | Same, plus marketplace payout product `[[COUNSEL]]` |
| HCG Payments | An internal HCG service that orchestrates checkout. It holds no card data, funds or balances. It is **not** a separate legal entity or PSP | Same |
| Data controller | HAKMI CAPITAL GROUP for Store, Payments, guest licensing and support | The developer is a separate controller for its own app's processing |
| Processors | Fly.io (app `hcg-store`, region arn/Stockholm: serves the storefront and the Store server as of 2026-12-13, per `docs/privacy/STORE-AUDIT.md` and the privacy inventory), Supabase (HCG Connect, central licensing), GitHub (source, Pages build). See `legal/privacy/PROCESSING-INVENTORY.md` | + developer-specific |
| Stripe | An independent controller for payment and fraud processing under its own terms `[[COUNSEL: confirm role]]` | — |

## 3. Architecture the documents must describe (settled — do not change)

Baseline: contract `hcg.store-payments/1`, branch `claude/store-guest-commerce`, commit `f35cc58`.

- Buying without an account: a guest gives an email address only. HCG Connect is optional.
- Price authority: the Store's offer is the price. HCG Payments creates a Stripe Checkout session from it. Payment
  results come from HCG Payments as signed events, and only a verified `paid` event fulfils an order. Each order is reserved for 30 minutes (agreed with HCG Payments; HCG Payments actively expires the checkout at the end).
- Guest delivery: when payment is confirmed, the Store issues a signed licence (`hcg.license/1`). It is an
  Ed25519 `HCGL1.<payload>.<sig>`. It contains no directly identifying data (it carries a licence ID and the order reference, which
  HCG can link to the purchase email, so it is pseudonymous personal data for HCG), and the app verifies it offline. Access goes through an HttpOnly purchase cookie (14 days)
  in the buying browser. The completion page shows the licence. Downloads use short-lived grants (10 min, 8 uses).
- Recovery: a guest enters the purchase email. If a purchase exists, a one-time 8-digit code is emailed. The code lasts 15 minutes
  and allows 5 attempts, and the response is always the same, so the request does not reveal whether a purchase exists.
- Claim (optional): a signed-in HCG Connect user can claim a guest purchase. The claim is atomic and its consent is versioned.
  After the claim, **central licensing (HCG Connect/ERP entitlements) is the authoritative entitlement service**.
  Before the claim, the **HCG Store guest licensing service** is authoritative.
- Full refund or lost dispute → the Store revokes the guest licence (signed revocation list) **and** the central
  grant if the purchase was claimed. A partial refund keeps access. Refunds are initiated only in HCG ERP / HCG Payments, not in the Store.
- Revocation never deletes, encrypts or locks customer-created data (quests, progression, backups). The app may
  stop offering licensed features; the data stays readable and exportable.
- Technical entitlement ownership (which service answers "is this licence valid") is **not** legal ownership of
  the software: the customer receives a licence, not ownership. It is also not the GDPR controller role, which is
  always HAKMI CAPITAL GROUP for HCG services.

## 4. LifeOS offer (founder-stated intent; not yet published)

- "Founding Player" lifetime licence: **699 NOK**. The introductory offer ends **31 December 2026, 23:59 Europe/Oslo**.
- Planned regular lifetime licence: **999 NOK**. It has **never been charged**, so it must not appear as a previous price
  or a "before" price, and there must be no "save 300 NOK" claim. You may say "the planned price after the offer is 999 NOK"
  only if counsel confirms the wording; `[[COUNSEL]]`.
- Platform: macOS app. Supported macOS versions `[[FOUNDER/LifeOS evidence pending]]`.
- The lifetime licence covers the LifeOS standalone app for personal use. Update scope (`all` or `same-major`),
  device limit, transfer to a new Mac, and future major releases are `[[FOUNDER: decide]]`. It is offline-capable, with no
  mandatory connectivity and no hardware fingerprinting. It includes no cloud service, no HCG Connect features beyond
  optional sign-in, and no other or future products.
- FR33D0M is **not included**. It is a separate premium product and entitlement that needs its own authorisation. Do not advertise it.
- Release state: LifeOS is "announced". The offers are not purchasable. Whether the Founding Player is sold **before**
  general release (pre-order or early access) is `[[FOUNDER: decide]]`.

## 5. Existing authority — do not compete with it

- **HCG ERP Legal Suite** (main site, tables `leg_document_families`, `leg_documents`, `leg_document_versions`,
  `leg_acceptances`, `leg_entities`, `leg_jurisdictions`, `leg_audit`). It is the system of record for document families, versions,
  review, approval (approver, `approved_at`), publication, supersession and acceptance. Published and superseded
  versions are immutable. Its entity record says "Registered details incomplete".
- The main site's General Terms (v2.0, 9 October 2026) cover consulting and HCG services, not Store software sales.
- The Store's `legal/` directory holds **drafts for review** and a **manifest that pins ERP versions by content hash**.
  It is not a second approval system.
