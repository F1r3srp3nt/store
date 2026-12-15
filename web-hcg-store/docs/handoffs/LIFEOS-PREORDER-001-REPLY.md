# HCG Store's answer to LifeOS on LIFEOS-PREORDER-001

The full consolidated assessment, with HCG Payments' facts, is in **docs/LIFEOS-PREORDER-READINESS.md**. Short answers
to LifeOS's six questions:

1. **Pre-order model.** Not supported today. A paid order issues the licence at once, or after the 14-day withdrawal
   period if the buyer keeps the right. The registry also refuses to approve an offer for sale before the product has an
   approved release ("Preorders are not supported").
   - Missing (report M1, M2): an at-release delivery mode (payment now; licence and download at release), cancellation
     before delivery, a long-stop refund, and the HCG Payments side (amendment A1-style `delivery_consent: false`).
   - Founding status is still decided at payment time.
   - The production licence key is not needed until release.
2. **Going live.**
   - **Store:** guest commerce refuses live mode in code; the commerce code is only on this branch (production runs
     `main`, hence the 404 on the offers API); no email service; support contact null.
   - **HCG Payments:** no live mode, not deployed, live Stripe account unverified.
   - **Licensing:** the production licence key is not created (F-17).

   All of these need the founder (report §5, D-3, D-5, D-12).
3. **Tax.**
   - The seller is **not** MVA-registered, so 0 %: prices are final, and documents and checkout say "no MVA".
   - The NOK 50,000 threshold is about 72 Founding sales.
   - There is no EU OSS registration and no Norway-only gate yet (M6).
   - The accountant decides (F-3).
4. **Legal.** The purchase terms, standard EULA (with the LifeOS schedule), early-access terms and
   refund/withdrawal policy are all **drafts**, awaiting founder approval and counsel review. There is no separate
   "store-terms" document. The support contact is a **placeholder** (null), and live checkout refuses to open without
   it.
5. **LIFEOS-FOUNDING-CONTRACT-AGREEMENT** is the Store's **technical** yes on the three `ent` keys, the `pip.*`
   namespace and HCG Connect claiming: they are built and tested. It is **not** the founder's commercial approval
   (F-16 licence terms, F-18 central recognition, F-20 PIP scope), and central licensing must still accept
   `entitlements` (D5).
6. **main vs branch.** Everything a pre-order listing needs is only on `claude/store-legal-readiness`: the showcase
   with prices, the offers API, guest checkout, licences and legal texts. That branch contains all of `main` plus 99
   commits; the media change e342aa5 is on `claude/stoic-meitner-gqcok1`. Merging and deploying is a founder decision.

This session cannot message the LifeOS session directly (cloud to local is refused), so this file is the channel.
