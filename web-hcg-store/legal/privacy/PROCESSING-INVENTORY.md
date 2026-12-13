# Personal-data processing inventory: HCG Store, HCG Payments, HCG Connect, licensing and LifeOS

Status: **working document for founder and counsel review.** It is not a published notice and it is not yet the
Art. 30 record of processing activities (see gap 1). Every legal basis below is **proposed**; choosing the basis is the
controller's decision. Placeholders use `[[FOUNDER: …]]` and `[[COUNSEL: …]]` (see `legal/README.md`).

It builds on the existing privacy work and does not replace it: `docs/PRIVACY.md` (Privacy Centre),
`docs/privacy/STORE-AUDIT.md` (infrastructure audit of 2026-12-09), `privacy-drafts/store.json` and
`privacy-drafts/open-questions.json` (open questions Q1–Q17 are referred to by their IDs). LifeOS evidence is in
`legal/privacy/LIFEOS-DATA-FLOWS.md`.

---

## 1. Method, date and limits

**Date:** 2026-12-13. **Prepared with AI assistance**; a person must check it before anything here is relied on.

**Method.** Static reading of source code and configuration, plus two anonymous reads of the live Store:

| System | What was read | Revision |
| --- | --- | --- |
| HCG Store (web + server) | `web-hcg-store/server/src/*` (all migrations in `db.ts`, `guest-commerce.ts`, `mailer.ts`, `payments-contract.ts`, `licensing.ts`, `sessions.ts`, `app.ts`, `grants.ts`, `entitlements.ts`, `privacy-governance.ts`, `config.ts`), `src/privacy/*`, `src/theme/theme.ts`, `src/admin/uploader.ts`, `public/theme-boot.js`, `index.html`, `build/hosting-plugin.ts`, `fly.toml`, `package.json` | branch `claude/store-legal-readiness`, commit `f35cc58`. **All Store line numbers refer to this commit.** The STORE-LEGAL-001 changes to `guest-commerce.ts`, `mailer.ts`, `payments-contract.ts`, `app.ts`, `config.ts` and `db.ts` (same branch, committed after this audit) are described separately (S21, gap 5) |
| Live Store | `GET /` response headers and `GET /api/v1/health` on 2026-12-13 | Production |
| HCG Payments | `src/*` (schema, Stripe adapter, logger, app), `docs/COMPLIANCE.md`, `docs/ARCHITECTURE.md`, `docs/STATUS.md`, `deploy/compose.yaml` | `main`, `85448c3` |
| Main HCG site (HCG Connect identity, ERP, central licensing) | `supabase/config.toml`, `supabase/migrations/*`, `drizzle/migrations/0011`, `0071`, `0081`, `src/routes/api/public/ecosystem/v1/*` | `main`, `a45f5e7` |
| HCG Connect repository | Contains only a README ("a basic messaging platform"); the HCG Connect identity service is the main site's Supabase project | `9d53906` |
| HCG LifeOS (macOS) | All Swift sources, entitlements, Xcode project | `main`, `3ea9df7` (details in `LIFEOS-DATA-FLOWS.md`) |
| HCG Executable Maker | `PrivacyManifest.cs`, `PrivacyDetection.cs` | `eb9a8a0` |

**Limits.**
- Nothing was executed except the two anonymous HTTP reads. LifeOS could not be built or run (no macOS here); its own
  status file says the macOS UI layer has never been compiled.
- No access to the Fly.io, Supabase, Stripe, GitHub or Lovable consoles, contracts or DPAs, to production databases or
  to production logs. Anything about vendors' own retention, regions or agreements is **unverified**.
- **Guest commerce is test-mode only.** The server refuses `HCG_STORE_GUEST_COMMERCE` values other than `disabled` or
  `test` (`server/src/config.ts:387-388`), and the live health answer on 2026-12-13 has no `guestCommerce` field, so the
  deployed server predates it. The guest rows below describe the processing **as built**, which will start only when
  purchases are activated.
- HCG Payments `main` does **not** implement the Store's `hcg.store-payments/1` guest API yet. What it will store and
  send to Stripe for guests is taken from the contract (`docs/contracts/hcg-store-payments-v1.md`), not from code.
- Other branches of these repositories were not audited, except a quick comparison of LifeOS branches.

---

## 2. Processing activities

Abbreviations: **Fly** = Fly.io, Inc. (Store machine and volume in region `arn`, Stockholm); **SQLite** = the Store
database on the Fly volume (`/data/hcg-store.sqlite`); **sealed** = AES-256-GCM with the Store secret key
(`server/src/crypto.ts:20-32`); **keyed hash** = SHA-256 over the value and the Store secret key. All Store file
references are under `web-hcg-store/`.

### 2.1 HCG Store: customers

