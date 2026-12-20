# LC-F27: non-commercial verification licence (proposal for founder and Legal Centre review)

Status: **built on a branch, off by default, not deployed, not used.** Nothing here authorises issuing it in
production. Issuing it needs the founder's approval and the production signing key, which exists only after the key
ceremony (docs/LICENCE-KEY-CEREMONY.md §2).

## Why

The draft pre-order terms (§7.2) expect HCG to have shown, before the first paying buyer is due, that a licensed
download and production licensing actually work. HCG may not buy its own product to do this. This path gives HCG one
production licence for `hcg-lifeos`, outside commerce, to install on an HCG-controlled Mac.

## What it is

| | Verification licence |
| --- | --- |
| Product | `hcg-lifeos` only (an allow-list in code), and it must be a catalogue product on that server |
| Edition | none (`ed: null`) |
| Entitlement keys | none: no `ent`, so no Founding status |
| Purchase reference | `pref: "HCG-VERIFICATION"`; no purchase time (`pat`) |
| Id | `lic_hcgverify…` (enforced by a database `CHECK`) |
| Expiry | none (`exp: null`), so its revoked state stays checkable; it records a revoke-by time (1–168 hours, default 72) |
| Updates | `same-major`, major 1: the narrowest terms a 1.0 build accepts; no promise of later major versions |
| Mode | `live` on a production server; a test key is refused. A test-mode Store can only issue `test` licences, which production builds refuse |
| Signer | the Store's configured production key, the same one that signs customer licences |

LifeOS 1.0 accepts any authentic, unrevoked `hcg-lifeos` production licence and refuses test-mode licences and the
`canary.` namespace, so this licence activates LifeOS 1.0 until it is revoked.

## Locks

- **Off by default.** `HCG_STORE_VERIFICATION_LICENCE=authorized`; outside test mode the server also refuses to start
  without `HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved` and a configured signing key. Enable it for the
  verification only, then remove it.
- **Operator command over SSH only.** No HTTP route. `licence-canary issue-verification` (server/src/licence-canary-cli.ts).
- **Who and why, every time.** Reason, who authorised it and who ran it (3–300 characters each) are required, stored
  on the record, and written to the hash-chained `licence_ceremony_audit`.
- **One at a time.** A second is refused until the first is revoked. Passing the revoke-by time does not free the slot;
  the record then shows `overdue-for-revocation`.
- **Never commerce.** No order, order event, payment request, payment receipt, licence row, Store entitlement,
  central grant, download grant or customer record is created. Tested against every commercial table.
- **Kept.** `verification_licences` refuses deletes; a row can be updated only to revoke it, once.

## Procedure (after the key ceremony, with the founder's approval)

1. Set `HCG_STORE_VERIFICATION_LICENCE=authorized` and `HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved`.
2. Over SSH: `node server-dist/licence-canary.mjs issue-verification --product hcg-lifeos --revoke-within-hours 72`
   with `--reason-b64`, `--authorised-by-b64`, `--performed-by-b64`. The token is printed **once**; install it on the
   HCG-controlled Mac. Never paste it into evidence.
3. Record LifeOS's result (accepted, licence details shown).
4. `revoke-verification --id lic_hcgverify…` with the reason and names.
5. Confirm the id is in `/api/public/v1/licences/revocations` and that LifeOS, after refreshing the list, answers
   `revoked`.
6. `verification-record --id …` gives the sanitized evidence record (`hcg.store.verification-licence-record/1`): what
   the licence carries, the SHA-256 of the token, state, who authorised and ran it, `grants` all false, the audit
   entries and the chain check. It never contains the token, signature or key.
7. Remove both settings.

## The gap: a licence is not a licensed download

The Store releases a protected download only to a **paid order** or a **central grant** from HCG Connect. This
licence is neither, by design, so it **does not unlock any Store download**. It proves production licensing (key,
signature, product check, revocation), not the download path. The LifeOS build used for the check has to come from
HCG's own release channel.

If §7.2 requires the Store's download path to be exercised too, these are the options for Legal Centre and the founder.
None is built.

| Option | What it proves | What it needs |
| --- | --- | --- |
| A. Reword §7.2 to "production licensing verified", with the download path covered by the release qualification | Licensing end to end | Legal Centre wording only |
| B. A central, non-commercial HCG Connect grant to an HCG staff account | The Store's real protected-download path | A central HCG policy decision (outside the Store), the release approved in Ship to Store, and protected downloads enabled in production, each under its own gate |
| C. A Store-side download grant tied to the verification licence | The download path, Store-side | New code. It would be a new way to grant access outside a paid order or central grant, which the Store's rules forbid, so it needs explicit founder approval |

Recommendation: **A**, or **B** if Legal Centre requires the download path. **C** weakens an existing safeguard.

## Timing

- Earliest issue: after the key ceremony (target 31 Jan), on a deployed server with the production key.
- Revoke within the recorded window (default 72 hours), and in any case before the first paying buyer is due.

## Tests

`server/test/verification-licence.test.ts` (6 tests, rehearsal keys only):
- configuration: off by default; production needs the approval and the key; a `test-` key is refused outside test mode;
- issue: verifies for `hcg-lifeos` with `acceptTest: false`; no `ent`, `pat` or edition; `wrong_product` for any other product;
- no rows in any commercial table before or after issuing and revoking;
- one at a time, also when overdue; revocation is in the signed list and its signature verifies; a verifier with the
  list answers `revoked`;
- refused without the switch, any name, an allowed catalogue product, a production signer in live mode, or a revoke-by of 1–168 hours;
- database: no delete, no un-revoke, no edit; `CHECK` on the id prefix and on the `canary.` namespace;
- no HTTP route; the CLI refuses when unauthorised and never prints a key.
