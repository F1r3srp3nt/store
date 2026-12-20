# Production revocation endpoints: dependencies and qualification

Date: 20 Dec 2026. Branch `claude/store-release-authority`. This answers:
- the founder directive "Commercial release authority" §6;
- HCG LifeOS' revocation-endpoint plan, items E-1, E-2, E-3 and E-8 (the Store-owned items);
- HCG Legal Centre's note that the endpoints need the upgrade and the ceremony.

This document authorises nothing:
- no deployment;
- no key ceremony;
- no change to production.

The production observation in §1 was a read-only `GET`.

## 1. Why production answers 404 today, and what each endpoint depends on

**Both prerequisites are needed, in this order:**
1. the **production Store upgrade**, to a build that contains the licence endpoints;
2. the **production signing-key ceremony** (`docs/LICENCE-KEY-CEREMONY.md`).

The upgraded build serves both endpoints only while a signing key is configured. Without one, both answer 404,
whatever else is switched on (`server/test/revocation-endpoint.test.ts`).

A 404 alone does not say which prerequisite is missing. Two independent pieces of evidence do say it for today's
production.

**(a) Source.** Production runs `main` `1768176` (observed 16 Dec 2026). That commit does not contain the routes:
- `/api/public/v1/licences/keys` and `/api/public/v1/licences/revocations` are defined only in
  `server/src/guest-commerce.ts`;
- that module was introduced by `1caa548`, which is not an ancestor of `1768176`.

Reproduce it with:

```bash
git merge-base --is-ancestor 1caa548 1768176 || echo "not in main"
```

```bash
git grep -n "licences/revocations" 1768176 -- web-hcg-store/server/src
```

**(b) The running server's own health answer** (read-only `GET /api/v1/health`, 20 Dec 2026):
- the response has exactly the fields of `1768176`'s health handler;
- it has none of the fields the upgraded build adds: `guestCommerce`, `licenceKeyId`, `hcgConnectIssuer` and
  `hcgEnvironment`.

So the running build predates the licence endpoints. **Today's 404 is caused by the missing upgrade.**

Whether a production key exists cannot be observed today, because no build in production could report it. No ceremony
has been authorised, so the Store expects that none exists. After the upgrade, `GET /api/v1/health` reports
`licenceKeyId`:
- `null` means the ceremony (or its configuration) is missing;
- the ceremony's kid means the key is configured.

That tells the two prerequisites apart without any further access.

| Endpoint | Needs the upgraded build | Needs the signing key | Needs guest commerce, payments or downloads |
| --- | --- | --- | --- |
| `GET /api/public/v1/licences/keys` | Yes | Yes (404 without it) | No |
| `GET /api/public/v1/licences/revocations` | Yes | Yes (404 without it) | No |

Both are served with guest commerce off. They depend on the key, not on sales. This is tested.

## 2. Qualification (E-1, E-2, E-3, E-8)

Tests: `server/test/revocation-endpoint.test.ts`, 6 tests, all passing. They run against the real server with Ed25519
rehearsal keys. Production must be checked again with the production key after the upgrade and ceremony (§4).

| Item | What is qualified | Test |
| --- | --- | --- |
| **E-1** served | `GET /api/public/v1/licences/revocations` answers 200 with `format: "hcg.license-revocations/1"` whenever a key is configured. With no key it answers 404 `not_found` | "both are served with a signing key…", "both answer 404 without…" |
| **E-2** identity and fingerprint | The key document (`hcg.license-keys/1`) publishes the signing key under its kid as `current` (`OKP`, `Ed25519`, `sig`, `EdDSA`), with no private material. The list's `kid` is that kid. The fingerprint is SHA-256 of the raw 32-byte Ed25519 public key, as 16 groups of 4 lower-case hex characters separated by spaces. It equals the one the ceremony prints | "publishes the signing key under its kid…" |
| **E-2** authenticity | `signature` (base64url) is Ed25519 over the JSON of `{format, kid, issued_at, revoked}` in that order. Changing `revoked`, `issued_at` or `kid` breaks it, and another key does not verify it | same |
| **E-3** exactly the revoked ids | `revoked` is the sorted union of revoked order licences, revoked ceremony canaries and revoked verification licences. It is exactly what those three tables hold as revoked. An unrevoked licence never appears. The list carries ids only: no token, email, order id or reason | "lists revoked canary and verification licences…" |
| **E-8** caching | Both responses carry `cache-control: public, max-age=300`, `access-control-allow-origin: *` and `content-type: application/json` | "serves both with public, 5-minute caching…" |
| **E-8** `issued_at` | A revocation appears in the next response the server produces, with `issued_at` no earlier than the revocation. `issued_at` strictly increases from one response to the next. This holds when the clock goes back, and across a restart on the same database (persisted in `licence_revocation_clock`) | same, and "issued_at keeps increasing across a restart…" |

