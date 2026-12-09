# Privacy notices on HCG Store

HCG Store publishes its own privacy notice and one per product. The pages are public, need no sign-in, and work on
phones and desktops. The URLs are stable and do not change when HCG's main website moves:

| Notice | URL |
| --- | --- |
| HCG Store (the website, the Store server, sign-in, My Library, downloads, Control Center, the Sileo/Zebra service) | `https://store.hakmicapitalgroup.com/privacy` |
| Each product | `https://store.hakmicapitalgroup.com/privacy/<product slug>`, e.g. `/privacy/hcg-mail` (stable address; it redirects to the product's Privacy Centre page) |

Every product page links to its Privacy Centre page: in the header, in *Documentation and support*, in the launch
page's facts, and on product cards. The site footer links to the privacy policy, product privacy, cookies, privacy
rights and terms.

## Privacy Centre

Public pages, no sign-in, English and Norwegian (`?lang=nb`; nothing is stored on the visitor's device). The pages use
the HCG mark and the Store's visual identity.

| Page | Shows |
| --- | --- |
| `/privacy` | Overview and HCG Store's own notice (or its status) |
| `/privacy/products` | Every listed product: notice status and declaration status |
| `/privacy/products/<slug>` | The product's notice and its privacy declaration (`catalogue/privacy-declarations.json`) |
| `/privacy/cookies` | The one cookie and the browser-storage keys the Store uses (tested against the code that sets them) |
| `/privacy/rights` | The rights, the one-month deadline, and the request form once requests are switched on |
| `/privacy/changelog` | Published notice versions and approved declarations |
| `/terms` | The status of HCG Store's terms of use (not published yet) |

Rules the pages follow:
- Nothing is shown as approved unless a person approved it in HCG Store (founder or `store.privacy.review`).
- A production build shows approved declarations only. Development and preview builds also show prepared declarations
  under a "Prepared, not reviewed" banner so they can be reviewed.
- A missing or `unverified` answer is shown as such, never as "no".
- Notices and declarations are written in English; the Norwegian pages say so rather than machine-translating them.
- The slugs `products`, `cookies`, `rights` and `changelog` are reserved (`npm run validate:catalogue`).

Declarations, the review workflow, the release privacy gate and requests: `docs/privacy/CONTRACTS.md`. Audits:
`docs/privacy/HCG-MAIL-AUDIT.md`, `docs/privacy/STORE-AUDIT.md`. The founder's general policy draft:
`privacy-drafts/hcg-general-policy.md` (never published while it has open questions).

### Central permissions to register (proposal for the Owner)

| Permission on `hcg.store` | For | Store setting |
| --- | --- | --- |
| `store.privacy.review` | Approving product privacy declarations (personal grant) | `HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID` |
| `store.privacy.requests` | Handling privacy rights requests (personal grant) | `HCG_STORE_PRIVACY_REQUESTS_CENTRAL_ID` |

Until they exist, only HCG's confirmed founder policy can approve declarations, and requests stay off.

## Where the text lives

| File | Contents | Ships with the site? |
| --- | --- | --- |
| `catalogue/privacy.json` | Every notice's status, plus the full text of **published** notices only | Yes (public) |
| `privacy-drafts/<id>.json` | Evidence-based drafts. Unconfirmed facts are marked `⟦Qn⟧` | **No**: never imported by the site or server |
| `privacy-drafts/open-questions.json` | The facts the operator must confirm, with the evidence for each | No |
| `privacy-drafts/STATUS.md`, `privacy-drafts/review/*.md` | Generated review copies (`npm run privacy:drafts`) | No |

Several checks keep draft text off the site:
- `npm run validate:catalogue` refuses a published notice that has:
  - placeholder or `⟦Qn⟧` text;
  - a missing required section;
  - an incomplete operator record (trading name, legal name, organisation number, registered address, country, privacy contact e-mail);
  - an invalid effective date, last-updated date or version history.
- The bundle scan (`scripts/check-bundle-secrets.mjs`) fails the build if `⟦Qn⟧` appears in the built site.
- A test fails if any site or server code imports `privacy-drafts/`.

## Statuses

| Status | Page shows | Metadata `available` |
| --- | --- | --- |
| `published` | The full notice: version, effective date, last-updated date, sections, version history | `true` |
| `in-preparation` | Only a factual status line (`statusNote`), never draft text; `noindex` | `false` |
| `publisher-policy` | A third-party product: the publisher's name and a link to **its own** policy. HCG is not described as responsible for the publisher's processing | `true` (needs `policyUrl`) |

Required sections of an HCG notice, in order: scope, controller, processing (data, purposes, lawful bases), providers,
transfers, retention, rights, complaints, changes.

## Publishing a notice

1. Answer the open questions in `privacy-drafts/open-questions.json` that the draft refers to.
2. Edit the draft and replace every `⟦Qn⟧` with the confirmed fact. Set `effectiveDate`, `lastUpdated` and the
   version history.
3. Run `npm run privacy:drafts`. STATUS.md must list no blocking questions for that notice.
4. In `catalogue/privacy.json`:
   - copy the draft's `document` into the notice's entry;
   - set `"status": "published"`;
   - remove `statusNote`.
5. Run `npm run check`, then open a pull request. Deploy with the Fly workflow after review.
6. For later changes:
   - bump `version` and `lastUpdated`;
   - add a history entry describing the change;
   - keep the URL.

## Metadata for apps and distribution listings

- **All notices:** `GET /api/public/v1/privacy`. Public, CORS, no account data. Returns
  `{ format: "hcg.store.privacy/1", store, products: { <id>: metadata } }`.
- **One product:** `GET /api/public/v1/privacy/<product id or slug>`.
- **Release resolution:** `GET /api/public/v1/release-resolution/<product>` also returns `product.privacyPolicy`.

Each metadata entry has these fields:

| Field | Meaning |
| --- | --- |
| `url` | The stable HCG Store URL. It is always present, and the page states the notice's status |
| `status` | `published`, `in-preparation` or `publisher-policy` |
| `available` | `true` when the URL can be given to users or app stores as a finished policy |
| `publisherPolicyUrl` | For a third-party product: the publisher's own policy |
| `version`, `lastUpdated` | Of the published notice, otherwise `null` |

Apps and store listings may link to `url` now. Present it to users as the privacy policy only when `available` is
`true`.

## Third-party products

Give the product's entry `"publisher": { "kind": "third-party", "name": "<publisher>", "policyUrl": "https://…" }` and
`"status": "publisher-policy"`. HCG Store's own processing (browsing, sign-in, downloads) stays in HCG Store's notice;
the app's processing is the publisher's.
