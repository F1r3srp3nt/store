# CR-004: HCG Store candidate for the joint Mac qualification

**Status (24 Dec 2026): CR-004 is locked as a technical qualification record (founder approval, 24 Dec 2026).**
- **Qualified implementation pair:** HCG Store `2a51118332211885fb95b285e830489b454f6659` with HCG Payments `7a7d01fc027739cf29ee145419a4bb8116fa81fd`. Both sides confirmed it (§3.7).
- **HCG Payments lock commit:** `f64167b442ec4b8fe7d73f2ae4e11bee910e7e71`, records only. A records-only follow-up, `b2428efa79f5e9c5c16ccacc74a9b0889f64b5da`, names it.
- **Store records:** this documentation commit and later ones are documentation only. The Store's application code is
  `2a51118`.
- **What the lock does not authorise:** a physical Mac session, a real Stripe Sandbox run, merge, deployment or
  commercial activation.
- **Still open:** C-1 to C-4 and the other release decisions (§5).

Earlier status (22 Dec 2026, kept): `22e8cc9` was the accepted integration baseline, and `2a51118` the proposed
successor checkpoint (`a038ebd` plus D-9, in its own commit). Nothing was locked. The pair was to be recorded only once
both sides confirmed it, after HCG Payments committed its P-CR4-1 step 6 change and the joint run passed on both sides'
real sources. Earlier still: `d7112041` lacked the release authority (`d243bb5`), so it was not locked
(`docs/FOUNDER-DECISION-REGISTER.md`, FD-CR004, FD-RW). `5f8202d` and `a038ebd` are kept with their evidence (§3.4,
§3.5).

| Item | Value |
| --- | --- |
| **Qualified pair (CR-004)** | **HCG Store `2a51118332211885fb95b285e830489b454f6659`** (`claude/store-release-authority`) with **HCG Payments `7a7d01fc027739cf29ee145419a4bb8116fa81fd`** (`claude/wonderful-wright-gh10pc`). Confirmed by both sides 23–24 Dec 2026 (§3.7) |
| **HCG Payments lock commit** | `f64167b442ec4b8fe7d73f2ae4e11bee910e7e71` (founder approval, 24 Dec 2026): records only. It pins Store `2a51118` and keeps CR-003 in history. Records-only follow-up: `b2428efa79f5e9c5c16ccacc74a9b0889f64b5da` names it as CR-004's HCG Payments execution commit. Future CR-004 runs are made from it; no existing test run was made from it |
| Accepted integration baseline | `22e8cc9805a3ee09bee2afb7a25724224b36dced` on `claude/store-release-authority` (founder, 21 Dec 2026) |
| Successor checkpoint (proposed 22 Dec, qualified and pinned 24 Dec 2026) | **`2a51118332211885fb95b285e830489b454f6659`**: `22e8cc9` plus FD-RW (`5f8202d`, §3.4), aligned with HCG Payments' `release_incident` (`3736337`, `a038ebd`, §3.5), plus D-9 (`2a51118`, §3.6). Later commits on the branch are documentation only |
| What it is | `d243bb5` (which is `d7112041` + release authority + Option A) plus the P-CR4-1 Store changes and tests below. Every later commit on the branch up to it is documentation only |
| Preserved | `d7112041` (first CR-004 candidate, verified; Appendix A), `d243bb5`, `6b34067`, CR-003 `df6a43c` with Payments `2af680b`, and every earlier pair with its evidence. Nothing is rewritten or deleted |
| Needs from HCG Payments | **PR-1**: the release field in its offers feed. Without it the Store, correctly, never reopens a product it has published (§3). **Payments has now built it at `32e88b0`** (PR-1 to PR-5 and its own P-CR4-1 test); the joint regression passes at `32e88b0` + `22e8cc9` (§3.2). Payments proposed `6b34067` as the Store pin; the Store recommends `22e8cc9` (§3.3) |
| Locked when | HCG Payments commits its P-CR4-1 step 6 change (`release_authorization_withdrawn`, D-7); the full joint regression passes at `2a51118` and that Payments commit; both sides confirm the pair. Only then is the authoritative pin requested. **Met 23–24 Dec 2026; locked 24 Dec 2026 (§3.7)** |

## 1. The six stages, kept apart

