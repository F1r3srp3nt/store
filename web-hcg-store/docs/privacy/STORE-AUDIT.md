# HCG Store infrastructure: privacy audit

Audit date 2026-12-09. Sources: this repository at branch `claude/stoic-meitner-gqcok1` (`fly.toml`, `server/src/*`,
`build/hosting-plugin.ts`, `src/theme/theme.ts`, `src/admin/uploader.ts`) and the live public endpoints
`https://store.hakmicapitalgroup.com/` and `/api/v1/health`, read anonymously. Prepared with AI assistance. A person
must review it before the Store notice (`privacy-drafts/store.json`) is published. Open questions use the IDs in
`privacy-drafts/open-questions.json`.

## 1. What runs today

| Part | Status on 2026-12-09 | Evidence |
|---|---|---|
| Storefront and HCG Store server | **Active.** Both are served by one Fly.io app (`hcg-store`, region `arn`, Stockholm), not by GitHub Pages | Live response headers `server: Fly/…`, `via: fly.io`; `fly.toml` |
| Health | `mode: production`, `hcgConnect: configured`, `publishing: enabled`, `payments: disabled`, `protectedDownloads: free-testing-only`, `anonymousFreeProducts: [hcg-mail]`, `packageManagerProvider: disabled` | `GET /api/v1/health` |
| HCG Connect sign-in | **Active** (production client, status `configured_untested` until its real-app flow passes) | `fly.toml` `HCG_CONNECT_*`; health |
| Entitlement checks (HCG Ecosystem API) | **Active** for signed-in users | `HCG_STORE_ENTITLEMENT_AUTHORITY = "hcg-ecosystem"` |
| Downloads | **Active for free public files only** (HCG Mail without an account; other free files need sign-in). Licensed and paid files are off | `HCG_STORE_PROTECTED_DOWNLOADS`, `HCG_STORE_ANONYMOUS_FREE_PRODUCTS` |
| Ship to Store (uploads, approval, publication) | **Active** for publishers; publication for HCG Mail only | `HCG_STORE_PUBLISHING`, `HCG_STORE_PUBLICATION_PRODUCTS` |
| Payments | **Planned, off** (`HCG_STORE_PAYMENT_PROVIDER = "none"`) | `fly.toml`; health |
| Sileo / Zebra package-manager links | **Planned, off** in production | health `packageManagerProvider: disabled` |
| Privacy governance (declarations, release gate) | **New, not deployed** (this branch) | `server/src/privacy-governance.ts` |
| Privacy rights requests | **New, not deployed, off by default** (`HCG_STORE_PRIVACY_REQUESTS` unset) | `server/src/config.ts` |
| Analytics, advertising, tracking | **None** | No SDK in `package.json`; CSP `connect-src 'self'` |

`CLAUDE.md` and `docs/PRODUCTION-DEPLOY.md` still describe GitHub Pages as the storefront host and the server as not
deployed. The live headers show that has changed; those documents should be updated by whoever owns them.

## 2. Data flows