| # | Activity | Data categories | Data subjects | Purpose | Legal basis (proposed) | Source (file:line) | Storage location and processor | Recipients | Retention: in code / proposed | Transfer and safeguard | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Visiting the website, free downloads without an account | IP address (`fly-client-ip`), user agent and request metadata | Visitors | Delivering the site; limiting anonymous downloads to 20 per minute per address | Art. 6(1)(f) | `server/src/app.ts:545-560` (rate limiter); request handling writes no access log (only `console.error` of error messages, `app.ts:1098`) | Fly edge and proxy; Store server memory | Fly | **In code:** IP kept as a key in an in-memory map; an entry is replaced after 1 minute by a new window, and stale entries are pruned only when the map exceeds 10,000 entries (`app.ts:555`), so an address can stay in memory until the process restarts. Fly's proxy and log retention: unverified (Q8). **Proposed:** prune on a timer; obtain Fly's log retention | Fly, Inc. is a US company; edge worldwide. Safeguard `[[COUNSEL: Fly DPA and transfer mechanism (EU SCCs / DPF)]]` | Corrects the draft claim "at most one minute" (see §9) |
| S2 | Theme and visual-effects choice | `hcg-store.theme`, `hcg-store.effects` (localStorage) | Visitors | Remember appearance | None needed for HCG (never sent); storage itself: strictly necessary / user-requested (ekomloven) | `src/theme/theme.ts:44-55`; `public/theme-boot.js` | Visitor's browser only | None | Until the visitor clears it | None | Not processed by HCG |
| S3 | Sign-in with HCG Connect and Store session | HCG account ID (`sub`), e-mail, name (HCG display name from `/me` when available); HCG access and refresh tokens; session cookie value (only its SHA-256 is stored); session times and end reason | Signed-in users | Keeping the person signed in; confirming the account with HCG | Art. 6(1)(b) | `server/src/sessions.ts:79` (insert), `:141` (end clears tokens); `server/src/hcg-connect.ts:155` (identity from ID token); `server/src/app.ts:199-207` (`/me` check and display name) | SQLite on Fly (tokens sealed) | HCG Connect (Supabase), HCG Ecosystem API on the main site | **In code:** cookie 30 days absolute / 7 days idle (`config.ts:606-607`); tokens deleted when the session ends; **the session row (sub, e-mail, name, times) is never deleted** (Q4). Unfinished sign-in attempts deleted after 10 minutes (`app.ts:95,151`). **Proposed:** delete ended session rows after `[[FOUNDER: e.g. 90 days]]` | Fly as above; Supabase `[[FOUNDER: Supabase project region]]` | |
| S4 | Sign-in security log | Time, event type, short session reference, `sub`, outcome detail | Signed-in users | Security, investigating sign-in problems | Art. 6(1)(f) | `server/src/db.ts:208-215` (table), `recordAuthEvent` `db.ts:786`; calls `app.ts:161-213` | SQLite on Fly | None | **In code:** never deleted (Q5). **Proposed:** `[[FOUNDER: e.g. 12 months]]` | Fly as above | Never holds a token (by design comment in `db.ts`) |
| S5 | My Library and access checks | `sub` and access token sent to HCG; answers (organisations, licences, permissions) | Signed-in users | Show what the person owns; decide access | Art. 6(1)(b) | `server/src/entitlements.ts:292` (`fetchMe`), `:325-340` (HTTP), `:382` (`/check` body: org, product, feature) | Not stored by the Store | HCG Ecosystem API (main site) | Request only | Main-site hosting unverified (Q9) | |
| S6 | Signed-in downloads | `sub`, file ID, expiry, sealed HCG access token | Signed-in users | Deliver a file only to someone entitled | Art. 6(1)(b) | `server/src/publishing.ts:2053` | SQLite on Fly | None | **In code:** never deleted; expired rows keep the sealed token (Q7). **Proposed:** delete 24 h after expiry | Fly as above | |
| S7 | Guest order (buying without an account) | E-mail address (sealed, plus keyed hash for lookup); guest ID; order: reference, offer, product, edition, amount, currency, tax fields, terms version, time of delivery consent, status history, payment request ID and mode, correlation ID, hash of the purchase-session token, timestamps. **No name, postal address, phone, country or IP is stored** | Guest buyers | Taking and fulfilling the order | Art. 6(1)(b); order records also Art. 6(1)(c) (bookkeeping) | `server/src/guest-commerce.ts:317-390` (`createOrder`), `:343` (e-mail sealed), `:357-363` (order and first event); tables `server/src/db.ts:633-688` | SQLite on Fly | HCG Payments (S8) | **In code:** nothing is ever deleted; `order_events` are append-only by trigger (`db.ts:685-688`). A `guest_customers` row is created **before** payment, so the e-mail of an abandoned or failed checkout is kept indefinitely. **Proposed:** paid orders per bookkeeping law `[[COUNSEL: period and which fields are primary documentation]]`; unpaid/expired orders and their e-mail deleted after `[[FOUNDER: e.g. 30 days]]` | Fly as above | Test mode only (§1). Order creation is rate-limited per IP in memory (`guest-commerce.ts:320`) |
| S8 | Payment | **Store → HCG Payments:** order ID, order reference, correlation ID, product/offer IDs, guest reference, **e-mail**, amount, tax block, expiry, terms version and delivery consent (`server/src/payments-contract.ts:31-46`; built at `guest-commerce.ts:367-373`). **HCG Payments → Stripe (contract):** e-mail as `customer_email` for Stripe's receipt; HCG Payments to keep only a salted hash (`docs/contracts/hcg-store-payments-v1.md:71-72`). **Stripe** collects card and payment details itself on its hosted page | Guest buyers | Taking payment | Art. 6(1)(b); records Art. 6(1)(c) | Store side as cited; HCG Payments guest API **not implemented** on `main` | HCG Payments (hosting undecided, `docs/COMPLIANCE.md` D-HOST-1); Stripe | Stripe `[[COUNSEL: Stripe's role (independent controller for payment/fraud processing, or processor) and contracting entity]]` | HCG Payments: append-only ledger, no deletion (`src/db.ts:232-240`); "retention policy missing" (`docs/COMPLIANCE.md`, D-RET-1). Stripe: its own terms | Stripe group includes US entities `[[COUNSEL: transfer basis]]` | HCG Payments' existing account flow sends Stripe `hcg_sub` and `hcg_org_id` as customer metadata (`src/providers/stripe.ts:219`) and the order ID (`:224-235`). Its docs say "no customer name or e-mail is sent to Stripe", which the guest contract will change (§9) |
| S9 | Payment results | Event ID, type, order ID, time, outcome; status changes, refunded amount, dispute status, late-payment flag | Guest buyers | Fulfil only verified payments; handle refunds and disputes | Art. 6(1)(b), (c) | `guest-commerce.ts:487-601`; `payment_event_receipts` `db.ts:708-714`; nonces pruned after 10 minutes (`payments-contract.ts:127`) | SQLite on Fly | None | **In code:** receipts never deleted | Fly as above | |
| S10 | Purchase cookie (access in the buying browser) | Random token in cookie `__Host-hcg_purchase`; server keeps its SHA-256 with the guest ID | Guest buyers | Let the buying browser see the order, licence and downloads | Art. 6(1)(b) | `guest-commerce.ts:69,122-124,353,374` | Browser; SQLite (`purchase_sessions`, `db.ts:731-738`) | None | **In code:** cookie 14 days; the `purchase_sessions` row is never deleted after expiry. **Proposed:** delete expired rows | Fly as above | Set when the order is created, before payment |
| S11 | Licence issuance | Store entitlement (order, product, edition, status, reason); licence ID, key ID, the signed token, issue and revocation time. **Licence payload:** licence ID, product, edition, type, `pref` = order reference, dates, update policy, mode (`server/src/licensing.ts:21-45`). No e-mail, name, account or device | Guest buyers | Give the buyer a verifiable licence | Art. 6(1)(b) | `guest-commerce.ts:219-251` (`fulfil`); tables `db.ts:689-707` | SQLite on Fly; the token is also shown to the buyer | Revoked licence IDs are **public** in the signed revocation list (`guest-commerce.ts:796-800`) | **In code:** kept indefinitely | Fly as above | Licence ID and order reference are **pseudonymous personal data for HCG**, which can link them to the order and the sealed e-mail (§9). The public list carries only opaque IDs |
| S12 | Download grant (guest) | Grant token hash, order, file, binding to the purchase/recovery/HCG session hash, expiry, use count; client IP for rate limiting in memory | Guest buyers | Short-lived, browser-bound download | Art. 6(1)(b) | `guest-commerce.ts:437-482`; `db.ts:721-730` | SQLite on Fly; memory | None | **In code:** 10 minutes, 8 uses; rows deleted 24 h after expiry, but only when a new grant is created (`:456`) and on revocation (`:608`). IP map pruned only above 20,000 entries (`:154`) | Fly as above | Downloads are off in production (`HCG_STORE_PROTECTED_DOWNLOADS = "free-testing-only"`) |
| S13 | Purchase recovery | E-mail entered (only its keyed hash is stored); challenge ID, hashes of the 8-digit code and the link token, attempts, times; recovery cookie `__Host-hcg_recovery` (30 min) and its session row; IP and e-mail hash as in-memory rate-limit keys | Guest buyers, **and anyone who types an address** | Let a buyer prove control of the purchase e-mail and see purchases in another browser | Art. 6(1)(b) (buyers); Art. 6(1)(f) for anti-enumeration and rate limits | `guest-commerce.ts:614-691`; challenge row for every address (`:630-633`); `db.ts:739-750` | SQLite on Fly; browser | E-mail provider (none configured, S14) | **In code:** challenges and recovery session rows never deleted. **Proposed:** delete challenges after `[[FOUNDER: e.g. 24 hours]]` | Fly as above | A row with the keyed hash is created even for addresses with no purchase, so that the answer is always the same |
| S14 | E-mail delivery (recovery code; receipt template) | Recipient e-mail, message body (recovery code and link) | Guest buyers | Deliver the recovery code | Art. 6(1)(b) | `server/src/mailer.ts:22-36`; send call `guest-commerce.ts:635-639` | **None configured.** `none` sends nothing; `test-capture` (test mode only) keeps sealed copies in `mail_outbox` (`db.ts:751-757`) | None today | `mail_outbox` never deleted (test only) | — | **No real e-mail sending exists.** At `f35cc58` the `receipt` template is declared (`mailer.ts:15`) but never sent. The STORE-LEGAL-001 changes on this branch add order confirmation, licence delivered/revoked, withdrawal-received and refund notices through the same mailer (the guest e-mail is unsealed for each), and records `{template, sent}` in `order_events`; with transport `none` nothing is delivered. Recovery and confirmations cannot reach buyers in production until an e-mail provider is chosen (gap 5) |
| S15 | Claiming a guest purchase into HCG Connect (optional) | `sub` written to the guest customer (`claimed_sub`, `claimed_at`); claim record: guest ID, `sub`, order IDs, consent text version (`claim-consent-2026-12-13`), time; central grant: `sub`, central product, edition, features, purchase key, start/end | Guest buyers who sign in | Add the purchase to the person's HCG Library at their request | Art. 6(1)(b) (the checkbox records the request; `[[COUNSEL: confirm it is not relied on as Art. 6(1)(a) consent]]`) | `guest-commerce.ts:706-732`; grant `:196-203`; `grants.ts:136-148` (body sent); `db.ts:759-768` | SQLite on Fly; central licensing on the main site (Supabase): `eco_store_apply` → `app_entitlements` / `eco_org_licenses` (`drizzle/migrations/0081`, `:99`) | HCG main site | **In code:** claim records append-only (`db.ts:767`); central grants kept | Supabase region unverified | The grant outbox is inert until `HCG_STORE_GRANT_API_URL` and a credential are configured (`grants.ts:4-7`) |
| S16 | Refund, lost dispute and licence revocation | Order status, refunded amount, dispute status, entitlement status, licence revocation time and reason; central revoke | Guest buyers | Withdraw access after a full refund or lost dispute | Art. 6(1)(b), (f) | `guest-commerce.ts:561-610` | SQLite on Fly; main site | HCG main site (claimed purchases) | Kept with the order | as above | **No customer data is deleted, encrypted or locked by revocation.** The LifeOS app contains no licence check at all yet (`LIFEOS-DATA-FLOWS.md` §5) |
| S17 | Privacy rights requests (Store) | Requester `sub`, request type, product, sealed free-text details, status and dates; events naming the handler | Signed-in users; HCG staff | Handling rights requests | Art. 6(1)(c) with Arts. 12-22 | `server/src/privacy-governance.ts:419-470`; `db.ts:614-629`, events `:586-601` | SQLite on Fly | Authorised HCG staff | **In code:** requests never deleted; events kept by trigger (Q16) | Fly as above | **Off by default** (`config.ts:501-503`). Signed-in only: guests have no online route (`privacy-governance.ts:387`) |
| S18 | Customer support | — | — | — | — | No support channel exists; the claim error tells the user to "contact HCG support" (`guest-commerce.ts:730`) without an address | — | — | **Not implemented** | — | `[[FOUNDER: support channel and address]]` |
| S19 | Server logs | Store: startup lines and error **messages** only (no request log, no IP, no e-mail) to stdout; HCG Payments: JSON lines with request ID, method, path (no query), status, duration, client ID; e-mails and tokens redacted | Visitors, customers (indirectly) | Operations and security | Art. 6(1)(f) | Store `app.ts:1098`, `main.ts:37-73`; Payments `src/app.ts:129,211`, `src/log.ts:12-18` | Fly log stream; Payments host (Docker `json-file`, 10 × 20 MB, `deploy/compose.yaml`) | Fly | Fly: unverified (Q8). Payments: size-bounded rotation | as above | An error message could in theory carry request data; none of the reviewed messages do |
| S20 | Backups | Everything in SQLite (sealed values stay sealed) and release files | All of the above | Recovery after failure | Art. 6(1)(f) | `fly.toml` (`HCG_STORE_BACKUP_KEEP = "14"`, `snapshot_retention = 14`); `server/src/backup.ts:116-119` | Fly volume and Fly snapshots | Fly | Newest 14 daily sets; snapshots 14 days | as above | Erased data survives in backups for about 14 days |
| S21 | Legal evidence for guest orders (STORE-LEGAL-001, this branch) | Per order: document IDs, languages, versions, hashes, consent statement versions and times; delivery mode; language; withdrawal requests (time, within period, channel) | Guest buyers | Prove what the buyer agreed to and was told | Art. 6(1)(c), (f) | Migration 19 in `server/src/db.ts`, `server/src/legal.ts` | SQLite on Fly | None | Append-only by triggers (no deletion) | as above | Holds no direct identifiers; linked to the order. The same work adds a downloadable plain-text order confirmation (seller, reference, product, price, documents) for the buying browser and a withdrawal notice from the order page |
| S22 | Account checkout through HCG Payments (signed-in) | `sub`, offer, HCG Payments order ID, channel, package | Signed-in users | Paid checkout for HCG accounts | Art. 6(1)(b) | `server/src/hcg-payments.ts:100-110`; `db.ts:462-470` | SQLite on Fly; HCG Payments | Stripe (metadata `hcg_sub`, `hcg_org_id`) | Not deleted | as S8 | **Off in production** (`fly.toml` `HCG_STORE_PAYMENT_PROVIDER = "none"`) |
| S23 | Package-manager links (Sileo, Zebra) | Keyed hash of device ID, device model, token hashes, `sub`, times | Signed-in users | Install entitled packages | Art. 6(1)(b) | `server/src/sileo.ts:11-31,107,463` | SQLite on Fly | None | Grants deleted 24 h after expiry; links revoked, not deleted (Q7) | as above | **Off in production** (health `packageManagerProvider: disabled`) |

### 2.2 HCG Store: publishers and staff (summary)

| # | Activity | Data | Basis (proposed) | Source | Retention in code |
| --- | --- | --- | --- | --- | --- |
| S24 | Publishing, approval, product pages, signing checks, privacy declarations | `sub` of actors, times, changes, attestation text; Store profile display name and designation; GitHub user name of the operator who ran a signing check | Art. 6(1)(f) (accountability for distributed software) | `db.ts:179-192` (`pub_audit`), `:222-240`, `:530-549`, `:553-612`; `privacy-governance.ts` | Append-only, never deleted (Q6, Q17) |
| S25 | Publisher upload journal | File names, sizes, checksums and upload IDs in the publisher's browser (`hcg-store.uploads`) | Not sent to HCG | `src/admin/uploader.ts:35-42` | Browser only |

These are outside the consumer policy drafted in `legal/documents/privacy-policy/`; they need their own notice for
staff and publishers `[[FOUNDER: decide where]]`.

### 2.3 HCG Connect, central licensing and LifeOS sync (main site)

| # | Activity | Data categories | Data subjects | Purpose | Legal basis (proposed) | Source | Storage and processor | Retention | Transfer | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | HCG Connect account | Supabase Auth user (e-mail, credentials, sessions), `profiles` (display name, avatar URL), roles | HCG account holders | Identity for HCG services | Art. 6(1)(b) | `supabase/migrations/20260627221328_…sql:6-21`; `supabase/config.toml` (Supabase project) | Supabase (project managed through Lovable Cloud per the main site README) | `profiles` cascade on user deletion; others unverified | `[[FOUNDER: Supabase region]]`; `[[COUNSEL: Supabase DPA and SCCs]]` | HCG's account privacy notice does not exist yet (Q9) |
| C2 | Central licensing (entitlements) | `employee_id` (= account ID), application, plan, status, grant/revoke times, audit with actor and target | Account holders | Decide access to HCG products | Art. 6(1)(b) | `drizzle/migrations/0011_app_allowed_subscriptions.sql:62-114`; Store grants `src/routes/api/public/ecosystem/v1/store/grants.ts`; `eco_store_apply` in `0081:99` | Supabase | Not deleted on account deletion (no foreign key to `auth.users` on `employee_id`) | as C1 | Authoritative after a claim (`FACTS.md` §3) |
| C3 | LifeOS workspace sync (optional) | Quest/task records: title, notes, description, status, priority, project, parent, dates, dependencies, **plus the full native LifeOS record** (including evidence, subtasks, category) and the syncing device's random ID, **computer name** and platform in `fields.source`; completion events; request receipts with the full payload; import previews (30 min); audit | LifeOS users who sign in and link | Sync the user's own quests across devices at their request | Art. 6(1)(b); `[[COUNSEL: Art. 9 position, since free text and the "Health" category can carry health data]]` | `drizzle/migrations/0071_lifeos_workspace_storage.sql:1-50`; app side `LIFEOS-DATA-FLOWS.md` | Supabase | No retention or deletion route found; unlinking in the app deletes nothing on HCG | as C1 | **Inactive for the release edition** (`workspaceProvisioned: false`); founder-beta only so far |

---

## 3. Processors and recipients

| Party | Role (proposed) | Data | Location | Agreement / DPA status |
| --- | --- | --- | --- | --- |
| Fly.io, Inc. | Processor: Store hosting, database volume, backups, snapshots, TLS, edge proxy, logs | Everything the Store holds | Machine and volume in Stockholm (`arn`); US company; edge worldwide (live request ID ends `-ord`) | `[[COUNSEL: DPA accepted for the hcg-store organisation? transfer mechanism]]` (Q8). Not verified |
| Supabase, Inc. (HCG Connect, central licensing, LifeOS workspace) | Processor | Account identity, entitlements, LifeOS sync data | `[[FOUNDER: Supabase project region]]`; US company | `[[COUNSEL: DPA status]]`. The project appears to be provisioned through Lovable Cloud `[[FOUNDER: confirm the contracting party: Supabase directly or Lovable]]` |
| Lovable (main-site hosting and build platform) | Processor `[[COUNSEL]]` | Main site, HCG Ecosystem API, LifeOS API | Unverified | `[[FOUNDER: confirm hosting of the main site and its DPA]]` |
| HCG Payments | Internal HCG service (same controller), not a separate entity (`FACTS.md` §2) | Order and payment records; e-mail passed through to Stripe for guests (contract) | **Hosting undecided** (`docs/COMPLIANCE.md` D-HOST-1); only a self-hosted Docker setup exists | — |
| Stripe | `[[COUNSEL: independent controller for payment and fraud processing, or processor]]`; contracting entity `[[COUNSEL]]` | Card and payment data it collects; e-mail (guest receipts); HCG order IDs; `hcg_sub` metadata for account checkouts | EEA merchants usually contract with an Irish entity; group includes US entities `[[COUNSEL: confirm]]` | Stripe's own terms and DPA `[[COUNSEL]]`. HCG Payments runs in **test mode only**; live is locked |
| GitHub, Inc. | Hosting of `repo.hakmicapitalgroup.com` (Pages) and operator workflows (signing checks, release sync); a Pages workflow for the storefront still exists | Operator GitHub user name; no customer data found | US | Operator use only |
| E-mail delivery provider | **None.** Mailer modes are `none` and `test-capture` only (`server/src/mailer.ts:18-23`; `config.ts:414-416`) | — | — | `[[FOUNDER: choose a provider; DPA and region before recovery is switched on]]` |
| Apple | Platform for LifeOS. The app's own code sends nothing to Apple; the operating system's own services (e.g. the system browser used for sign-in, notarisation checks) are outside the app's code | — | — | Not a processor for HCG on the evidence seen |

---

## 4. Cookies and similar technologies (actual)

| Name | Type | Set by | When | Content | Lifetime | Necessity | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `__Host-hcg_store_session` | Cookie, HttpOnly, Secure, SameSite=Lax | Store server | After HCG Connect sign-in | Random session ID (server stores its hash) | ≤ 30 days; 7 days idle; removed at sign-out | Strictly necessary | `server/src/sessions.ts:59-70`; `app.ts:218` |
| `__Host-hcg_purchase` | Cookie, HttpOnly, Secure, SameSite=Lax | Store server | When a guest order is created | Random purchase-session token | 14 days | Strictly necessary (access to the purchase) | `guest-commerce.ts:122-124,374` |
| `__Host-hcg_recovery` | Cookie, HttpOnly, Secure, SameSite=Lax | Store server | After a recovery code is verified | Random recovery-session token | 30 minutes; removed by "Finish" | Strictly necessary | `guest-commerce.ts:123,668,690` |
| `hcg-store.theme`, `hcg-store.effects` | localStorage | Storefront | When the visitor picks a theme or effects | Preference value | Until cleared | User-requested preference; never sent | `src/theme/theme.ts:44-55` |
| `hcg-store.uploads` | localStorage | Storefront (publishers only) | During uploads | Upload journal | Until done or cleared | User-requested | `src/admin/uploader.ts:35-42` |
| Stripe Checkout | Stripe's own cookies on Stripe's domain | Stripe | When the buyer is sent to Stripe's hosted page | Stripe decides | Stripe decides | Stripe's own policy `[[COUNSEL]]` | Redirect only to `checkout.stripe.com` (`guest-commerce.ts:79,392-399`) |
| HCG Connect sign-in page | Cookies of the identity service and main site | HCG Connect / main site | During sign-in in the browser | Not audited | Not audited | `[[FOUNDER: audit the main site's cookies]]` | — |

No analytics, advertising, tracking pixels or third-party scripts, fonts or CDNs: fonts are bundled from npm
(`@fontsource*` in `package.json`), the Content-Security-Policy is `default-src 'self'` with `connect-src 'self'`
(seen live on 2026-12-13; `build/hosting-plugin.ts:65-80`), and no tracking SDK is a dependency.

**LifeOS** sets no cookies. It stores preferences in macOS `UserDefaults` and its session in the Keychain (details in
`LIFEOS-DATA-FLOWS.md`). Its sign-in uses the system browser with a shared (non-ephemeral) session
(`Sources/LifeOSUI/Connect/HCGConnectModel+Live.swift:15-16`), so the identity service's browser cookies apply there.

---

## 5. Account deletion versus purchase-record retention

**What the code does today: no deletion function exists for any customer data** in the Store, and several tables are
protected from deletion by triggers.

| Data | Can be erased on request? | Constraint in code | Proposal |
| --- | --- | --- | --- |
| Guest e-mail (`guest_customers.email_sealed`, `email_hash`) | Yes, once no purpose remains `[[COUNSEL: whether the buyer's e-mail is part of the sales documentation that must be kept]]` | `NOT NULL`; orders reference the row (foreign keys on) | Overwrite with an erased marker and a random hash ("crypto-shredding"), keep the row ID so orders stay valid. Recovery and claiming then stop working, and the person must be told |
| Paid orders, order events, payment receipts, legal evidence (S7, S9, S21) | **No, during the bookkeeping period** `[[COUNSEL: bokføringsloven § 13 period (commonly 5 years after the end of the financial year) and which fields count as primary documentation]]` | Append-only triggers on `order_events` and the legal-evidence tables | Keep; restrict use to bookkeeping and legal claims; delete or anonymise after the period. The order row holds no direct identifier once the e-mail is erased |
| Unpaid, expired or cancelled orders and their guest e-mail | Yes | as above | Delete after `[[FOUNDER: period]]` |
| Licence token and licence ID | Licence stays valid for the customer; HCG's link to a person disappears once the e-mail is erased | Revocation list is public but holds only IDs | Keep the licence; never revoke because of an erasure request |
| Recovery challenges, purchase/recovery sessions, download grants, `mail_outbox` | Yes | No deletion jobs | Short automatic retention (gap 3) |
| Store session rows, sign-in events (signed-in users) | Yes, after the security period | None | Retention job (Q4, Q5) |
| Claim records, central grants | The claim record is append-only by trigger; central grants are needed while the licence is used | `guest_claims_append_only` | `[[COUNSEL: keep as evidence of the request, or anonymise]]` |
| HCG Connect account | Supabase user deletion cascades to `profiles`; `app_entitlements` rows are not linked by a foreign key and remain | — | Define an account-deletion procedure across Supabase, central licensing and the Store `[[FOUNDER]]` |
| Stripe and HCG Payments records | Kept by Stripe under its own obligations; HCG Payments ledger append-only | Triggers | Per bookkeeping law |
| LifeOS local data | Entirely the user's: delete in the app or remove the app container | — | Explain in the policy |
| LifeOS synced data on HCG | Only on request; unlinking deletes nothing on HCG (`HCGConnectModel.swift:566`) | No deletion route | Add deletion on request and a retention rule |

Revocation (refund, lost dispute) never deletes customer data, and an erasure request never revokes a licence.

---

## 6. Data subject rights: how each is fulfilled today

| Right | Today | Gap |
| --- | --- | --- |
| Information (Arts. 13-14) | No notice is published: `catalogue/privacy.json` lists the Store and LifeOS notices as `in-preparation` | Publish the drafts after review |
| Access (Art. 15) | No export tool for a person's data. `privacy-export-cli.ts` exports approved declarations only. A signed-in request can be filed if requests are switched on (off by default) | Manual SQL by the operator; build an access export (guest: verify by recovery code) |
| Rectification (Art. 16) | Guest e-mail cannot be changed; HCG Connect profile is changed in HCG Connect | Procedure for guest e-mail correction |
| Erasure (Art. 17) | Not implemented (§5) | Erasure procedure respecting bookkeeping retention |
| Restriction (Art. 18) | Not implemented | Manual flag procedure |
| Portability (Art. 20) | LifeOS: the app exports its own data as JSON (`Sources/LifeOSCore/Interchange/ImportExportService.swift:24`). Store: the licence and order view are visible to the buyer; no machine-readable export | Store export |
| Objection (Art. 21) | No mechanism; applies to the Art. 6(1)(f) activities (S1, S4, S19, S20, S24) | Manual handling |
| Withdraw consent (Art. 7(3)) | No processing is based on consent today | — |
| Complaint (Art. 77) | Datatilsynet; to be stated in the notice | — |
| Request channel | Online requests are signed-in only and **off by default** (`config.ts:501-503`). Guests have no channel. No privacy contact address exists (Q3) | `[[FOUNDER: privacy contact e-mail]]`; a guest route verified by the recovery code |

The one-month deadline and extension logic exist in the request feature (`privacy-governance.ts:386`, `addMonths`).

---

## 7. Security and fraud-prevention measures actually present

- HTTPS only (`force_https`), HSTS `max-age=31536000` (seen live), `__Host-` cookies, HttpOnly, Secure, SameSite=Lax.
- Same-origin checks (`Origin` and `Sec-Fetch-Site`) on every state-changing guest route (`server/src/http.ts:96-102`).
- Guest e-mail and HCG tokens sealed with AES-256-GCM; e-mail lookup by keyed hash; session, purchase, recovery and
  grant tokens stored only as SHA-256.
- Rate limits: orders 10 per 10 min per IP; recovery 10 per 15 min per IP and 3 per 15 min per e-mail; verification
  30 per 15 min per IP; downloads 60 per minute per IP and 20 grants per hour per order (all in memory).
- Recovery code: 8 digits, 15 minutes, 5 attempts, single use, identical answer whether or not purchases exist.
- Price authority on the server; HMAC-signed service requests with single-use nonces and ±300 s clock window; payment
  read back from HCG Payments before fulfilment; redirect only to `checkout.stripe.com`.
- Download grants bound to the requesting browser session, short-lived and use-limited.
- Ed25519-signed licences and revocation list; test keys refused outside test mode.
- Append-only, trigger-protected audit and evidence tables; hash-chained publishing audit.
- Strict CSP, no third-party code, `noindex` for non-production builds.
- HCG Payments: logger drops sensitive fields and redacts e-mails, keys and JWTs (`src/log.ts:10-18`); test mode
  enforced three times; append-only ledger.
- LifeOS: App Sandbox, Keychain items `AfterFirstUnlockThisDeviceOnly` and not synchronisable, PKCE with ID-token,
  nonce and client checks, pinned issuer and resource host, loopback-only sharing with per-app approval.

No penetration test, external security review or incident-response procedure was found.

---

## 8. Gaps and questions

1. **Art. 30 record.** No record of processing activities exists. This inventory can be its basis once the founder
   confirms purposes, bases and retention. `[[FOUNDER: adopt and keep the Art. 30 record, in HCG ERP or here]]`
2. **DPAs.** None verified: Fly.io, Supabase (or Lovable Cloud), Lovable hosting, Stripe, a future e-mail provider.
   `[[COUNSEL: review each DPA and the transfer mechanism for US-based providers]]`
3. **Retention jobs.** None exist for sessions, sign-in events, download grants (signed-in), purchase and recovery
   sessions, recovery challenges, unpaid orders and their e-mails, `mail_outbox`, rights requests, or LifeOS sync data.
   Guest download grants are cleaned only lazily. In-memory rate-limit maps are pruned only above a size threshold.
4. **Retention periods.** `[[FOUNDER: decide each period]]`, and `[[COUNSEL: bookkeeping retention period and which
   order fields are primary documentation]]`.
5. **E-mail provider.** Real e-mail sending is **not configured**: mailer modes are `none` and `test-capture`, and
   configuration refuses anything else. Recovery codes cannot reach customers in production, and the order
   confirmations added by STORE-LEGAL-001 would not be delivered either (a durable-medium confirmation is a
   consumer-law requirement). `[[FOUNDER: choose a provider (EEA region preferred), with a DPA]]`. The purchase page says "Your receipt
   … tied to this purchase", which must not imply an e-mailed receipt.
6. **Privacy contact.** None exists (Q3). `[[FOUNDER: privacy contact e-mail; DPO not required?]]` `[[COUNSEL: confirm
   no DPO obligation]]`
7. **Stripe's role** and contracting entity, and whether HCG Payments will really keep only a salted e-mail hash.
8. **Guest rights channel.** Online requests require HCG Connect; guests cannot file or verify a request. Use the
   recovery code as identity proof.
9. **Erasure design** (§5): crypto-shredding of guest e-mail without breaking `NOT NULL`, foreign keys and
   append-only triggers.
10. **Licence pseudonymity.** The licence carries the order reference (`pref`) and licence ID, linkable by HCG to the
    e-mail. Documents should say "no directly identifying data", not "no personal data". `[[COUNSEL]]`
11. **LifeOS central sync and Art. 9.** Free-text quests and the "Health" category can contain health data; synced
    records go to HCG's Supabase. `[[COUNSEL: whether Art. 9(2)(a) explicit consent is needed before first upload, or
    other safeguards]]`. The sync payload includes the Mac's computer name, which often contains the user's name.
12. **LifeOS in-app claims** "No accounts, no cloud, no analytics or telemetry" and "Data stored only in your Mac's
    sandboxed app container" (`Sources/LifeOSUI/Features/Settings/SettingsView.swift:631-633`) become untrue once
    optional sign-in and sync are used.
13. **Hosting facts.** `FACTS.md` §2 lists GitHub Pages for the static storefront and the root `CLAUDE.md` says the
    server is not deployed; on 2026-12-13 the live site and `/api/v1/health` are served by Fly.io in production mode.
    `[[FOUNDER: correct FACTS.md]]`
14. **Supabase region and main-site hosting** (Q9).
15. **HCG Connect account notice and account-deletion procedure** across Supabase, central licensing and the Store.
16. **Minimum age** (Q11). No age checks exist anywhere. `[[FOUNDER: minimum age for buying and for HCG Connect]]`
17. **Support channel** for buyers (S18).
18. **Staff and publisher notice** for S24-S25.
19. **Privacy Centre cookie page** (`src/privacy/cookies.ts`, `src/privacy/i18n.ts:31`) lists one cookie; guest
    commerce adds two. Its test checks only `sessions.ts`, `theme.ts` and `uploader.ts`, so it will not catch this.
    Update before guest purchases go live.
20. **Fly log retention** and whether Fly's proxy logs IP addresses (Q8).

---

## 9. Contradictions with existing privacy claims

| Claim | Where | What the code shows |
| --- | --- | --- |
| "The one cookie HCG Store sets" | Privacy Centre (`src/privacy/i18n.ts:31`, `src/privacy/cookies.ts`) | Guest commerce sets `__Host-hcg_purchase` (14 days) and `__Host-hcg_recovery` (30 min). Not live yet (test mode only). Fixed on this branch: both cookies are listed in `cookies.ts` and the "one cookie" wording is corrected |
| IP address kept "in memory for at most one minute" | `privacy-drafts/store.json` (processing and retention) | Used for one minute, but stays in the in-memory map until overwritten, restart, or the map exceeds 10,000 entries |
| Purchases: "HCG Store takes no payments and processes no payment data" | `privacy-drafts/store.json` | True in production today; the guest-commerce code adds e-mail, orders, licences and recovery, which no draft describes yet |
| Licence "contains no personal data" | `FACTS.md` §3, `server/src/licensing.ts:8`, `docs/contracts/hcg-license-v1.md:15` | No direct identifiers, but the licence and order reference are pseudonymous personal data for HCG |
| "No customer name or e-mail is sent to Stripe by HCG" | HCG Payments `docs/ARCHITECTURE.md` (trust rule 3), `docs/COMPLIANCE.md` (GDPR row) | The Store contract `hcg.store-payments/1` passes the guest e-mail to Stripe as `customer_email` |
| Storefront on GitHub Pages; server not deployed | `CLAUDE.md`, `docs/PRODUCTION-DEPLOY.md`, `FACTS.md` §2 | Fly.io serves both (live, 2026-12-13); `STORE-AUDIT.md` already noted this |
| LifeOS "No accounts, no cloud … Data stored only in your Mac's sandboxed app container" | LifeOS About screen | True for the default release build; untrue once optional sign-in and sync are configured |
