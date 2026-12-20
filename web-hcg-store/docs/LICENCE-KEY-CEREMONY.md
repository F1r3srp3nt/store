# Licence-signing key ceremony (F-17): proposal

Status: **D1 architecture approved by the founder (16 Dec 2026) for tooling development and qualification only.**
Tooling built and qualified with test keys only. No production key has been generated, provisioned or installed, no
production licence or canary issued, and nothing deployed. Actual production key generation and provisioning need
the founder's separate approval and participation (§2), after the access preconditions in §1.2 are met.

**The approved custody architecture (D1):**
1. **Storage:** founder-controlled encrypted removable storage.
2. **Generation:** the current and next signing keys are generated offline.
3. **Recovery copies:** protected, encrypted copies of both keys on two separate media; the passphrase is kept apart
   from them.
4. **Signer:** only the current private key is provisioned to the authorised production signer (the Fly secret).
5. **Next key:** the next private key stays offline.
6. **Publication:** only public verification keys are published (`current`, `next`, `retired`).
7. **Data volume:** no private key on the routinely snapshotted Store data volume (`/data`). Coordinated with LifeOS (which pins the keys) and HCG
Connect (operator identity), see §9.

Tooling (this branch):
- **`server/src/licence-ceremony.ts`:** key generation, key-set check, the restricted canary, and the hash-chained
  ceremony audit.
- **`npm run licence:keys`** (`server/src/licence-keys-cli.ts`): runs offline, with no database and no network.
  Commands `generate`, `public-entry`, `check`.
- **`npm run licence:canary`** (`server/src/licence-canary-cli.ts`): runs on the server. Commands `issue`, `revoke`,
  `list`, `record-keys`, `verify-audit`.
- **Server:** the key can come from a platform secret (`HCG_STORE_LICENSE_SIGNING_KEY`), and is removed from the
  process environment after start. Public keys and the revocation list are published whenever a key is configured,
  even with guest commerce off.
- **Migration 25:** tables `licence_canaries` and `licence_ceremony_audit`.
- **`npm run check:repo-secrets`** (`scripts/check-repo-secrets.mjs`, part of `npm run check`): fails if any tracked
  or staged file holds a private key (PEM, encrypted PEM, a JWK with `d`) or has a key-like file name. `.gitignore`
  keeps `*.pem`, `*.key`, `secret.env` and `licence-keys/` out of `git add`.
- **Tests (§8):**
  - `server/test/licence-ceremony.test.ts`, 8 tests;
  - `server/test/licence-key-custody.test.ts`, 9 tests (leak guards, rotation, recovery, loss and compromise);
  - `server/test/licence-canary-qualification.test.ts`, 8 tests (D16).

## 1. Where the private key lives (protected secret storage)