### 2.1 Caching: what exists and what does not

- **In the Store process: no cache.** Each request reads the three revocation tables, builds the list and signs it.
  A revocation committed to the database is in the very next response the server produces.
- **`issued_at` changes on every response**, not only after a revocation. It is the server time, raised to one
  millisecond after the last list served if necessary. Two lists with different `issued_at` can therefore have the same
  `revoked` set. A revocation is always in every list issued after it.
- **HTTP caches.** `max-age=300` allows any HTTP cache between the Store and the app to keep a list for up to 5
  minutes. That includes a browser, an operating-system cache or a proxy. The repository's Fly configuration
  (`fly.toml`) puts no CDN in front of the Store. The contract tells apps to fetch "from a session with no cookies,
  credentials or cache" (`docs/contracts/hcg-license-v1.md`). If LifeOS follows that, it gets a fresh list on each
  fetch, and the 5 minutes apply only to an intermediary the Store does not control.

### 2.2 Combined effect with LifeOS' 24-hour refresh

Once a revocation is committed, an online LifeOS installation that refreshes every 24 hours learns of it:
- **Best case:** at its next refresh.
- **Worst case:** about 24 hours plus up to 5 minutes, if an intermediary cache served a list from just before the
  revocation.
- **Retries:** LifeOS retries at most hourly after a failed refresh. An outage longer than that adds its own length to
  the delay.
- **Offline:** a device that stays offline never learns of a revocation.

Revocation is best effort, as the licence contract already states. The licence stays activated while no verified
newer list is available.

LifeOS' plan to wait 5 minutes in V7 before checking a revocation covers the HTTP cache window.

### 2.3 Outage and recovery

- **While the endpoint is down**, LifeOS changes nothing on the Mac, keeps the last verified list and retries at most
  hourly (LifeOS plan). A missing or unverifiable list means "unknown", never "nothing revoked" (contract requirement 4).
- **After recovery**, the first list the Store serves is newer than any list it served before. That holds even after a
  restart, a restore of the same database, or a clock set back. An app that keeps only newer lists therefore accepts it.
- **Restore from an older backup.** The revocation clock and the revocation records go back to the backup's state.
  - `issued_at` can then be older than a list an app already holds. Apps would reject the new lists until the server
    time passes that `issued_at`.
  - Revocations made after the backup would be missing.
  - The restore procedure (`docs/PRODUCTION-RECONCILIATION.md`) must re-apply them from the ceremony audit and order
    records. The Store does not do that automatically. This is an open item.

### 2.4 Monitoring (proposal, not built)

A read-only external probe, every 15 minutes, of `GET /api/public/v1/licences/revocations` and `GET /api/v1/health`.
It alerts when:
- the status is not 200, or the format is not `hcg.license-revocations/1`;
- `kid` differs from the ceremony's production kid, or the signature does not verify with the fingerprint-pinned
  production public key;
- `issued_at` is not later than the previous probe's;
- the number of `revoked` ids decreases (revocation is permanent; a decrease is an incident);
- `health.licenceKeyId` differs from the production kid.

The probe needs no credentials and stores no customer data. Where it runs is a founder decision. The Store has no
monitoring host today.

## 3. Integrity of the records behind the list

The list is generated from three SQLite tables. Their protections are enforced by SQLite triggers, application-level:

| Table | Protection |
| --- | --- |
| `licences` | No delete; `id` and `order_id` never rewritten (there is no revoke-once trigger on `revoked_at`) |
| `licence_canaries` | No delete; revoke-only |
| `verification_licences` | No delete; revoke-only |

Ceremony actions (issue, revoke, canary, verification licence) are also written to `licence_ceremony_audit`:
- it is append-only by trigger;
- it is hash-chained: each row's SHA-256 covers the previous row's hash;
- the chain is checked by the ceremony tooling (`server/src/licence-ceremony.ts`).

These protections apply to changes made through SQLite by the application or by an operator using SQL. They do **not**
protect against someone with write access to the database file or the machine:
- such a person can drop a trigger;
- they can rewrite a table;
- they can rebuild a hash chain from the point they changed.

The hash chain makes a change detectable only against a copy of the chain head kept elsewhere, for example in a
backup or a ceremony record.

The list's signature proves only that the holder of the signing key issued it. It does not prove that the database it
was generated from was complete.

## 4. After the upgrade and ceremony (founder checks, read-only)

1. `GET /api/v1/health`: `licenceKeyId` equals the ceremony's kid.
2. `GET /api/public/v1/licences/keys`: one `current` key with that kid. Its fingerprint, computed independently,
   equals the ceremony record.
3. `GET /api/public/v1/licences/revocations`: 200, `kid` as above, signature verifies with that key. `revoked`
   matches the revocations made so far (for example the revoked ceremony canary).
4. A second fetch shows a later `issued_at`.
5. Response headers as in §2 (E-8).
