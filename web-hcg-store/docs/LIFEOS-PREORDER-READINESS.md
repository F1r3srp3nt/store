# LIFEOS-PREORDER-001: commercial readiness for LifeOS pre-orders

Date: 15 December 2026. Assessment only: nothing is activated, published, merged or issued.

**Sources:**
- HCG Store: branch `claude/store-legal-readiness` and `main`, plus the production server (read-only checks on 15 Dec).
- HCG Payments: its answer of 15 Dec, at `claude/wonderful-wright-gh10pc` @ 4d20474.
- LifeOS: its relayed messages and the Store's LifeOS evidence (legal/privacy/LIFEOS-DATA-FLOWS.md).
- HCG Connect and central licensing: as documented here (docs/MAIN-SITE-INTEGRATION.md); not re-verified.

## Update after the founder direction (15 December 2026)

The founder authorised implementation, and it is built on this branch in test mode. See **docs/PREORDERS.md**.
- The pre-order model (M1, M2) now exists:
  - at-release delivery;
  - cancellation before delivery;
  - a long-stop refund by HCG Payments;
  - the `fulfilment.released` event;
  - server-decided product page states;
  - free interest registration (double opt-in).
- It is aligned with HCG Payments' final contract (docs/contracts/hcg-store-payments-v1.md, amendment P1).
- The LifeOS product page has been redesigned with the official Basic and Founding PIP artwork, the corrected
  promotional art, chapters, a roadmap and the Founding Player offer.
- F-20 is founder-directed and drafted as EULA B13.5.

**Paid pre-orders are still closed.** The shipped offers have `preorder.approved: false`, with no dates. They open
only after the D-1/D-2 delivery commitment is set, joint qualification with HCG Payments is done (Stripe-signed
webhooks, a hosted payment), the legal approvals are in place and the founder approves live payments. The sections
below are the original assessment, which still stands for live readiness.

## Bottom line

**Paid pre-orders cannot open today.** The purchase engine (guest checkout, Store ⇄ HCG Payments contract, signed
licences, Founding Player rules, late-payment refunds) is built and passes end to end, but only in test mode on
simulated payments. The engine is not the gap. What is missing falls into five groups:
1. **A pre-order model.** It is refused by design on both sides today. A paid order delivers the licence at once (or
   after the 14-day period).
2. **Live payments.** HCG Payments has no live mode and is not deployed. The live Stripe account is unverified.
3. **Production deployment of the commerce code.** It exists only on an unmerged branch. Production runs `main`.
4. **Email.** No email service is implemented, so confirmations and receipts can't be sent.
5. **Founder, accountant and counsel decisions** (§5).

**The Founding Player window closes in 16 days** (2026-12-31 23:00 UTC). Paid Founding pre-orders before then are
possible only if the founder settles the §5 decisions within about two days and Stripe, the accountant and counsel
answer within about a week. Otherwise the offer should lapse as announced. It must not be quietly extended (§5, D-11).

## Commercial offers (as established; unchanged)

| | Founding Player (`lifeos-founding-player`) | Standard lifetime (`lifeos-standalone`) |
| --- | --- | --- |
| Price | 699 NOK, one-time | 999 NOK, one-time |
| On sale | until 2027-01-01 00:00 Europe/Oslo (server-enforced; an order started before and paid within its 30-minute reservation counts) | from 2027-01-01 00:00 Europe/Oslo. **Not on sale before then.** |
| Store status | `announced` (shown, never purchasable). HCG Payments: `not_authorized` | same |
| Subscriptions | not offered. Price not approved | — |

### Founding Player: cosmetic recognition vs software rights

