# Privacy notice on the Store: privacy-only change

Status (17 Dec 2026): **prepared, not merged, not deployed.** No privacy notice is published by this change.

## Why this change exists

The Store already processes personal data when someone signs in with HCG Connect (session cookie, account
identifier, sign-in records). Production has no privacy page today: `/privacy` shows "Page not found" and the footer
has no privacy links. This branch adds the Privacy Centre and the footer links **without** any commercial change, so
it can ship on its own, before and independently of commercial opening.

## What this change does and does not do

| Does | Does not |
| --- | --- |
| Adds `/privacy`, `/privacy/products`, `/privacy/products/:slug`, `/privacy/cookies`, `/privacy/rights`, `/privacy/changelog` | Publish any notice text: all 19 notices in `catalogue/privacy.json` are `in-preparation` |
| Adds a footer "Privacy" navigation on every page: Privacy Policy, Product privacy, Cookies, Your privacy rights | Add `/terms`, Terms of Sale, checkout links or legal acceptance |
| Lists exactly the cookie and browser-storage keys this build's code sets (test-enforced) | Enable payments, change campaign status, open downloads or the online rights-request form |
| Requires a founder approval record bound to the exact text before any notice can be published | Ship any product privacy declaration: `catalogue/privacy-declarations.json` is empty on purpose |
| Keeps every unpublished privacy page `noindex` | Change server code, workflows or production settings |

## How an approved notice gets onto the Store

The ERP Legal Suite is the system of record. HCG Legal Centre drafts; the founder approves there.

1. Legal Centre exports the approved version from the ERP Legal Suite (version ID, approval date, the text as
   structured sections in English and, where approved, Norwegian).
2. A developer sets the notice in `catalogue/privacy.json` to `"status": "published"` with that text and adds:

   ```json
   "approval": {
     "source": "hcg-erp-legal-suite",
     "erpVersionId": "<the ERP version ID>",
     "approvedBy": "founder",
     "approvedAt": "<YYYY-MM-DD>",
     "sha256": "<hash of the notice text>"
   }
   ```

   The hash is SHA-256 of `noticeDigestInput(notice)` in `src/domain/privacy.ts` (canonical JSON, sorted keys,
   approval block excluded). Legal Centre should compute and record the same hash in the ERP so both sides can match it.
3. `npm run validate:catalogue` refuses the catalogue if a published notice has no approval, if the text differs from
   the approved hash, if a test-fixture approval appears in the real catalogue, or if an unpublished notice carries an
   approval.
4. A reviewed commit, `npm run check`, the e2e suite, then the normal merge and deploy procedure with founder approval.
   Publishing a notice is a catalogue change; it never needs a code change.

## Interface text that still needs Legal Centre review before merge

These are not notices, but they make statements about privacy and must be checked:

- the short rights summaries on `/privacy/rights` (access, rectification, erasure, restriction, portability,
  objection, complaint to Datatilsynet);
- "HCG answers within one month…" (the response-deadline statement);
- the cookie page's claims that the Store uses no analytics, advertising or tracking, loads nothing from other companies
  (true of this build: the built page references no third-party host) and so needs no cookie banner;
- the legal-basis statement naming the GDPR and personopplysningsloven;
- the controller line (Hakmi Capital Group as controller).

If any of these changes, it is a text edit in `src/privacy/i18n.ts`; nothing else depends on the wording.

## Suggested sequence

1. Legal Centre reviews the interface text above (or supplies replacements).
2. Founder approves the push of `claude/store-privacy-notice`, then review and merge to `main` separately.
3. Deploy with the production checks in `docs/PRODUCTION-DEPLOY.md` (founder-approved). The site then shows the
   Privacy Centre with "Not published yet" on each notice; that is accurate and better than a 404.
4. When the ERP approves the General Privacy Policy and the Store Privacy Supplement, publish them as above.

## Verification on this branch

- `npm run check`: catalogue validation, typecheck, 461 unit tests in 50 files, build and secret scan pass.
- `e2e/privacy.spec.ts`: footer links at 1440×900 and 390×844 on `/`, `/apps`, `/apps/hcg-mail`, `/getting-started`
  (visible, inside the viewport, text contrast at least 4.5:1, target height at least 20px, no horizontal scroll),
  keyboard focus with a visible indicator and Enter navigation; every privacy page has an h1, no draft markers and
  `noindex`; the cookie list matches the code; the rights form stays closed; `/terms` is still not found; the footer
  still says payments are not open.
