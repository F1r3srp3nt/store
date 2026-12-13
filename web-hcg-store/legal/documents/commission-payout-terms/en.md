---
id: commission-payout-terms
language: en
title: HCG Store Commission and Payout Terms
version: 0.1.0
status: draft
phase: before-third-party
category: corporate-vendor
audience: developer
acceptance: clickwrap
products: [hcg.store]
jurisdictions: [NO, EEA]
summary: How HCG's commission on third-party sales is recorded and reported, and the conditions that must be met before any payout to a developer can exist.
---

DRAFT — not in force. For review by the founder and qualified counsel.

## 1. Status

1.1 These terms form part of the Developer Distribution Agreement. Third-party commercial distribution is disabled.

1.2 **Payouts are not available.** Paying developers their share of sales may be a regulated payment service. HCG will not make or promise payouts until a payout model has been assessed by [[COUNSEL: legal and regulatory assessment of the payout model]] and approved by the founder. Any approved model must use a payment service provider's marketplace product (for example Stripe Connect), in which the provider verifies each seller (identity and other "know your customer" checks) and moves the funds. Sections 6 to 9 describe that future model; none of it operates today.

## 2. What HCG keeps and does not keep

2.1 HCG keeps no balance, wallet or account for developers, and holds no funds on a developer's behalf. HCG Payments orchestrates checkout through Stripe; it holds no card data, funds or balances, and it is not a payment service provider.

2.2 HCG Store records commission agreements and computes sales reports from its purchase records. A sales report is information, not a statement of money owed or held.

## 3. Commission agreements

3.1 Your commission is set in a commission agreement recorded against your developer record. Each agreement has:
- HCG's commission rate, expressed in basis points of net sales (for example, 2000 basis points is 20 %); your share is the rest;
- the date it takes effect and, optionally, the date it ends;
- a status (`draft`, `active` or `ended`).

3.2 Your agreements cannot overlap: only one is active for any moment. A purchase made outside any active agreement is reported as "outside any commission agreement" and no share is calculated for it until the parties agree how to treat it.

3.3 The commission rate offered to developers: [[FOUNDER: commission rate and any differences by product type, channel or volume]].

3.4 Each change to an agreement, to product ownership or to your developer record is recorded in HCG Store's commerce audit with the HCG account that made it.

## 4. Net sales

4.1 For each purchase of your product in a reporting period, **net sales** are the amount the end user paid, unless the purchase is refunded or disputed, in which case it counts as refunded or disputed and adds nothing to net sales. Amounts are reported per currency, in minor units.

4.2 TEST purchases never count towards net sales or your share and are reported separately.

4.3 Still to be decided before payouts could exist:
- whether the payment provider's fees are deducted before commission [[FOUNDER: treatment of payment provider fees]];
- how partial refunds are treated (today a partial refund keeps the end user's access) [[FOUNDER: partial refunds in the developer's share]];
- how a dispute that is later won is treated [[FOUNDER: won disputes]];
- how taxes and duties collected on a sale, if any, are excluded [[COUNSEL: tax treatment of sales and of commission under the chosen seller model]].

4.4 Characterisation: under the agent model HCG's commission is a fee for HCG's services; under the reseller model your share is a royalty paid by HCG. [[COUNSEL: agent vs. reseller]]

## 5. Sales reports

5.1 You can see a sales report for your products for any period, with: purchases; gross, refunded, disputed and net amounts; commission; your share; purchases by channel (for example web or package manager); and any purchase outside an agreement.

5.2 Each report states its source (HCG Store purchase records) and that no separate balance is kept. Each report also states whether a payout would be eligible and why not. Today every report says "not eligible".

5.3 If you believe a report is wrong, tell HCG through [[FOUNDER: developer contact channel]] within [[FOUNDER: report dispute period]]. HCG checks the report against the purchase records and HCG Payments' records, which are the source of truth for money.

## 6. Payout model (future, not active)

6.1 If a payout model is approved, payouts will be made by the payment service provider to your own account with that provider, after the provider has onboarded and verified you. HCG will not receive funds on your behalf and pay them on. [[COUNSEL: whether the chosen provider product keeps HCG outside licensing as a payment institution]]

6.2 Your developer record tracks three onboarding steps separately: payout account, tax details and identity verification. A payout could become eligible only when all three are complete, your developer status is `active`, the purchases fall within an active commission agreement, and HCG Payments' automated payouts have been activated by the founder.

6.3 Payout schedule, minimum amounts, currency conversion and the provider's own fees: [[FOUNDER: payout schedule and thresholds]].

## 7. Refunds, disputes and reversals

7.1 Refunds are initiated only in HCG ERP or HCG Payments, never in HCG Store, under the refund rules that apply to the sale. A full refund or a lost dispute revokes the end user's licence.

7.2 If a payout model exists and a refund or lost dispute follows a payout, the amount will be recovered through the provider's own reversal mechanism. [[COUNSEL: reversal and recovery mechanism, and limits on set-off]]

7.3 Where you are responsible for a refund (for example because your product was not in conformity), you bear its cost under the chosen seller model.

## 8. Taxes and reporting

8.1 You are responsible for your own taxes and for registering where required.

8.2 HCG may have to collect information about you and your sales and report it to tax authorities. You agree to provide what is needed. [[COUNSEL: platform-operator reporting duties for seller income (DAC7-type rules) in Norway and the EEA]]

8.3 HCG's own tax position on commission: [[COUNSEL: tax treatment of commission and invoices to developers]].

## 9. Withholding and suspension of payouts

9.1 If payouts exist, HCG may ask the provider to hold a payout only: while you are suspended under the Developer Suspension and Appeal Policy for fraud, malware or serious legal reasons; while required information is missing; or where the law requires it. HCG will give you a statement of reasons.

9.2 Holding a payout does not change the end users' licences.

## 10. Records

HCG keeps the records behind each sales report for as long as bookkeeping law requires. [[COUNSEL: retention period under bokføringsloven]]

## 11. Changes

HCG gives notice of changes to these terms, including commission rates, as the Developer Distribution Agreement sets out. A new rate applies only through a new commission agreement from its effective date, never to past purchases.