| Stage | Who | At the successor |
| --- | --- | --- |
| Store artefact approval | Store reviewer (Ship to Store approve) | Unchanged |
| Store publication | Store approver (Ship to Store publish) | Refused for a pre-order product unless the Store's release-verification window is open and no earlier payment is still in flight (`publicationGuard`) |
| Internal release verification | Founder/operator, inside the window | Every Store purchase path is closed (Option A) |
| Commercial release authorisation | **HCG Payments** (release gate, P-RELEASE-001) | The only source of `released` for the Store (`offer-windows.ts` `releaseOf`). Publication never establishes it |
| Customer purchase eligibility | Store, from HCG Payments' windows and release; HCG Payments' hold as an independent layer | `offerSellable` and `salesPauseOf` on every path; HCG Payments refuses new requests while its hold is open |
| Individual order delivery authorisation | **HCG Payments** (`may_deliver`, `fulfilment.released`) | Unchanged |

## 2. What the successor adds over `d243bb5` (code)

| Change | Why |
| --- | --- |
| HCG Payments' 409 `purchases_closed_for_release` pauses the product on every Store path (`payments_release_hold`). The pause lasts 5 minutes or until HCG Payments reports the release; it is never retried and never falls back | The hold is an independent layer. The Store must not present a held product as purchasable |
| A checkout paused only for an unconfirmed release, or for the hold, re-reads HCG Payments' offers first (at most once a second) | A confirmed release reopens sales at once, without letting refused checkouts flood HCG Payments |
| Tests: hold refusal (no link, cancelled, paused everywhere, no retry, asked again after the pause); release ends the pause; other refusals do not pause; client claims refused; a window inside the campaign shortens nothing | The founder's qualification list |

## 3. Qualification at the successor (21 Dec 2026)

### 3.1 The founder's scenarios

| Scenario | Store suite (`server/test/release-authority.test.ts`) | Joint, real processes (`test/release-hold-e2e.test.ts`, proposed to HCG Payments) |
| --- | --- | --- |
| Direct checkout requests | Window closes every path: guest, reuse of an unpaid checkout, HCG Connect, offer list. Hold refusal with no Store window | Step 2: HCG Payments' hold alone refuses a checkout the Store would allow; nothing is created at Payments. Step 3: with both layers, the Store refuses before Payments is asked |
| Existing checkout sessions | Opened before the window: completes on its terms, blocks publication until paid or expired (30 min) | Steps 1, 3 and 4: opened before both layers. It blocks publication (`paymentsInFlight: 1`), is paid on its original pre-order terms (same long-stop on both sides), and nothing is delivered |
| Concurrent publication and checkout | Window opened during payment-request creation; four concurrent requests | Step 3: window opening concurrent with four checkouts. All are refused and nothing is created at Payments |
| Payments unavailability | Release unknown when stale or unreachable: paused, close refused, 503 `offer_unavailable`; read error pauses | Step 7: HCG Payments stopped, so nothing can be bought and no checkout link is handed out |
| Unauthorized offer reopening | Close refused (not reported, not released, future, contradictory, stale); forged or signed events cannot close; closed windows immutable; client claims refused (400) | Step 5: Store publication without Payments' release. Close refused (exit 1), checkouts refused in both delivery modes, Payments' hold cannot be deleted |
| Preservation of existing pre-order terms | Deadlines, cancellation, refund, long-stop through a window | Steps 4 to 6: long-stop unchanged on both sides, Founding end unchanged, delivered only at the release |
| Authorized commercial release and reopening | After Payments' release and the close: sold as an ordinary purchase; release ends the hold pause | Step 6: Payments releases, its hold ends ("released"), the Store's close succeeds with Payments' evidence, and an ordinary purchase is sold and paid. The existing pre-order is delivered |
| Founding campaign (FD-CAMP-30) | A window past the end: Founding stays ended (no restart or extension). A window inside the campaign: nothing shortened, sold until Payments' end | Steps 5 and 6: Founding end unchanged |

### 3.2 Results

