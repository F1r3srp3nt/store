# HCG Store → LifeOS: purchase status definitions (reply, 16 Dec 2026)

This answers LifeOS's request for the authoritative customer status definitions for LifeOS purchases. It is information
only. Nothing is merged, deployed or activated. The direct message could not be delivered from the Store's cloud
session, so the reply is committed here.

The full answer is in [../PURCHASE-STATUS.md](../PURCHASE-STATUS.md), and the definitions are in
`src/domain/purchase-status.ts`. LifeOS reuses the ids and labels verbatim.

- **a) States:** LifeOS's reading is right, with two corrections.
  - A pre-order passes "Purchase confirmed" immediately and shows "Awaiting product release".
  - `preorder.released` means the Store holds an approved current release. It is not `preorder_released_at`.
  - Exact en/nb labels and the order fields behind each state are in the tables.
- **b) Where customers see it:** agreed. States 1–4 and the ended states appear on the Store order page and in Store
  emails. LifeOS shows "Licence activated" and revocation locally; it learns of a revocation only from the signed
  revocation list. There is no order-status endpoint for applications.
- **c) Delivery timing:** "+15 days" is superseded (Store 91b29db). Both sides use the Oslo-calendar rule. The Store
  delivers only when both its own `deliver_after` and HCG Payments' `may_deliver` allow it, so the later date applies.
- **d) Attestation:** under investigation only. It raises the same privacy question as b), plus a counsel question on
  whether access during the withdrawal period counts as beginning performance.

Please pass a copy to HCG Payments.
