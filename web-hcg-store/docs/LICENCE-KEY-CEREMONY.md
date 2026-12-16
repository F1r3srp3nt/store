# Licence-signing key ceremony (F-17): proposal

Status: **proposal for founder review. Tooling built and qualified with test keys only.** No production key has been
generated, no production licence issued, and nothing deployed. Coordinated with LifeOS (which pins the keys) and HCG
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
- **Tests:** `server/test/licence-ceremony.test.ts`, 8 tests.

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

### LifeOS's custody proposal (16 Dec 2026), assessed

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
2. **Generate the current key:**
   `HCG_STORE_LICENCE_CEREMONY=founder-approved npm run licence:keys -- generate --kid hcg-store-lic-2027-1 --private-out /Volumes/LIC-CEREMONY/lic-1.pem --production-ceremony`, with
   `/Volumes/LIC-CEREMONY` the mounted encrypted disk image on the removable drive.
   - The private key is written once, mode 0400, never overwriting a file.
   - Only public material is printed: the JWK and a fingerprint. Read the fingerprint aloud and write it down.
3. **Generate the next key**, with an encrypted backup only:
   `HCG_LICENCE_BACKUP_PASSPHRASE=… HCG_STORE_LICENCE_CEREMONY=founder-approved npm run licence:keys -- generate --kid hcg-store-lic-2027-2 --status next --private-out /Volumes/OFFLINE-A/lic-2.pem --backup-out /Volumes/OFFLINE-B/lic-2.enc.pem --production-ceremony`.
   - Store the passphrase separately from both media (for example in a password manager and on a sealed paper copy).
   - The printed `verificationEntry` is the `next` entry.
4. **Back up the current key.** Make an encrypted copy (`openssl pkcs8 -topk8 -v2 aes-256-cbc -in lic-1.pem`) onto
   both offline media.
5. **Check the set:**
   `npm run licence:keys -- check --kid hcg-store-lic-2027-1 --private ./lic-1.pem --verification-keys ./verification-keys.json`.
   It expects exactly one `next`, no duplicates, no private material, and no `test-` key.
6. **Install** (network on):
   - `fly secrets import --stage --app hcg-store < /Volumes/LIC-CEREMONY/secret.env` (the PEM in a triple-quoted
     multi-line value; stdin, so never on a command line). `HCG_STORE_LICENSE_KEY_ID = "hcg-store-lic-2027-1"` goes in
     `fly.toml`.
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

## 3. Rotation

1. The `next` key is already published and pinned by apps.
2. Ship app updates that embed the key after it, as the new `next`.
3. Switch the signer to `-2`: Fly secret from the offline backup (decrypt it on the Mac and set it), and move `-1` to
   `retired` in the verification keys.
4. Generate `-3` as the new `next` in a ceremony like §2.
5. Licences signed by `-1` stay valid. Re-issue only when a key is compromised (hcg-license-v1, Re-issue).

## 4. Compromise response

1. **Remove** the compromised key from the published key list. It is removed, not marked (hcg-license-v1).
2. **Switch the signer** to `next` at once: the Fly secret from the offline backup. Generate a new `next`.
3. **Re-issue** affected licences with the new key (`reissueLicense`: same `lic`, `pref`, `pat`, `ent`) and notify
   customers.
4. **Ship app updates** that drop the compromised key. Apps that never go online keep trusting it; state this
   honestly to customers.
5. **Rotate access:** revoke deploy tokens and review Fly organisation members.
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
5. LifeOS's `ProductionCanaryTests` with `LIFEOS_CANARY_EXPECT_REVOKED=1` must run **before the canary expires**
   (it lives 1 hour by default, 24 hours at most). Otherwise an expiry check may answer first. Note the order in the
   Store's reference verifier (`verifyLicense`): `expired` and `wrong_product` are checked before `revoked`. LifeOS
   expects "revoked" for this canary, so its own order must put revocation first, or the test must check revocation-list
   membership directly.

The canary product id is `canary.<name>`, not `hcg-canary`: the `canary.` prefix is the reserved namespace the
database enforces. `canary.lifeos-ceremony` is in no catalogue, so LifeOS reports it as "another HCG product".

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
| Paper record: date, participants, fingerprints, media serial numbers, where the passphrase is kept | Founder's records; not in this public repository |

## 8. Qualification with test keys (done)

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

- **LifeOS:** pins `current` and `next` from `/api/public/v1/licences/keys` at build time, and accepts no `test-` key
  in production builds. It runs the canary check in §5 and reports `wrong_product`. Its proposal (current + next in
  one ceremony, a canary for a non-sellable id, then revoke) matches this plan.
- **HCG Connect:** operator identity for the ceremony is the founder's HCG account. Fly access itself is not an HCG
  Connect permission. The Store asks HCG to record no new central permission for this; if HCG wants one (for example
  `store.licence.ceremony`), that is a central policy decision for the founder.