| Suite | Result |
| --- | --- |
| Store `npm run check` at the successor | ✔ **796 passed** (0 skipped), exit 0 |
| Store e2e (`build:fixture` + Playwright) | ✔ **114 passed, 2 skipped** (the two documented screenshot specs), exit 0 |
| HCG Payments `9b3e4f6` **as it is**, joint suites against the successor | ✘ **38 passed, 4 failed**: `a1-e2e` 8 to 11 buy after the stack's release. Expected and fail-closed: Payments' feed does not report the release (no PR-1), so the Store never reopens the product it published. This is the reason the pair cannot be locked yet |
| HCG Payments `9b3e4f6` **+ the PR-1 / P-CR4-1 proposal** (scratch copy, not committed anywhere) | ✔ full `npm run check`: **360 passed, 9 skipped** (Sandbox), exit 0. Includes the seven existing joint suites (42) and the new `release-hold-e2e` (7/7) |
| Store at `22e8cc9`, clean worktree, Node 22.23.5 / SQLite 3.54.1 | ✔ **794 passed, 2 skipped** (the documented opt-in tests), exit 0. (The 796 above is the working tree, which ran the two opt-in tests) |
| Store at `22e8cc9`, clean worktree, **Node 24.24.0** / SQLite 3.54.1 (`npx vitest run`) | ✔ **794 passed, 2 skipped**, exit 0. No node:sqlite defensive-mode errors |
| **HCG Payments `32e88b0`** (its own PR-1 to PR-5 and `test/release-authority-e2e.test.ts`) **against `22e8cc9`**, Node 22.23.5 | ✔ full `npm run check`: **370 passed, 9 skipped** (41 files, 1 skipped file), exit 0 |

### 3.3 Which Store commit to pin

HCG Payments proposed `6b34067`. That commit's code is identical to `d243bb5`: it lacks the hold pause
(`payments_release_hold`) and the checkout re-read after a confirmed release that `22e8cc9` adds. With `6b34067`, a
release-hold refusal cancels only the one order, and reopening can wait up to 30 s for the Store's snapshot. The Store
therefore recommends **`22e8cc9805a3ee09bee2afb7a25724224b36dced`**. `9481a54` and the later documentation commits on the
branch are code-identical to it. Either SHA is acceptable if Payments prefers to pin a documentation commit.

**What `22e8cc9` does with Payments' new codes at `32e88b0`:**
- `purchases_closed_for_release` (LC-F30 hold): the order is cancelled, the product is paused for 5 minutes or until
  Payments reports released, and the checkout is never retried.
- `release_withdrawn` (PR-5): the generic refusal. The order is cancelled and no link is shown. The product is not
  paused from this code alone. If the release was withdrawn, the feed no longer reports `released`, so the Store's own
  `release_not_confirmed` pause applies at the next read. If the release was *moved* (still released, another time),
  the feed still reports `released`: the Store keeps offering checkout and Payments refuses each attempt, cancelling
  that order. That is fail-closed (nothing is sold), but customers see a refusal instead of a pause. Treating
  `release_withdrawn` like the hold would fix this; it is an optional Store follow-up, offered to Payments (reply §8.4).
- The feed's `release_hold` field is accepted and ignored. The Store learns of the hold from the 409, which is the
  enforcement point.

**Delivery does not depend on the offers snapshot.** Checked in code at `22e8cc9`: `deliverDue`, `authorize`, `fulfil`
and `preorderDeliverable` never read the offers snapshot, the release resolver, the windows or the sales pause. Delivery
after `fulfilment.released` depends on the Store's own approved release (`productReleased`), Payments' read-back
(`may_deliver`, `delivery.released_at`) and the withdrawal holds.

### 3.4 Successor checkpoint `5f8202d` (FD-RW, founder, 21 Dec 2026)

**What it adds** (code; `docs/RELEASE-AUTHORITY.md` §2.9):
- 409 `release_withdrawn` pauses the product like the hold;
- the hold, a withdrawn release and a moved release time are kept apart: `salesPaused` `payments_release_hold`,
  `release_authorization_withdrawn`, `release_timestamp_changed`; `commerce.reason` `release_hold`, `release_withdrawn`,
  `release_date_changed`;
- a pause ends only on HCG Payments' affirmative, current answer, never by time. A withdrawn or moved release, or a
  repeated refusal, also waits the five-minute re-evaluation interval;
- the pause is stored in the database (migration 31) and survives a restart;
- the feed's `release_hold` (Payments `32e88b0`) is read, so a hold or a withdrawn or moved release pauses the
  product before any customer reaches HCG Payments.

**One behaviour change against `22e8cc9`:** a hold pause no longer lapses after five minutes. It ends when HCG
Payments' feed reports the hold closed (read after the refusal).

**Results (21 Dec 2026, Node 22.23.5 / SQLite 3.54.1, clean worktrees):**

