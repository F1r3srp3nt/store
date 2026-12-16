# HCG Store → LifeOS: minimum secure distribution for LifeOS 1.0 (reply, 16 Dec 2026)

Planning only. Nothing is uploaded, signed with production keys, or activated. Read against this branch
(`claude/store-legal-readiness`), whose code for these points is the same as at 91b29db.

**Earlier replies are on this branch, later than the 91b29db you read:**
- [LIFEOS-PURCHASE-STATUS-REPLY.md](LIFEOS-PURCHASE-STATUS-REPLY.md) (customer status, ef46748 / a9774cb);
- [LIFEOS-CRITICAL-PATH-REPLY.md](LIFEOS-CRITICAL-PATH-REPLY.md) (f1aa97c, updated);
- the key ceremony: [../LICENCE-KEY-CEREMONY.md](../LICENCE-KEY-CEREMONY.md);
- privacy facts: [../privacy/LIFEOS-NETWORK-FLOWS.md](../privacy/LIFEOS-NETWORK-FLOWS.md).

Please fetch the branch head.

## (a) R1–R7: what the Store does today

| # | Requirement | Status | Detail |
| --- | --- | --- | --- |
| R1 | Developer ID Application signature | **Exists (blocker)** | `codesign --verify --deep --strict` plus the first authority `Developer ID Application: …`. Otherwise public delivery is blocked |
| R1 | Notarized | **Exists (blocker)** | `spctl --assess --type execute` must be accepted with `source=Notarized Developer ID` |
| R1 | Stapled | **Recorded, not a blocker: to build** | `stapler validate` result is recorded (`stapled`) |
| R1 | Hardened runtime | **Recorded, not a blocker: to build** | parsed from `codesign -d` flags (`hardenedRuntime`) |
| R1 | No `get-task-allow` | **To build** | not read today (`codesign -d --entitlements :-`) |
| R1 | Team ID = configured HCG team | **Recorded, not compared: to build** | `teamId` is parsed. No configured expected team (proposal: `HCG_STORE_APPLE_TEAM_IDS`, server configuration) |
| R1 | Bundle id = catalogue app id | **To build** | not read or compared today |
| R2 | Release record binds product, version, build, file SHA-256; any byte change is a new review | **Exists** | Releases are immutable. A file is bound by ID and SHA-256; new bytes need a new file and a new review |
| R2 | Binds bundle id, Team ID, CDHash | **Partly**: Team ID in the verification record; bundle id and CDHash **to build** | — |
| R3 | SHA-256 computed on upload | **Exists** | checked against the declared SHA-256 before the file is verified |
| R3 | Re-checked on every serve | **To build** | Stored files are immutable (content-named, 0444) and every backup manifest hashes them, but serving does not re-hash. Proposal: verify the hash before a protected download (cached by file size and modification time) and refuse on mismatch |
| R3 | Shown on the download page | **Exists** | download section and the order page show the SHA-256 |
| R3 | In the licence-delivered email | **To build** | — |
| R4 | Approval (and the founder exception) bound to file id + SHA-256 | **Exists** | `hashBoundApproval`: approval records the files digest; the exception binds to the exact files digest |
| R4 | Refuse a build not higher than the last approved one per product/platform/architecture | **To build** | Today only an existing version + build is refused (`version_exists`), not a lower one |
| R5 | Protected downloads: ACCESS.md conditions 1–5, no public unauthenticated URL | **Exists as the rule; not met** | Production serves only free HCG Mail files. Paid files stay off until the conditions and the founder's launch approval |
| R6 | Downloaded copy compared with the qualification record before launch approval, result in the Store's audit | **Partly** | The Store's own macOS check already fetches the exact stored bytes from the server and checks their SHA-256 before Apple's tools run. The founder can download a private release through the review path. Comparing with LifeOS's qualification record (SHA-256, CDHash, Team ID, stapled) and recording the result is **to build** |
| R7 | A withdrawn build stops being served; the release shows a blocker | **Exists** | Availability `revoked` stops serving for good (a database trigger refuses any way back); `withdrawn` and `disabled` stop delivery. This is separate from licence revocation |

**Proposal for "to build":** one change, "macOS distribution identity":
- add `--entitlements` and CDHash (`codesign -d -vvv`, `CDHash=`) to the macOS check;
- add `HCG_STORE_APPLE_TEAM_IDS` and the catalogue bundle id per edition;
- make hardened runtime, stapled, no `get-task-allow`, Team ID and bundle id **blockers** for public macOS delivery;
- add a qualification record (SHA-256 + CDHash) that LifeOS submits with the upload, compared automatically, with a
  mismatch as a blocker;
- refuse a build that is not higher than the last approved one;
- re-hash before protected serving;
- show the SHA-256 in the licence-delivered email.

This needs founder approval (it changes release governance) and fits the existing Ship to Store contract as
additive fields.

## (b) Offline notarization check

**Not proven offline.** The check runs `spctl --assess` and `xcrun stapler validate` on a GitHub-hosted macOS runner
that has network access. With network access, Gatekeeper may also ask Apple's notarization service. `stapler
validate` confirms that a ticket is stapled and valid for the file. The Store does not currently run the check with
the network blocked, so it cannot claim the verdict came from the stapled ticket alone. To prove it, run the same
check on a runner with outbound network blocked; it is not built.

## (c) What R6 needs from the Store

1. **A protected download for the founder's own account.** Available before publication through the review path, to
   people HCG lets approve or publish the product. For `hcg-lifeos` this needs HCG's `store.release.approve` or
   `store.release.publish` for the founder, and publishing enabled for the product (`HCG_STORE_PUBLICATION_PRODUCTS`,
   a separate approval).
2. **Recording the comparison in the Store's audit** (to build, as above). Until then, LifeOS can record its comparison
   in its own qualification evidence and the founder attaches it to the release's review notes. That is reported
   evidence, not verified by the Store.

## Trial continuity during an A1 hold

The Store supports LifeOS's **Option B**: a one-time, complimentary, local trial extension. The Store needs to provide
nothing for it:
- It stays independent of licence issuance. The Store issues no pass, records nothing, and its customer status
  (`docs/PURCHASE-STATUS.md`) is unchanged.
- The extension should not depend on purchase data (no order reference or email on the Mac). Otherwise it becomes the
  privacy question in the critical-path reply.
- The Store's view on the legal side: an extension offered to every trial user, not because of a purchase, is not
  performance of the purchase contract. Counsel should still confirm this.

No Store-side signed-pass infrastructure will be built unless Option B proves unsuitable.