| Option | On the data volume / in snapshots? | Who can read it | Recommendation |
| --- | --- | --- | --- |
| **A. Fly secret** `HCG_STORE_LICENSE_SIGNING_KEY` (PEM) | **No.** Fly stores secrets encrypted in a vault; API servers can only encrypt; the host's agent decrypts and injects them as environment variables at boot ([docs.fly.io/apps/secrets](https://docs.fly.io/apps/secrets)) | Nobody can read the plain value back through Fly. **Anyone with deploy access can deploy code that reads it.** The Store removes it from `process.env` after start | **Recommended** |
| B. File on `/data` (`HCG_STORE_LICENSE_SIGNING_KEY_FILE`) | **Yes**, in Fly's daily volume snapshots (encrypted at rest; this app keeps them 14 days, `snapshot_retention = 14` in `fly.toml`, Fly's default being 5; [docs.fly.io/volumes/snapshots](https://docs.fly.io/volumes/snapshots)). Not in the Store's own backup sets, which contain the database and `/data/artifacts` only | Anyone with SSH access to the Machine | Not recommended |
| C. External KMS/HSM signing (key never leaves the HSM) | No | The KMS's own access policy | Strongest. Needs a signing integration that is not built. Consider for a later rotation |

With option A, the deploy token and Fly organisation membership **are** access to the signing key. Restrict both: an
app-scoped deploy token, and the founder as the only organisation member able to deploy.

**SSH reads the running key, whatever the storage.** Fly gives the secret to the Machine's first process; it stays in
`/proc/1/environ` for the Machine's lifetime. The Store's operator helper (`server/src/with-machine-env.ts`) reads it
there for `fly ssh console` commands, and that is how `licence-canary` gets the key. Removing the variable from the
server's own `process.env` only keeps it away from child processes. Therefore:
- Fly organisation membership should be **founder-only**.
- The repository secret `FLY_API_TOKEN` used by the deploy workflow can open SSH sessions too. Anyone who can run that
  workflow (repository write access) can therefore read the key. Keep repository write access founder-only, or give
  the workflow a token that cannot SSH (Fly's deploy-scoped tokens; to be confirmed with Fly before the ceremony).

### 1.1 What Fly secret storage does not protect against

Fly secrets keep the key off the data volume, out of snapshots and out of the repository. They do **not** keep it
from anyone who can run code on the Machine or deploy to the app:

| Limitation | What it means here | Qualified by |
| --- | --- | --- |
| **Runtime access** | The decrypted value is in the Machine's environment for its whole life: `/proc/1/environ`, readable by root on the Machine. Removing it from the server's `process.env` keeps it from child processes only | `licence-key-custody.test.ts` (logs test) shows `/proc/<pid>/environ` still holds it after the server dropped it |
| **SSH and console access** | `fly ssh console`, `fly ssh sftp` and `fly machine exec` run as root on the Machine and can read the key. Any token that can open SSH (organisation tokens; app deploy tokens, to be confirmed with Fly) is access to the key | Documented; the canary operator helper reads it the same way |
| **Deployment privileges** | Anyone who can deploy can ship code that reads and sends the key. A deploy token, organisation membership and the GitHub `production` environment are therefore all key access | Access review (§1.2) |
| **Organisation administrators** | Fly organisation admins can create tokens, add members and change secrets | Membership is founder-only (LifeOS's finding, to be confirmed by the founder) |
| **No read-back, no audit of reads** | `fly secrets list` shows names and digests only, so nobody can export the value through the API. But Fly does not record who read it on the Machine | The ceremony audit records fingerprints and installation; reads are not observable |
| **Memory and crash data** | The key is in the server's memory; a heap or core dump would contain it | The server writes no dumps; do not enable them |
| **Logs** | Fly ships stdout and stderr to its log service. The Store never prints the key: not at start, not in a configuration error, not in any response | `licence-key-custody.test.ts` (logs test) |
| **Staged secrets** | `fly secrets import --stage` takes effect at the next deploy. Until then the old value (or none) runs | Smoke check: `/api/v1/health` `licenceKeyId` |

A KMS or HSM signer (option C) would remove runtime access to the raw key. It is not built; consider it for a later
rotation.

### 1.2 Access review (16 Dec 2026) and preconditions for provisioning

**Observed by HCG Store (read-only, through this session's GitHub access):**
- `main` has **no branch protection** and the repository has **no rulesets**. Anyone with write access can push to
  `main`.
- Two manual workflows hold `FLY_API_TOKEN` and run in the `production` environment:
  - `deploy-fly.yml`, whose operator modes open SSH sessions on the Machine;
  - `verify-macos-signing.yml`.
- Both install flyctl with `superfly/flyctl-actions/setup-flyctl@master`, an **unpinned** third-party action that
  runs with the token in its environment.
- `deploy-fly.yml` notes that a repository-level `FLY_API_TOKEN` may exist next to the environment secret. A
  repository-level secret is available to **any** workflow on any branch, without the environment's protections.
- `workflow_dispatch` runs the workflow file **from the branch chosen in the Run dialog**. Unless the `production`
  environment allows only `main`, a changed workflow on any pushed branch receives the token. That includes branches
  pushed by automation such as Claude sessions.
- Not readable through this session (the proxy refuses these paths): collaborators, environment protection rules,
  secret names, deploy keys, webhooks. **The founder checks these.**

**Reported by LifeOS (16 Dec 2026; data, not verified by HCG Store):**
- The Fly organisation `personal` has 1 member, the founder.
- 5 active app deploy tokens named "flyctl deploy token", expiring 26 Dec 2026.
- An organisation-scoped token "hcg-store github actions", valid until 17 Nov 2027.

**Preconditions before the production key is provisioned** (founder actions; none can be done from here):
The full procedure, with the credential inventory, consequences and undo steps, is in
[PRODUCTION-ACCESS-HARDENING.md](PRODUCTION-ACCESS-HARDENING.md). The list below summarises it.
1. **GitHub collaborators:** repository write and admin access founder-only, or reviewed by name.
2. **`production` environment:**
   - deployment branches limited to `main`;
   - the founder as required reviewer;
   - "prevent self-review" off, so the founder can approve their own run.
3. **Branch protection on `main`:** pull requests required, no force pushes, no deletions.
4. **Repository-level secrets:** delete any repository-level `FLY_API_TOKEN`; keep it only as a `production`
   environment secret.
5. **Replace the organisation-scoped token:**
   - use an app-scoped deploy token for `hcg-store` with a short expiry (`fly tokens create deploy -a hcg-store -x 720h`);
   - revoke "hcg-store github actions" and the unused "flyctl deploy token" entries (`fly tokens list`,
     `fly tokens revoke`).
   - The first-run app creation that needed an organisation token is done.
6. **Pin flyctl:** pin `setup-flyctl` to a full commit SHA in both workflows. The founder looks up the SHA in
   `superfly/flyctl-actions`; this repository change is prepared on request.
7. **Fly organisation:** membership and admins founder-only (`fly orgs show personal`); no other app in the
   organisation that holds tokens with SSH.
8. **Record:** the review result, with date and who checked, in the ceremony's paper record.

### 1.4 LifeOS's custody proposal (16 Dec 2026), assessed

| Step | LifeOS proposal | Store answer |
| --- | --- | --- |
| (a) | Generate both pairs offline on the founder's Mac, inside an encrypted disk image on a removable drive; only public JWKs printed | **Agreed.** Point `--private-out` and `--backup-out` into the mounted image (§2). The CLI writes private material only to those files (mode 0400, never overwriting) and prints only `kid`, fingerprint, public JWK and the `next` entry. Tested: `server/test/licence-ceremony.test.ts` checks the output has no PEM and no `d` |
| (b) | `fly secrets import --stage` with a multi-line value | **Works.** The server takes the PEM with real line breaks or with literal `\n` (both tested). Import reads stdin, so the key never appears on a command line: `fly secrets import --stage --app hcg-store < secret.env`, where `secret.env` sits in the encrypted image and holds `HCG_STORE_LICENSE_SIGNING_KEY="""…PEM…"""`. `--stage` applies it at the next deploy. Confirm the multi-line quoting with `fly secrets import --help` on the Mac first, and rehearse it with a `test-` key on a throwaway app. `HCG_STORE_LICENSE_KEY_ID` is not secret: it goes in `fly.toml` |
| (c) | At start-up, copy the secret to a 0400 file outside `/data` (e.g. `/run`) and use `HCG_STORE_LICENSE_SIGNING_KEY_FILE` | **Not needed, and it adds no protection.** The server reads the env value directly and drops it from its own environment after start. A copy under `/run` would be outside `/data`, so outside volume snapshots and the Store's backup sets (database and `/data/artifacts` only). But the secret stays in `/proc/1/environ` anyway, so a file copy would only be a second place to leak from. The two sources are mutually exclusive in config (both set: refused) |
| (d) | `next` stays only in the encrypted image, listed as `next` in `HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE` | **Agreed.** The verification-keys file holds public keys only (config refuses a private key or a second `next`). Ship it in the image (e.g. `server/data/licence-verification-keys.json`, reviewed in the commit) rather than on `/data`, so it is versioned with the deploy |

## 2. Ceremony procedure (production; needs explicit founder approval)

Participants: the founder (authorises and performs), and optionally a witness. Use the founder's Mac, offline (network
off) for steps 1–4.

1. **Prepare.** A clean checkout of the approved commit, `npm ci`, network off. Two encrypted removable media for the
   offline backup copies.
   **Keep the passphrase out of shell history.** Never type it on a command line (`VAR=secret npm …` is saved in the
   history). Read it without echo into the environment once per session, and clear it at the end:
   ```bash
   read -rs HCG_LICENCE_BACKUP_PASSPHRASE && export HCG_LICENCE_BACKUP_PASSPHRASE
   ```
   ```bash
   unset HCG_LICENCE_BACKUP_PASSPHRASE
   ```
   The key CLI takes only file names as arguments and refuses a passphrase shorter than 16 characters. Never `cat` a
   private key file, and never paste a key into a terminal, chat, ticket or commit.
2. **Generate the current key**, with its encrypted recovery copy:
   `HCG_STORE_LICENCE_CEREMONY=founder-approved npm run licence:keys -- generate --kid hcg-store-lic-2027-1 --private-out /Volumes/LIC-CEREMONY/lic-1.pem --backup-out /Volumes/OFFLINE-A/lic-1.enc.pem --production-ceremony`, with
   `/Volumes/LIC-CEREMONY` the mounted encrypted disk image on the removable drive.
   - The private key is written once, mode 0400, never overwriting a file.
   - Only public material is printed: the JWK and a fingerprint. Read the fingerprint aloud and write it down.
3. **Generate the next key**, with an encrypted backup only:
   `HCG_STORE_LICENCE_CEREMONY=founder-approved npm run licence:keys -- generate --kid hcg-store-lic-2027-2 --status next --private-out /Volumes/OFFLINE-A/lic-2.pem --backup-out /Volumes/OFFLINE-B/lic-2.enc.pem --production-ceremony`.
   - Store the passphrase separately from both media (for example in a password manager and on a sealed paper copy).
   - The printed `verificationEntry` is the `next` entry.
4. **Second recovery copies.** Copy `lic-1.enc.pem` and `lic-2.enc.pem` onto the second medium (OFFLINE-B and
   OFFLINE-A respectively), so each key has encrypted copies on two media. Check each copy:
   `npm run licence:keys -- public-entry --private <copy> --kid <kid> --status retired`. It prints the fingerprint,
   which must match the one written down.
5. **Check the set:**
   `npm run licence:keys -- check --kid hcg-store-lic-2027-1 --private ./lic-1.pem --verification-keys ./verification-keys.json`.
   It expects exactly one `next`, no duplicates, no private material, and no `test-` key.
6. **Install** (network on):
   - `fly secrets import --stage --app hcg-store < /Volumes/LIC-CEREMONY/secret.env` (the PEM in a triple-quoted
     multi-line value; stdin, so never on a command line). `HCG_STORE_LICENSE_KEY_ID = "hcg-store-lic-2027-1"` goes in
     `fly.toml`.
   - **The variable name is `HCG_STORE_LICENSE_SIGNING_KEY`.** LifeOS's own ceremony helper writes
     `HCG_STORE_LICENSE_SIGNING_KEY_PEM`, which the Store does not read: the server would start without a key, and
     `/api/v1/health` would show `licenceKeyId: null`. Use the Store's name.
   - Only the **current** key is imported. The next key's private file never leaves the offline media.
   - Ship `verification-keys.json` (public keys only) with the deploy, and point `HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE`
     at it.
   - Then eject the image. The plain `lic-1.pem` and `secret.env` exist only inside it; delete them from the image
     once the encrypted copies are verified. Only the Fly secret and the encrypted offline copies remain.
7. **Record:** `licence-canary record-keys` on the server writes both fingerprints to the ceremony audit, with who
   authorised and who performed the step.
8. **Publish and pin:**
   - `GET /api/public/v1/licences/keys` serves `current` and `next`.
   - Compare both fingerprints with the ones written down.
   - LifeOS embeds both public keys (§9).
9. **Canary** (§5), then revoke it.
10. **Close:** `licence-canary verify-audit`. Sign the paper record.

## 3. Rotation (rehearsed with test keys)

1. The `next` key is already published and pinned by apps.
2. In an offline ceremony like §2, generate `-3` as the new `next`, and check the planned set with `check`
   (`-2` current from its encrypted copy, `-1` retired, `-3` next).
3. Ship app updates that embed `-3`, and wait until they are out.
4. Switch the signer to `-2`:
   - decrypt its recovery copy inside the encrypted image;
   - import it as the Fly secret (§2 step 6), with `HCG_STORE_LICENSE_KEY_ID` set to `-2`;
   - move `-1` to `retired` and add `-3` as `next` in the verification keys.
5. Deploy; check `/api/public/v1/licences/keys` and the fingerprints; `record-keys`.
6. Licences signed by `-1` stay valid. Re-issue only when a key is compromised (hcg-license-v1, Re-issue).

`licence-key-custody.test.ts` rehearses this end to end:
- `-2` is recovered from its encrypted backup and passes the planned-set check.
- A server running on it publishes current `-2`, retired `-1` and next `-3`.
- An app that shipped at launch accepts the old licence, the new licence and the new revocation list, without an
  update.
- An app that never shipped `-2` refuses everything `-2` signs (`unknown_key`). This is why `next` ships before
  promotion.

### 3.1 Loss and compromise: consequences (each rehearsed with test keys)

| Event | Licences already issued | New licences and revocation lists | Recovery |
| --- | --- | --- | --- |
| **Current lost** (signer and its recovery copies) | Keep verifying: apps verify with the public key, which stays published as `retired` | Stop until next is promoted | Promote next from its recovery copy (§3); no customer impact if apps shipped next |
| **Next lost** (all copies) | Unaffected | Unaffected (current keeps signing) | Generate a new next; apps must ship it before any rotation. Until then there is no prepared successor |
| **Both lost** | Keep verifying (public keys) | **Impossible with a trusted key** until a new key ships in an app update; customers on old builds cannot receive new licences, and revocation lists cannot be signed | New ceremony; app updates; re-issue only as needed |
| **Current compromised** | A thief can sign licences of their choice that apps still trusting the key accept; revocation does not help, because the thief picks new licence ids | Signer switches to next at once | §4: remove the key (never mark it), re-issue genuine licences under next with the same `lic`, `pref` and `pat`, and ship app updates. Offline apps keep trusting the old key; tell customers honestly |
| **Next compromised** (before promotion) | Unaffected | Apps that shipped the key accept forgeries signed with it | Replace next with a new key in the published list; ship app updates without the compromised key; current keeps signing |

## 4. Compromise response

1. **Remove** the compromised key from the published key list. It is removed, not marked (hcg-license-v1).
2. **Switch the signer** to `next` at once: the Fly secret from the offline backup. Generate a new `next`.
3. **Re-issue** affected licences with the new key (`reissueLicense`: same `lic`, `pref`, `pat`, `ent`) and notify
   customers.
4. **Ship app updates** that drop the compromised key. Apps that never go online keep trusting it; state this
   honestly to customers.
5. **Rotate access:** revoke deploy tokens, review Fly organisation members, and repeat the access review (§1.2).
6. **Record** each step in the ceremony audit and in an incident note.

## 5. The restricted canary

Purpose: prove, with the real key, that an application refuses a correctly signed licence for another product. It
is not a way to sell, grant or test commercial access. It is enforced in code (`issueCanary`) and in the database:
- **Authorised context only.** It is off unless `HCG_STORE_LICENCE_CANARY=authorized`; in production it also needs
  `HCG_STORE_LICENCE_CANARY_APPROVED=founder-approved` (the config refuses otherwise). Enable it for the ceremony
  only, then remove it.
- **Operator command on the server only.** There is no HTTP route.
- **Reserved namespace:** the product must be `canary.<name>`, enforced also by a database `CHECK`. It is refused if
  it matches any catalogue product id, slug or central ID, or any offer's product.
- **Grants nothing:** no `ent`, no `pat`, `pref: "CANARY"`, an expiry between 60 seconds and 24 hours, at most one
  active canary, and `live` mode only with a production signer.
- **Revoked into the public revocation list.** The record can only be revoked, once; it is never deleted or edited.
- **Audited:** every issue and revocation is in the hash-chained `licence_ceremony_audit`, with who authorised it,
  who performed it, and why.

Ceremony use:
1. `licence-canary issue --product canary.lifeos-ceremony --ttl-hours 1` with the reason and names (base64).
2. Paste the token into LifeOS. LifeOS must answer "another product" **after** the signature verifies
   (`wrong_product`, not `bad_signature` or `unknown_key`).
3. `licence-canary revoke --id …`.
4. Confirm the id appears in `/api/public/v1/licences/revocations`.
5. LifeOS's `ProductionCanaryTests` with `LIFEOS_CANARY_EXPECT_REVOKED=1` then expects `revoked`. The shared contract
   (`docs/contracts/hcg-license-v1.md` 1.0.0, "Verification order") checks revocation right after the signature and
   test-key checks, before time, product and edition. So every app answers `revoked` for a revoked licence, also after it
   expires. Running the test before expiry (1 hour by default) is still recommended, so the list is fresh.

6. `licence-canary record --id …` prints the **sanitized audit record**: format `hcg.store.licence-canary-record/1`,
   with key id, product, state, times and the SHA-256 of the token. It never contains the token or its signature,
   and lists `grants` (no purchase, no payment, no entitlements, not Founder, not Founding Player) and the
   hash-chained audit entries. The token is printed once, at `issue`; only its SHA-256 is stored in the audit.

**D16 qualification (test keys, `server/test/licence-canary-qualification.test.ts`, 8 tests):**
- **Production architecture.** The canary is signed by the configured signer and verifies with the key from
  `/api/public/v1/licences/keys`, as an app pins it.
- **Signature accepted independently of entitlement.** With the signature valid, LifeOS (`hcg-lifeos`, every edition
  and none) answers `wrong_product`.
- **Never commerce.** Issuing and revoking create no order, order event, Store entitlement, licence, payment request,
  payment receipt, purchase or checkout session.
- **Identifiable.** `lic_canary…` id, `pref: "CANARY"`, product `canary.…`, no `ent`, no `pat`.
- **Revocable through the authoritative list.** After revocation the id is in the signed revocation list, and its
  signature verifies with the pinned key. A verifier with that list answers `revoked`, for LifeOS too and also after
  expiry. Without the list, LifeOS answers `wrong_product`: it never activates.
- **Sanitized record.** No token, signature or PEM; the audit holds issue and revocation.
- **Never sellable.** The `canary.` namespace cannot be a catalogue, offer or draft product id (those are
  dot-free kebab-case).
- **CLI end to end:** `issue`, `record`, `revoke`, `record`, `list`.

The production canary needs the founder's separate approval (`docs/FOUNDER-APPROVAL-CHECKLIST.md`, stage 7).

The canary product id is `canary.<name>`, not `hcg-canary`: the `canary.` prefix is the reserved namespace the
database enforces. `canary.lifeos-ceremony` is in no catalogue, so LifeOS reports it as "another HCG product".

### 5.1 LC-F27 verification licence

A second, separate operator path issues one **non-commercial production licence for `hcg-lifeos`** to an
HCG-controlled Mac (no edition, no `ent`, `pref: "HCG-VERIFICATION"`, no expiry, revoked after verification). It has
its own switch (`HCG_STORE_VERIFICATION_LICENCE=authorized`, plus `HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved`
in production), its own append-only table (`verification_licences`), the same audit chain, and the same revocation
list. It needs the production key, so it comes after this ceremony. It unlocks no Store download. Details, procedure
and the open question for Legal Centre: `docs/LC-F27-VERIFICATION-LICENCE.md`.

## 6. Operator authorisation

- Every operator command records `authorisedBy`, `performedBy` and `reason` (3–300 characters each). The ceremony
  audit is append-only and hash-chained; `verify-audit` re-computes the chain.
- Running the commands needs Fly SSH access to the Machine. Production key generation needs
  `HCG_STORE_LICENCE_CEREMONY=founder-approved` **and** `--production-ceremony`.
- Proposed (needs approval because it changes the production workflow): add `licence-canary` as an operator mode of
  the deploy workflow, like `release-exception`. That would give each step a public Actions log without account IDs.

## 7. Audit records

| Record | Where |
| --- | --- |
| Key fingerprints installed (current, next), with authoriser and performer | `licence_ceremony_audit` (`keys.installed`) |
| Canary issued / revoked | `licence_ceremony_audit` (`canary.issued` / `canary.revoked`) and `licence_canaries` |
| LC-F27 verification licence issued / revoked | `licence_ceremony_audit` (`verification-licence.issued` / `verification-licence.revoked`) and `verification_licences` |
| Paper record: date, participants, fingerprints, media serial numbers, where the passphrase is kept | Founder's records; not in this public repository |

## 8. Qualification with test keys (done)

`server/test/licence-key-custody.test.ts` (D1) covers where key material must never appear:
- **Logs.** A server started with the key prints no key material, whether it starts or stops at a configuration
  error. Its health, keys and revocation responses contain the public key only. Every form of the key is checked:
  the PEM, its base64 lines, and the raw scalar `d` as base64url, hex and base64.
- **Shell history and terminal.** The key CLI takes the passphrase from the environment only and prints neither the
  key nor the passphrase in `generate`, `check` or `public-entry`. It refuses a passphrase shorter than 16
  characters. An encrypted copy cannot be read without the right passphrase.
- **Evidence.** The ceremony audit and the key-installation records hold fingerprints and public keys only.
- **Commits.** The repository check finds a key:
  - as a PEM block, as an encrypted PEM or as a JWK with `d`;
  - pasted into a document;
  - by a key-like file name.
  It allows public key documents and mere mentions, and never prints the key. `.gitignore` excludes key files.
- **Customer applications.** The key document, revocation list and licences are public only. The bundle check refuses
  a build containing a private key.
- **Rotation and recovery:** §3 and §3.1, including the consequences of losing or compromising either key.

`server/test/licence-canary-qualification.test.ts` (D16) covers the canary, §5.

`server/test/licence-ceremony.test.ts` covers:
- generation and fingerprints;
- production key ids refused without both authorisations;
- the 0400 file, which is never overwritten, and the encrypted backup recovering the same key;
- key-set checks (one `next`, duplicates, private material, a test key beside a production signer);
- the key from a platform secret, not both sources, and no encrypted key;
- canary configuration defaults;
- a canary refused as `wrong_product` after the signature verifies, then revoked into the public list;
- one at a time, the reserved namespace, real products refused, the 24-hour maximum, names required, and live mode
  needing a production signer;
- append-only and revoke-only triggers;
- keys published with guest commerce off;
- the key-installation record and the audit chain.

## 9. Coordination

- **LifeOS:** its ceremony helper must write `HCG_STORE_LICENSE_SIGNING_KEY` (not `…_PEM`), §2 step 6. It pins
  `current` and `next` from `/api/public/v1/licences/keys` at build time, and accepts no `test-` key
  in production builds. It runs the canary check in §5 and reports `wrong_product`. Its proposal (current + next in
  one ceremony, a canary for a non-sellable id, then revoke) matches this plan.
- **HCG Connect:** operator identity for the ceremony is the founder's HCG account. Fly access itself is not an HCG
  Connect permission. The Store asks HCG to record no new central permission for this; if HCG wants one (for example
  `store.licence.ceremony`), that is a central policy decision for the founder.