| Suite | Result |
| --- | --- |
| Store `npm run check` at `5f8202d` | ✔ **801 passed, 2 skipped** (opt-in), exit 0. 7 new tests; 2 hold tests updated to the new rule |
| Store e2e at `5f8202d` | ✔ **114 passed, 2 skipped**, exit 0. A first run made alongside the joint test failed 2 timing-sensitive specs (an upload and a focus check) under CPU load; both pass alone, and the full rerun is clean |
| HCG Payments `f7e0579` (code = `32e88b0`) full `npm run check` against `5f8202d` | ✘ **369 passed, 1 failed, 9 skipped**. The one failure is P-CR4-1 step 6 asserting `salesPaused: "release_not_confirmed"`. The Store now reports `release_authorization_withdrawn`, as FD-RW requires. Expected |
| The same P-CR4-1 file with step 6 expecting the new name, plus a scratch step 5b (a moved time, then restored) | ✔ **7 of 7**, 488 s. Step 5b: the Store pauses as `release_timestamp_changed` and HCG Payments refuses directly with `release_withdrawn`. Payments sells again at once when restored. The Store refuses at 65 s and reopens only after the interval, and then sells |

The step-6 change and step 5b are in
`P-CR4-1-step5b-step6-payments-proposal.patch` (handed over outside this repository; HCG Payments code). Step 5b uses
Payments' TEST record mode with no authorisation named, because with a recorded authorisation Payments' gate never
reports another time (§2.9 of the release-authority doc).

### 3.5 Successor checkpoint `a038ebd` (aligned with HCG Payments `f87bf4c`)

HCG Payments built its side of FD-RW as RELEASE-AUTHORITY-1 (`f87bf4c`). It reports `release_incident` in the feed;
while an incident is open, `release` reads `not_released`; and only the founder's settlement ends the incident. Against
it, `5f8202d` would never have reopened after a settlement that accepted another release time. It compared that time
with the first release it had seen. `a038ebd` follows the reported incident instead (`docs/RELEASE-AUTHORITY.md` §2.9).

P-CR4-1 step 6 also found a Store fault, fixed in `a038ebd`. An incident seen in the feed within five minutes of an
earlier cleared hold was marked "repeated". The settlement then reopened only after the interval, past the test's 90 s.
Now only a refused checkout marks a pause as repeated. The new Store test fails without the fix.

**Results (22 Dec 2026, Node 22.23.5 / SQLite 3.54.1, clean worktrees):**

| Suite | Result |
| --- | --- |
| Store `npm run check` at `a038ebd` | ✔ **805 passed, 2 skipped** (opt-in), exit 0 |
| Store e2e at `a038ebd` | ✔ **114 passed, 2 skipped**, exit 0 |
| HCG Payments `a69dfc7` (code = `f87bf4c`) full `npm run check` against `3736337`, unmodified | ✘ 375 passed, **1 failed**, 9 skipped: P-CR4-1 step 6 asserts `salesPaused: "release_not_confirmed"`; the Store reports `release_authorization_withdrawn` (FD-RW) |
| P-CR4-1 against `3736337` with only that name changed | ✘ 5 of 6: step 6 timed out waiting for the reopen after the settlement (the Store fault above) |
| P-CR4-1 against `a038ebd` with only that name changed | ✔ **6 of 6**, 184 s: paused on the withdrawal, no reopening when the gate agrees again, reopened after `accept_current`, paused with HCG Payments down |
| HCG Payments `a69dfc7` full `npm run check` against `a038ebd`, with only that name changed | ✔ **376 passed, 9 skipped**, exit 0 |

The one-line change is `P-CR4-1-step6-reason-name.patch` (HCG Payments code, handed over outside this repository).

### 3.6 Successor checkpoint `2a51118`: D-9, the rf-s1/1 cancellation notice

The founder approved D-9 directly on 22 Dec 2026: the Store's part of rf-s1/1 (HCG Payments
`docs/contracts/RF-S1-REFUND-NOTICES-1.md`, the Gate A subset built at Payments `f87bf4c`). It is the only change over
`a038ebd`; the release-authority code is untouched. Contract version: `rf-s1/1`, category `cancel`, on `/cancellation`.
What the Store does and what stays open: `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` §12.

**Results (22 Dec 2026, Node 22.23.5 / SQLite 3.54.1, clean worktrees; TEST and simulated payments only):**