| | Standard lifetime | Founding Player |
| --- | --- | --- |
| Perpetual licence for LifeOS on macOS | yes | yes, **identical** |
| Software updates | the licence's update policy (proposed: all updates, including future major versions; F-4/F-16, not yet approved) | **the same, no more and no less** |
| Offline licence, recovery, optional HCG Connect claiming | yes | yes |
| Recognition items in the signed licence (`ent`) | none | exactly three: `lifeos.founding-player` (Founding Player designation), `lifeos.founding-generation.2026` (founding generation 2026), `pip.founding-player.2026` (PIP's Founding Player cosmetic) |

The recognition items unlock no software feature and no extra update right. They are never sold separately. They end
with a full refund or a lost dispute. A founding payment confirmed after its reservation gets no licence at all and is
refunded automatically (B6, built in test mode).

**Recommended for launch: exactly these three items.**
- Not "every current and future PIP skin" (F-20). That would be a lasting promise not in the draft EULA.
- Not a Founder Class (F-21). It has no signed source.
- The Founding PIP skin's finished artwork does not exist yet, so the offer must say "artwork delivered in a later
  update" and not imply it is in the first build.

## 1. What is already ready

Ready means built and qualified in **test mode**, not approved for use.

| Area | State | Evidence |
| --- | --- | --- |
| Product page and offers | LifeOS showcase with 699/999 rules, server-enforced deadline, no "was" price, subscriptions shown without price | branch; `server/test/payments-offer-windows.test.ts` |
| Guest purchase (email only) and order page | ready (test) | `server/test/guest-commerce.test.ts`, e2e `guest-purchase.spec.ts` 2/2 |
| Store ⇄ HCG Payments contract `hcg.store-payments/1` | qualified: Store e2e 15/15 against HCG Payments; HCG Payments 9/9 in genuine Stripe test mode | HCG Payments requalification on 0cb5c52 |
| Founding entitlement assignment and its boundary | 30-minute reservation; Stripe's payment time; late payment means no licence plus an automatic refund; unknown payment time means a hold | `server/test/licence-continuity.test.ts` |
| Duplicate payments within an order | one payment request and one Stripe session per order; events applied once; active expiry | both sides |
| Signed offline licence `hcg.license/1`, recovery, re-issue, revocation list | ready (test keys only) | contract `docs/contracts/hcg-license-v1.md` |
| Optional HCG Connect claiming | ready on the Store (test) | `/api/v1/claims` |
| Standard refunds | HCG ERP initiates; a second person approves; the Store revokes on `refund.succeeded` | HCG Payments (test) |
| Checkout law mechanics | seller block, separate consents, payment-obligation button, per-order document evidence, durable confirmation text, withdrawal notice | legal/READINESS.md §2 |
| Legal drafts (en/nb) | purchase terms, EULA with LifeOS schedule, early-access (pre-order) terms, refund/withdrawal policy, privacy policy, withdrawal form | `legal/documents/*`, **all drafts** |
| Production server | deployed (Fly.io): production mode, HCG Connect configured, central entitlement authority, **payments disabled**, publishing enabled | `GET /api/v1/health`, 15 Dec |
| Customer claims audit | the catalogue advertises **no** Vitality, Pets or AI. AI briefing exists only as a locked tag in the app | catalogue `hcg-lifeos`; LIFEOS-DATA-FLOWS §5 |

## 2. What is missing

| # | Missing | Owner | Size |
| --- | --- | --- | --- |
| M1 | **Pre-order model.** The registry refuses to approve an offer for an unreleased product ("Preorders are not supported"), and a paid order delivers the licence at once. Needed: an at-release delivery mode (payment now; licence and download at release); cancellation before delivery; a long-stop refund list; pre-order labels. Founding status is still decided at payment time | Store | ~2 days |
| M2 | Pre-order support in HCG Payments. Its `/1` validation **requires** `terms.delivery_consent: true` today (`false` → `400 invalid_request`). HCG Payments' reading of the change, not agreed: accept `false` only for an offer it marks as pre-order in its catalogue, and add cancellation and long-stop refunds as system refunds it issues itself (one per key, escalation to HCG ERP), like the late founding refund | HCG Payments | small, after the founder decides D-1/D-2 |
| M3 | **Email service.** The Store has only a test capture: no confirmation, receipt, recovery or delay notice can reach a customer | founder (provider) + Store (~1 day) | — |
| M4 | **Live mode.** Neither the Store's guest commerce nor HCG Payments accepts live (both refuse it in code, deliberately) | Store + HCG Payments, after approval | ~0.5 day each |
| M5 | **One open order per email and product.** A guest can create two orders and pay twice. Proposed: reuse the open order | Store | ~0.5 day |
| M6 | **Market gate.** There is no Norway-only check. Without one, EU buyers are possible, and EU VAT is due from the first sale | Store + HCG Payments (billing country) | ~0.5 day |
| M7 | **Deployment.** The commerce code is only on `claude/store-legal-readiness` (which contains all of `main` plus 99 commits; the media change e342aa5 is separate). Production runs `main`: the offers API answers 404 and there is no checkout. HCG Payments is not deployed | founder (merge/deploy approval) | — |
| M8 | Live Stripe: account activation, legal entity, bank account, statement descriptor, webhook endpoint, live key rotation; **Stripe's position on pre-sales** | founder in the Stripe Dashboard | — |
| M9 | Support contact. It is null, and live checkout refuses to open without it | founder (F-1) | — |
| M10 | Delivery date (or window) and long-stop date for the pre-order terms | founder (F-5) | — |
| M11 | Legal texts approved (purchase terms, EULA + LifeOS schedule, early-access terms, refund/withdrawal policy, privacy policy); counsel review | founder + counsel | — |
| M12 | VAT: the seller is **not** MVA-registered, so 0 % and prices are final. The NOK 50,000 threshold is about 72 Founding sales; registration and its timing; EU OSS or Norway-only | accountant + founder (F-3) | — |
| M13 | Promotional poster corrections (§3) | founder (artwork) | — |

## 3. Customer transparency

**Delivery commitment: none exists yet.**
- The pre-order terms need a delivery date or window, and a long-stop date with an automatic full refund
  (early-access-terms §5, §7: placeholders).
- The released build must first be qualified: Developer ID signing and notarization verified by the Store's own macOS
  check, Ship to Store approval, and an approved privacy declaration.
- The LifeOS 0.3.0 candidate is not in a repository the Store can see.

**Pre-order conditions (drafted in early-access-terms 0.1.0; need approval):**
- **Before delivery:** you get an order confirmation, but no licence and no software.
- **Withdrawal:** the statutory 14-day withdrawal right cannot be lost before delivery. **On top of it, a contractual
  right to cancel at any time before delivery, with a full refund.**
- **Delay:** if the date moves, an email with the new date and a reminder of the cancellation right.
- **Long-stop:** at the long-stop date, an automatic full refund.
- **No release:** if HCG does not release the product, every pre-order is refunded.

**What the listing must state:**

| | Source of truth | State today |
| --- | --- | --- |
| Features at initial release | catalogue `showcase.features`, reconciled with the qualified build | 11 features "in qualification", 1 "planned" (intelligent quest organisation). **LifeOS must confirm each against the release build.** "Twister" was not in any pushed LifeOS source on 13 Dec |
| Platforms at initial release | catalogue | **macOS only** (target macOS 14+, confirmed at qualification). The iPhone Companion is listed as a **separate product, not part of the licence**. LifeOS's relayed first-release plan includes it; the founder must say whether a licence includes it (F-23) |
| Under development / roadmap | catalogue | Vitality, Pets and AI are **not** advertised and must stay out until qualified |
| Refund and cancellation | refund/withdrawal policy + early-access terms | drafts |
| Delayed delivery | early-access-terms §5.2, §7 | drafts with placeholders |

**Promotional poster (founder artwork, 13 Dec) against the offer:**

| Poster says | Assessment |
| --- | --- |
| Founding Player 699 NOK, one-time license | ✅ matches |
| Lifetime License 999 NOK, one-time license, beside 699 | ⚠️ It reads as available now and as a saving. 999 is sold only from 1 Jan 2027, so add "from 1 January 2027" and never present it as a "before" price (F-11) |
| **Subscription from 79 NOK/month** | ❌ Not approved or offered. Remove it, or approve the price, before the poster is used next to a live checkout |
| "Introductory offer ends January 1, 2027" | Removed from the artwork (16 Dec 2026): the end is HCG Payments', set at the commercial opening. Now "Introductory offer · limited time" |
| Local-first · Works offline · No mandatory account · Your data, your control | ✅ True for the release build, with LifeOS's nuance: nothing leaves the Mac unless the user signs in and links sync |
| "Prices and offer details may be updated…" | ⚠️ Acceptable while nothing is on sale. Once orders are taken, a placed order's price and terms cannot change; say so |
| Fox (PIP) in the HCG hoodie with the golden die | ⚠️ That is the Founding skin, whose finished artwork is "coming". Don't imply it is in the first build |
| Missing | "Pre-order", delivery date, "macOS", and what Founding Player adds (three recognition items, same software) |

## 4. What blocks

**Accepting paid pre-orders:** M1, M2, M3, M4, M5, M6, M7, M8, M9, M10, M11, M12, plus founder approval of
commercial activation (Store offer status `approved-for-sale`, HCG Payments `commercial_status`). The production licence
signing key is **not** needed to take pre-orders: under M1 the licence is issued at release.

**Delivering the application:**
1. A qualified LifeOS release build: Developer ID signed and notarized, verified by the Store's macOS check, submitted
   through Ship to Store, and approved by a second eligible approver.
2. The production licence signing key (F-17), with its public key in the LifeOS app, and the app's offline licence check.
3. An approved LifeOS privacy declaration through the release privacy gate. A draft exists (LIFEOS-DATA-FLOWS §7); the
   app's About text "No accounts, no cloud" needs correcting.
4. The protected-download launch conditions (docs/ACCESS.md): central entitlement checks (D2, D3), private artifact
   storage, and founder launch approval.
5. Optional claiming: HCG's central grant endpoint (D5) accepting `entitlements`. Not required at opening; claiming can
   follow.

## 5. Decisions that need the founder

| # | Decision | Recommendation |
| --- | --- | --- |
| D-1 | Pre-order model (F-5) | **Charge now; licence and download at release.** Cancellation any time before delivery with a full refund; automatic refund at long-stop. (Charging at release is not possible: card authorisations expire after about 7 days, and saved cards are not built.) |
| D-2 | Delivery date or window, and long-stop date | A date LifeOS can meet with a qualified build. A short long-stop (e.g. 60–90 days) limits dispute risk |
| D-3 | Ask Stripe about pre-sales for this account; check activation, entity, bank and descriptor; roll the live key | Before anything else on payments |
| D-4 | Market: Norway-only at launch (F-3), and MVA registration timing with the accountant | Norway-only until OSS is decided |
| D-5 | Support contact (F-1), owner name in the seller block (F-2), email provider (F-7) | Role addresses; an EEA provider with a DPA |
| D-6 | Licence scope (F-4/F-16): updates, major versions, devices, transfer, the meaning of "lifetime" | Decide before the first sale; it is in every receipt |
| D-7 | Founding recognition items: the three keys only (F-20 no, F-21 none) | Yes, three keys |
| D-8 | Is the iPhone Companion part of a LifeOS licence? (F-23) | Not in the pre-order offer unless decided |
| D-9 | Approve the legal texts after counsel review; amendment A1 / pre-order delivery with HCG Payments (F-6) | — |
| D-10 | Poster: remove the subscription tile (or approve the price); add "from 1 January 2027" and "pre-order" | Revised artwork |
| D-11 | If pre-orders cannot open before 2026-12-31 23:00 UTC: let the Founding offer lapse as announced, or change the plan **before** advertising it further | Don't extend a published deadline |
| D-12 | Merge and deploy the Store branch, deploy HCG Payments, enable live mode, approve LifeOS for sale | Only after qualification (§6) |

## 6. Shortest responsible path

1. **Day 0–2 (founder):**
   - Decide D-1, D-2, D-4, D-5, D-6, D-7 and D-8.
   - Start D-3 with Stripe, and instruct the accountant (VAT) and counsel (the five texts).
   - Revise the poster (D-10).
2. **Day 1–5 (Store, ~4–5 days, test mode):**
   - M1 at-release delivery with cancellation and long-stop.
   - M5 one open order per email.
   - M6 Norway gate.
   - M3 email transport, once a provider is chosen.
   - M4 a live switch that refuses to start without the founder's recorded approval.
   - Fill the pre-order terms from D-1/D-2.
3. **Day 1–5 (HCG Payments, in parallel):** pre-order delivery (A1), a live switch behind approval, a production
   deploy plan, and real Stripe-signed webhooks.
4. **Qualification:**
   - Both sides rerun the end-to-end suite with pre-orders.
   - A hosted-page Stripe test payment.
   - The founder's own small live purchase, refunded, once live is approved.
5. **Founder approvals:** merge and deploy (D-12); offers `approved-for-sale`; HCG Payments `commercial_status`.
   **Pre-orders open.**
6. **Before delivery:** the release build is qualified, the production licence key is created (F-17), the privacy
   declaration is approved, and protected downloads are enabled. Pre-orders are fulfilled at release.

Everything in steps 2–4 is test-mode work this session and HCG Payments can do without further approval. The rest
needs the founder.
