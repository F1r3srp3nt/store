# CR-004: HCG Store candidate for the joint Mac qualification

**Status (21 Dec 2026): selected by the founder as the intended Store candidate. Verified below. Not locked until HCG
Payments records the pair.** The founder selected it directly in a Store session (`docs/FOUNDER-DECISION-REGISTER.md`,
FD-CR004).

| Item | Value |
| --- | --- |
| HCG Store candidate | `d7112041cb4e020d5207a55f4b099db41f4438c2` on `claude/store-release-authority` |
| Tree | `c2d849bba1c0b423c94fc1384a73ea8fffa8bd24` |
| What it is | The consolidation merge of `16c7297` (download evidence) + `b184a1d` (verification licence, LC-F27) + `a5fdb4e` (CR-003 joint-qualification prep), the three siblings on `4902190` that HCG Payments asked to be combined |
| Preserved, not in the candidate | `d243bb5` (Store release authority + Option A sales pause) and every later documentation commit. Nothing is rewritten or deleted |
| Previous pairs | CR-003 (`df6a43c` with Payments `2af680b`) and every earlier pair stay preserved and reproducible, with their evidence |

## 1. Contents verified

| Check | Result |
| --- | --- |
| `16c7297` is an ancestor | ✔ |
| `b184a1d` is an ancestor | ✔ |
| `a5fdb4e` is an ancestor | ✔ |
| Production `main` `1768176` is an ancestor (no production change lost) | ✔ |
| The tree equals HCG Payments' own trial merge of the same three commits | ✔ `c2d849bb…` (checked with `git merge-tree` before the merge was pushed) |
| Clean checkout | ✔ fresh detached worktree at the full SHA, `git status --porcelain` empty |

## 2. Store regression at the candidate (21 Dec 2026, fresh worktree)

| Suite | Result |
| --- | --- |
| `npm run check` (catalogue, typecheck, unit and server tests, build, bundle secret scan) | ✔ **764 passed, 2 skipped** (72 files passed, 1 skipped), exit 0. This equals HCG Payments' trial-merge figure (764) |
| The 2 skipped tests | The two documented opt-in tests (Q-1). Unchanged from CR-003 |

## 3. Compatibility with the HCG Payments checkpoint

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

## 4. What locks the pair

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

## 5. Not started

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