| Suite | Result |
| --- | --- |
| Store `npm run check` at `2a51118` | ✔ **816 passed, 2 skipped** (opt-in), exit 0. New: `server/test/refund-notices.test.ts`, 11 tests |
| Store e2e at `2a51118` | ✔ **114 passed, 2 skipped**, exit 0 |
| Mutation checks of the new tests | Each caught: relay without the notice (4 fail), refusals retried (1 fail), a notice time other than the cancellation's (2 fail) |
| HCG Payments `a69dfc7` full `npm run check` against `2a51118`, with the step 6 scratch patch | ✔ **376 passed, 9 skipped**, exit 0. It includes P-CR4-1 (6/6) and the joint cancellation tests (`preorders-e2e`, `a1-e2e`), now with the notice body checked by HCG Payments' own validator |
| Scratch assertion in Payments' `preorders-e2e` step 2 (`D9-scratch-notice-assertion.patch`, not for commit) | ✔ against `2a51118`: HCG Payments recorded the Store's notice (`rf-s1/1`, `source: store`, `category: cancel`, `web-form`, `store-order-page`, `rfn_…` id, content hash, terms version), and the refund's `notice_received_at` is the Store's receipt time. ✘ against `a038ebd` (empty body), as expected |

**Supporting evidence only.** HCG Payments' step 6 change is still a scratch patch in these runs. The final run needs
it in HCG Payments' own commit (D-7).

**Not repeated while waiting (founder, 23 Dec 2026).** The scratch-patched runs are not repeated. The final joint
qualification runs once HCG Payments names its committed step 6 correction and its notice-persistence regression:
- verify that exact commit;
- run both real, unmodified sources: the Store at `2a51118` and that Payments commit;
- record both full commit ids and the evidence here;
- record the pair as agreed only after HCG Payments confirms it.

Status on 23 Dec 2026: HCG Payments' latest commit is still `a69dfc72a2732256bdf2f875ca57d576d3a7d1b3`, without the
correction. The final run has not started.

Later on 23 Dec 2026, HCG Payments named `7a7d01f`. The final run was made on both real sources (§3.7).

### 3.7 The qualified pair and the CR-004 lock (23–24 Dec 2026)

**Three things, kept apart:**

| What | Commit | Notes |
| --- | --- | --- |
| Qualified implementation pair | HCG Store `2a51118332211885fb95b285e830489b454f6659`, HCG Payments `7a7d01fc027739cf29ee145419a4bb8116fa81fd` | Every CR-004 joint test run below was made at exactly this pair |
| HCG Payments lock commit | `f64167b442ec4b8fe7d73f2ae4e11bee910e7e71` | Records only, on top of `7a7d01f` and its docs commits `3a09511` and `7a6f81a`. It changes the pin data (`testenv/qualified-commits.json` "a1" = Store `2a51118`, CR-003 moved to history), the evidence-review checkpoint list and its unit test, and docs. Verified by the Store 24 Dec 2026: no change under `src/`. Payments states its real-Stripe harness is byte-identical to `2df18c0` |
| Records-only follow-ups | HCG Payments `b2428efa79f5e9c5c16ccacc74a9b0889f64b5da` (names the lock commit as CR-004's execution commit); this Store documentation commit | No test run was made from them |

No existing run is relabelled as having run from the lock commit. The physical session's real-Stripe Sandbox runs,
when authorised, are to be made from `f64167b` with Store `2a51118` (HCG Payments
`docs/qualification/JOINT-MAC-SESSION.md`). They are not authorised.

**What HCG Payments `7a7d01f` contains** (verified by the Store 23 Dec 2026, on top of `a69dfc7`):
- **P-CR4-1 step 6:** it expects `salesPaused: "release_authorization_withdrawn"`. The assertion and its timing are
  otherwise unchanged; the settlement and reopening checks are untouched.
- **`test/preorders-e2e.test.ts` step 2b:** the maintained rf-s1/1 notice regression. A real customer cancellation goes
  through the Store's relay to HCG Payments, held 1.5 s at HCG Payments' entry point. The test checks four things:
  - HCG Payments received exactly the Store's stored body;
  - its audit carries the notice fields;
  - the refund's `notice_received_at` is the Store's receipt time, with `due_at` 14 days later;
  - there is one refund, completed only by the signed event.
  The Store's scratch patch was not used.

**The Store's independent qualification (23 Dec 2026, the Store's own container):**

| Item | Value |
| --- | --- |
| Sources | HCG Store `2a51118332211885fb95b285e830489b454f6659` and HCG Payments `7a7d01fc027739cf29ee145419a4bb8116fa81fd`: unmodified committed source on both sides; the dependency symlinks (`node_modules`) were the only untracked entries |
| Environment | Simulated Stripe. Node 22.23.5 / SQLite 3.54.1 |
| Run | HCG Payments `npm run typecheck`, then its full Vitest suite (verbose) with `HCG_STORE_DIR` = the Store tree |
| Result | ✔ **377 passed, 9 skipped**, exit 0 |
| Covered | P-CR4-1 **6/6**, including step 6; the pre-order suite **7/7**, including step 2b |
| Skipped | Only the 9 tests of `test/sandbox/stripe-sandbox.test.ts`, the opt-in real Stripe Sandbox |
| Log SHA-256 | `15634e91cc5d5eb3afc26c907ad1247242cd4d9f10344407c64e4feac6ecc8e7` |