| Flow | Personal data | Where it goes | Stored | Retention |
|---|---|---|---|---|
| Visiting the site | IP address, user agent, request metadata | Fly.io edge, then the Store server | The server does not log requests. Fly's proxy and log retention: **Q8** | Server: none |
| Anonymous free downloads | IP address (from `fly-client-ip`) | Rate limiter in memory | Memory only | ≤ 1 minute |
| Theme and effects | `hcg-store.theme`, `hcg-store.effects` | The visitor's browser (`localStorage`) | Browser only, never sent | Until the visitor clears it |
| Upload journal (publishers only) | File names and upload IDs of the publisher's own uploads | Publisher's browser (`localStorage`, `src/admin/uploader.ts`) | Browser only | Until cleared |
| Sign-in | HCG account ID, e-mail, name; HCG access and refresh tokens; session cookie `__Host-hcg_store_session` (HttpOnly, Secure, SameSite=Lax) | HCG Connect (Supabase-hosted auth) ↔ Store server | SQLite on the Fly volume; tokens sealed with AES-256-GCM | Cookie ≤ 30 days / 7 days idle; tokens deleted at session end; ended sessions **Q4** |
| Sign-in events | Time, event, session reference, account ID, outcome | Store server | SQLite | **Q5** |
| Library and access checks | Account ID and token sent to the HCG Ecosystem API (`beta.hakmicapitalgroup.com`) | HCG | Answers not stored | Request only |
| Signed-in downloads | Grant linked to account ID, file, expiry; sealed access token | Store server | SQLite | **Q7** |
| Publishing and administration | Staff account IDs, times, changes; publisher display names; GitHub user of signing checks | Store server; GitHub Actions (operator workflows) | SQLite, append-only | **Q6** |
| Privacy declarations and review (new) | Account IDs of whoever prepares, submits, reviews and approves; attestation text | Store server | SQLite, append-only events | **Q17** |
| Privacy rights requests (new, off) | Account ID, e-mail from the session, request type, sealed details, handler notes | Store server | SQLite; details sealed with AES-256-GCM | **Q16** |
| Backups | Everything above | Fly volume (`/data/backups`, newest 14) and Fly volume snapshots (14 days) | Fly volume | ≈ 14 days after deletion |
| Release files | No customer data | Fly volume (`/data/artifacts`) | Fly volume | Release lifetime |

## 3. Processors and other recipients

| Party | Role | Data | Location | Agreement / transfer basis |
|---|---|---|---|---|
| Fly.io, Inc. | Hosting, storage, backups, TLS, edge network | All Store data | Machine and volume in Stockholm; edge worldwide; US company | **Q8**: DPA, transfer mechanism, log retention not verified |
| HCG Connect (Supabase project `qggdyzoydveafkmjgkpq`) | Identity provider operated for HCG | Sign-in | Provider region not verified | **Q9** |
| HCG Ecosystem API (`beta.hakmicapitalgroup.com`) | HCG's entitlement service | Account ID, token | Hosting not verified | **Q9** |
| GitHub, Inc. | Operator workflows (signing checks, release sync); `repo.hakmicapitalgroup.com` on GitHub Pages | Operator GitHub user name; no customer data | US | Operator use only; not a customer-data processor as far as the code shows |
| Payment provider | None active | None | — | Before activation: new audit and notice update |

No fonts, scripts, images or connections from third parties: the CSP is `default-src 'self'` with `connect-src
'self'`, and fonts are served by the Store. The site sets one cookie (the session cookie, only after sign-in) and needs
no consent banner for it, because it is strictly necessary. `localStorage` holds preferences only.

## 4. Security measures seen in code (not guarantees)

- HTTPS only (`force_https`); `Strict-Transport-Security: max-age=31536000` seen on the live site; `__Host-` session cookie; CSRF checks on state-changing requests.
- HCG tokens and request details sealed with AES-256-GCM using `HCG_STORE_SECRET_KEY` (a Fly secret).
- Append-only audit tables protected by database triggers.
- Release files outside the static root, streamed only after access checks.

These describe the design. No penetration test or external security review was found.

## 5. Open items before the Store notice can be published

| ID | Needed |
|---|---|
| Q1–Q3 | Legal name and form, registered address, privacy contact and whether a DPO is appointed |
| Q4–Q7 | Retention for ended sessions, sign-in events, publishing records, download grants |
| Q8 | Fly.io DPA, transfer mechanism and Fly's own log retention |
| Q9 | HCG Connect and Ecosystem API hosting, agreements, and HCG's account privacy notice |
| Q10 | Legal bases |
| Q11 | Languages and minimum age |
| Q12 | Effective date |
| Q16 | Retention of privacy rights requests and their events |
| Q17 | Retention of privacy review and approval records |

The draft Store notice should also gain rows for privacy declarations and, once switched on, rights requests.
Payments and package-manager links need their own audit before they are switched on.
