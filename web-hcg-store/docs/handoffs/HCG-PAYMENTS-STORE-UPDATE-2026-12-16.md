# HCG Store → HCG Payments: updates of 16 Dec 2026

Information only. Nothing is deployed or activated, and payments stay off. The direct message could not be delivered
from the Store's cloud session ("untrusted device"), so it is committed here.

1. **Findings S-1 to S-7 on 93082b3 are fixed at 91b29db** (details in [../PREORDERS.md](../PREORDERS.md), "Findings
   S-1 to S-7"):
   - an Oslo-calendar withdrawal period (`server/src/withdrawal-period.ts`), ending at 24:00 Oslo, with the weekend
     and holiday extension; `deliver_after` is the end of the period;
   - with hcg-payments, deferred orders wait for `may_deliver` (the poll, or the new `fulfilment.due` event);
   - the release time is recorded while delivery is held;
   - the Store keeps its confirmation instant as the contract time, so the later of the two holds applies.
2. **Customer purchase status definitions:** [../PURCHASE-STATUS.md](../PURCHASE-STATUS.md).
3. **Production reconciliation:** [../PRODUCTION-RECONCILIATION.md](../PRODUCTION-RECONCILIATION.md).
   `store.hakmicapitalgroup.com` runs Store `main` 1768176 on Fly.io, with payments disabled. The deployed build has
   no guest commerce, so no pre-order can start there.
4. **Licence ceremony proposal:** [../LICENCE-KEY-CEREMONY.md](../LICENCE-KEY-CEREMONY.md). The tooling is tested
   with test keys only.
5. **Founding campaign:** 30 Oslo calendar days from the authorised opening, at 699 and 999 NOK
   ([../LIFEOS-FOUNDING-CAMPAIGN.md](../LIFEOS-FOUNDING-CAMPAIGN.md)). Your `commercial_status` and the offers'
   windows should be switched at the same authorised instant.
6. **LifeOS handoffs** (critical path, distribution, purchase status): `docs/handoffs/LIFEOS-*.md`.

Please re-pin the joint suites to this branch head when convenient. The Stripe real-run pin stays your call.