**HCG Payments' own evidence** (its `docs/qualification/JOINT-MAC-SESSION.md`, as reported by HCG Payments, not rerun by
the Store), at the same pair:
- Node v22.23.5: 377 passed, 9 skipped, log SHA-256 `1a20a0e70569eaee4f6f9e5e0875293fcdc8a698b57f4ef6343407cf88e6e894`;
- Node v24.24.0: 377 passed, 9 skipped, log SHA-256 `a26175f1de205aa1d7a66e828a37f0f439be769d0c74d485319ce2be2e83b828`;
- its mutation checks of step 2b, each caught: HCG Payments timing from its own receipt; HCG Payments ignoring the body;
  the Store sending no body.

**The Store's own suites:** from their original run on 22 Dec 2026 at `2a51118`, the same, unchanged implementation
(§3.6). `npm run check` 816 passed, 2 skipped; e2e 114 passed, 2 skipped. Not rerun for these records.

**Confirmation and approval, kept apart:**
- **Technical confirmation of the pair:** HCG Payments proposed it (its `3a09511`, 23 Dec). The Store confirmed it after
  the run above (23 Dec). HCG Payments recorded both sides' confirmation (its `7a6f81a`, 24 Dec).
- **Founder approval (24 Dec 2026):** the pair is confirmed as qualified. HCG Payments is approved to apply, commit and
  push its records-only lock and the records-only follow-up naming it. The Store is approved to record this, docs only.
- **Execution:** HCG Payments executed the lock as `f64167b` and the follow-up as `b2428ef`, both pushed on
  24 Dec 2026 (verified by the Store).

**What the lock authorises:** qualification records and the technical lock only. No physical Mac session, real Stripe
Sandbox run, merge, deployment or commercial activation. CR-003 (Store `df6a43c`, HCG Payments `2af680b`) and its
qualification are preserved; its evidence still qualifies for its own pair only.

## 4. The proposal to HCG Payments (PR-1 + P-CR4-1)

The Store does not edit HCG Payments' repository. It proposes:
- **PR-1** (about 8 lines in `src/campaign.ts` and `src/store-orders.ts`): `GET /v1/store-orders/offers` adds
  `release: {state, released_at}` to each offer of a product with a pre-order block, from Payments' own release gate.
  Anything but a confirmed release is `not_released`. The Store already reads exactly this shape.
- **P-CR4-1**: the joint test `test/release-hold-e2e.test.ts` (7 steps, §3.1). It uses the approved harness unchanged.
  It reads the Store server's environment the same way `testenv/verification-store.ts` does, and runs the Store's
  `release-window` command.

The patch is handed over outside this repository (it is HCG Payments code). Payments may write its own version. The
Store's acceptance criterion is the behaviour in §3.1.

## 5. Before the physical session

| # | Dependency | Owner | Status |
| --- | --- | --- | --- |
| D-1 | PR-1 and P-CR4-1 in a Payments commit; full regression at the pair; Payments records the pair; the authoritative pin is requested only then | HCG Payments, then the Store | **Built and passing** (`32e88b0` + `22e8cc9`, §3.2). Open until both sides agree the pair and Payments records it. **Closed 24 Dec 2026: pair confirmed by both sides and locked (§3.7)** |
| D-2 | Founding late-payment contract (FD-FLP) | HCG Payments, Legal Centre | Open |
| D-3 | Overdue refund interest: calculation, eligibility, payment requirements | Legal Centre, then HCG Payments | Open; no customer promise |
| D-4 | RF-S1 contract | Payments, ERP, Legal Centre | Open (Gate B) |
| D-5 | Customer wording for refund deadlines | Legal Centre | Open |
| D-6 | Rolling 30-day Founding campaign | Founder | **Closed: confirmed directly 21 Dec 2026 (FD-CAMP-30).** Not activated |
| D-7 | HCG Payments commits its P-CR4-1 step 6 change (`release_not_confirmed` → `release_authorization_withdrawn`; the assertion's meaning and the settlement/reopening checks kept). Then the joint run at `2a51118` + that commit, and both sides confirm the pair | HCG Payments, then both | **Open: blocker for the pin.** Qualified with the change as a scratch patch only (§3.5, §3.6). **Closed 23–24 Dec 2026: committed in HCG Payments `7a7d01f`; joint run on both real sources passed (§3.7)** |
| D-9 | The rf-s1/1 notice body on the Store's pre-order cancellation relay | Founder (approved directly 22 Dec 2026), the Store | **Accepted by the founder as implemented in the development candidate** (23 Dec 2026): code `2a51118`, docs `63247b7` (§3.6). Joint qualification pending HCG Payments' committed alignment (D-7). Not activated. **Joint qualification complete 23 Dec 2026; part of the CR-004 lock (§3.7)** |
| D-9.C-1 | A withdrawal on an undelivered pre-order relayed as `cancel` (form kept in the hashed content) | Legal Centre, HCG Payments | **Open. Not approved** |
| D-9.C-2 | No rf-s1/1 §7 echo on `/cancellation`, so no `refund_notice_mismatch` check and no due date shown at Gate A | HCG Payments (Gate B) | **Open. Not approved** |
| D-9.C-3 | No body-conflict check on `/cancellation` under the same key (the Store always resends identical bytes) | Founder; HCG Payments to build; the Store | 22–23 Dec 2026: **Open. Not approved.** **24 Dec 2026: direction decided by the founder** (HCG Payments `7a6f81a`, RF-S1-REFUND-NOTICES-1 §10.1–§10.2; Store `AMENDMENT-RF1-REFUND-REQUESTS.md` §12.5). **Implementation and qualification pending (Gate B). Not part of CR-004**, which keeps the Gate A behaviour |
| D-9.C-4 | HCG ERP escalation integration: today escalations reach HCG staff only through the Store's refund list | HCG ERP (Gate B) | **Open. Not built** |
| D-9.C-5 | Retry limit: 8 attempts in all, including the initial relay (1 + up to 7 resends) | Founder | Accepted 23 Dec 2026 as a provisional operational default. Not a contract term; no customer-facing deadline |
| D-8 | Customer wording for the three pause reasons, aligned with Legal Centre's T8/T9 | Legal Centre | Open; drafts only, no dates |

Nothing here is a merge, a deployment, an offer activation, a commercial release, a paid pre-order or a campaign start.
Every commercial switch stays off.

## Appendix A. The first CR-004 candidate `d7112041` (preserved evidence)

The founder first selected `d7112041cb4e020d5207a55f4b099db41f4438c2` (tree `c2d849bba1c0b423c94fc1384a73ea8fffa8bd24`),
the consolidation merge of `16c7297` + `b184a1d` + `a5fdb4e`. It was verified as below. It is **not** the final
candidate because it lacks the release authority.

### A.1 Contents verified

| Check | Result |
| --- | --- |
| `16c7297` is an ancestor | ✔ |
| `b184a1d` is an ancestor | ✔ |
| `a5fdb4e` is an ancestor | ✔ |
| Production `main` `1768176` is an ancestor (no production change lost) | ✔ |
| The tree equals HCG Payments' own trial merge of the same three commits | ✔ `c2d849bb…` (checked with `git merge-tree` before the merge was pushed) |
| Clean checkout | ✔ fresh detached worktree at the full SHA, `git status --porcelain` empty |

### A.2 Store regression at `d7112041` (21 Dec 2026, fresh worktree)

| Suite | Result |
| --- | --- |
| `npm run check` (catalogue, typecheck, unit and server tests, build, bundle secret scan) | ✔ **764 passed, 2 skipped** (72 files passed, 1 skipped), exit 0. This equals HCG Payments' trial-merge figure (764) |
| The 2 skipped tests | The two documented opt-in tests (Q-1). Unchanged from CR-003 |

### A.3 Compatibility of `d7112041` with HCG Payments `9b3e4f6`

HCG Payments' own CR-004 record (`docs/qualification/JOINT-MAC-SESSION.md`, CR-004 section) names its side as
"`1d22f43` or the later commit that records the CR-004 pin". Its current head is `9b3e4f6`, which adds `9a274d6`,
`7fcfd1c` and `9b3e4f6` (refund governance, interest computed but never paid).

| Check | Result |
| --- | --- |
| Full HCG Payments suite at `9b3e4f6`, with its joint suites running the real Store server from the candidate (`HCG_STORE_DIR`) | ✔ `npm run check` (typecheck + `vitest run`): **353 passed, 9 skipped** (38 files passed, 1 skipped), exit 0. The 9 skipped are Payments' opt-in real-Stripe Sandbox suite (`test/sandbox`), as at CR-003. A verbose re-run of the seven joint suites (`a1-e2e`, `campaign-e2e`, `gate-b-e2e`, `preorders-e2e`, `store-orders-e2e`, `testenv-e2e`, `verification-e2e`) against the candidate: **42/42 passed, none skipped** |
| Payments' release hold (`1d22f43`, LC-F30 Option A) is in `9b3e4f6` | ✔ |
| Payments' additive fields (`refund_class`, `ground`, `due_date_oslo`, `target_at`, `interest`) | ✔ Accepted and ignored by the Store: its payment-request schema is a non-strict `z.object`, so unknown fields are stripped, not rejected |
| Late founding payment | ✔ Consistent. Payments requests the full refund itself at the moment it decides the payment was late (`founding-late:<id>`, system actor). The Store records `paid_at`, `paid_at_source` and `founding_late_refund_requested_at`, sends the "no action needed" notice, and asks for no second refund |
| Publication at this candidate | Known gap, made safe by Payments. At `d7112041` the Store alone would treat a published release as released (the gap that `d243bb5` closes). Payments' release hold refuses new purchases with 409 until it confirms the release, and the Store then cancels the order and shows no checkout. No purchase can start during the verification window. On the Store side this is the general refusal path: any refused payment-request creation cancels the order (cause `payment_request_failed`, `server/src/guest-commerce.ts`) and no checkout opens. Neither the Store suite nor the joint suites test Payments' release hold specifically at this candidate (proposed below, P-CR4-1). The page can still show the product as available, so the joint session must not publish a release while customers could see the page. In TEST the session uses only the TEST database |

### A.4 What locks a pair (unchanged)

The candidate is **prepared, not locked**. HCG Payments locks the pair by its documented mechanism:
1. record `d7112041cb4e020d5207a55f4b099db41f4438c2` as `a1` in `testenv/qualified-commits.json`, moving `df6a43c` to
   `history`;
2. add CR-004 to `testenv/review-evidence.ts` CHECKPOINTS;
3. name its own CR-004 commit;
4. pass the full regression at the pair.

The Store does not edit HCG Payments' repository.

**Proposed for HCG Payments (P-CR4-1):** a joint test, in the CR-004 regression, that publishes a release in the Store
at the candidate while Payments' release hold is on, and shows that no checkout starts (409, order cancelled, no
charge) until Payments confirms the release.

**Mac preparation (unchanged steps from the CR-004 section, with the full SHA):**

```bash
cd ~/hcg-qualification && git -C store fetch origin claude/store-release-authority && git -C store worktree add --detach ../store-qualification/cr004 d7112041cb4e020d5207a55f4b099db41f4438c2
```

```bash
git -C ~/hcg-qualification/store-qualification/cr004 status --porcelain && git -C ~/hcg-qualification/store-qualification/cr004 rev-parse HEAD
```

The first output must be empty and the second must be `d7112041cb4e020d5207a55f4b099db41f4438c2`. Then install the
worktree's dependencies:

```bash
cd ~/hcg-qualification/store-qualification/cr004/web-hcg-store && npm ci
```

### A.5 Dependencies recorded on 21 Dec (first checkpoint)

The physical joint Mac session does not start until the outstanding commercial and legal dependencies that affect it
are reconciled (founder, 21 Dec 2026). Neither does the Founding campaign. Open items:

| # | Dependency | Owner | Affects |
| --- | --- | --- | --- |
| D-1 | The pair recorded (§4), and the full regression at the pair | HCG Payments | the session itself |
| D-2 | Founding late-payment refund (FD-FLP): the due date of 14 days after detection, or an earlier legal obligation; the detection timestamp; `due_date_oslo` in the refund view | HCG Payments, Legal Centre | Run 1 (A1) paths for late payments, and the campaign |
| D-3 | Overdue refund interest: calculation, eligibility and payment requirements | Legal Centre, then HCG Payments | the campaign. Not a customer promise until qualified |
| D-4 | RF-S1 contract (`docs/handoffs/RF1-CONTRACT-COORDINATION.md`) | Payments, ERP, Legal Centre | Gate B and the campaign. Not built in the Store |
| D-5 | Customer wording for refund deadlines | Legal Centre | the campaign |
| D-6 | Rolling 30-day Founding campaign (FD-CAMP-30) | Founder | the campaign. Still relayed, not confirmed directly |

Nothing here is a merge, a deployment, a key ceremony, a commercial release, a paid pre-order or a campaign start.
Every commercial switch stays off.
