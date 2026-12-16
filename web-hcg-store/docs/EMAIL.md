# Transactional email (prepared; no provider chosen, nothing sent)

Founder direction (16 Dec 2026): transactional email is prepared, and the Store provisionally owns commerce email
orchestration. The transport must be reusable across HCG. **No purchase, no DNS change and no production email without
separate approval.**

## 1. What exists in HCG today (investigated)

| Where | Finding |
|---|---|
| HCG Store | `server/src/mailer.ts`: sealed `mail_outbox`, test capture only. Bodies are plain text; none carries a licence token or download link |
| HCG Payments (`66b3e13`) | Sends no email. Stripe's own receipts are not used for Store orders |
| HCG Mail | A desktop IMAP/SMTP **client**. It talks only to the user's own servers; HCG runs no mail server for it (privacy declaration draft) |
| `hakmicapitalgroup.com` DNS | **Not verified.** This container cannot resolve public DNS (every lookup gives `ENOTFOUND`). The current MX, SPF and DMARC records of the apex, `mail.` and `transactional.` must be checked by the founder (step F-E1 below) before anything is added |

So there is no existing HCG transactional infrastructure to reuse. Whatever is chosen becomes the shared HCG transport.

## 2. Provider comparison

Prices are list prices found on 16 Dec 2026. Confirm them at purchase.

| | **Amazon SES** | **Postmark** | **Resend** |
|---|---|---|---|
| Price at our volume (≪ 10k/month at launch) | Pay-as-you-go $0.10 / 1,000 (€0.09868 on AWS's EU page), attachments $0.12/GB. Optional plans since July 2026 | From $15/month for 10,000 (Basic), $16.50 Pro, $18 Platform; $1.80 / 1,000 over | Free 3,000/month, max 100/day, 1 domain; Pro $20/month for 50,000 |
| EU data processing | EU regions (Stockholm `eu-north-1`, Frankfurt, Ireland): sending and stored data stay in the chosen region. AWS DPA with SCCs | **US only.** Its EU privacy and GDPR pages say data and servers are in the US with no EU plans. DPA with SCCs. Owned by ActiveCampaign (US) | EU sending region claimed in its docs; **not verified here** |
| Deliverability | Good. Shared IPs by default; reputation is ours to manage (bounce/complaint rates are enforced) | Best known for transactional mail. Transactional-only streams, fast delivery | Good; built on AWS SES infrastructure |
| Bounces and complaints | Through SNS / EventBridge events; we build the handling. Account-level suppression list | Built-in webhooks, suppression list and bounce UI | Webhooks, suppression list |
| Limits | Starts in a sandbox (verified recipients only). Production access needs a request; then a daily quota and sending rate that grow with reputation | Per plan; no sandbox | Free tier 100/day |
| API security | IAM: a user or role limited to `ses:SendEmail` on one identity, SigV4. No long-lived key needed on Fly with OIDC (not available on Fly today, so a scoped access key) | Server API token (one per stream) | API key, scoped to sending or a domain |
| Operational complexity | **Highest.** IAM, sandbox exit, SNS subscriptions, MAIL FROM domain | **Lowest** | Low |
| Domain authentication | Easy DKIM (3 CNAMEs, 2048-bit), custom MAIL FROM for SPF alignment, DMARC | DKIM TXT + Return-Path CNAME | DKIM + SPF records (MX + TXT on a subdomain) |
| Portability | High: plain SendEmail; templates stay ours | High (templates stay ours) | High |

**Recommendation (for founder decision): Amazon SES in `eu-north-1` (Stockholm),** behind the provider-neutral
transport. Reasons: personal data (email address, order reference, product) stays in the EU, and the cost is negligible.
The extra operational work (sandbox exit, bounce events) is
one-time and documented below. **Postmark** is the alternative if simplicity matters more than EU residency. Its
US-only processing needs a transfer assessment in the privacy notice. **Resend** stays a candidate only once its EU
region is verified. Nothing is purchased or signed up for.

## 3. Sending domain

| | `mail.hakmicapitalgroup.com` | `transactional.hakmicapitalgroup.com` |
|---|---|---|
| Clarity to customers | Ambiguous: often a webmail/MX host, and easy to confuse with the **HCG Mail** product | Says what it is |
| Reputation isolation | Yes (subdomain) | Yes (subdomain) |
| Future use | Likely wanted later for human mailboxes or HCG Mail services | Dedicated to system mail from every HCG service |

**Recommendation:** `transactional.hakmicapitalgroup.com` as the authenticated sending domain, with the visible sender
`HCG Store <no-reply@transactional.hakmicapitalgroup.com>` and `Reply-To` the support address (founder to name it). Other HCG
services use the same domain with their own display name (and, with SES, their own configuration set), so reputation
and suppressions are shared on purpose and watched in one place. Leave `mail.` for people.

## 4. DNS recommendations (proposals only: no DNS change is made)

With SES, after F-E1 shows what exists:

| Record | Name | Value (example) | Purpose |
|---|---|---|---|
| CNAME ×3 | `<token>._domainkey.transactional` | `<token>.dkim.amazonses.com` | DKIM (Easy DKIM, 2048-bit) |
| MX | `bounce.transactional` | `10 feedback-smtp.eu-north-1.amazonses.com` | Custom MAIL FROM (bounces) |
| TXT | `bounce.transactional` | `v=spf1 include:amazonses.com -all` | SPF, aligned with the From domain through the MAIL FROM subdomain |
| TXT | `_dmarc.transactional` | `v=DMARC1; p=none; rua=mailto:<reports mailbox>; adkim=s; aspf=r` | DMARC for the sending domain; reports first |
| TXT | `_dmarc` (apex), only if none exists | `v=DMARC1; p=none; sp=none; rua=mailto:<reports mailbox>` | Organisational policy, if the apex has none |

Then, after 2–4 weeks of clean reports, move the sending domain to `p=quarantine` and then `p=reject`. Do not publish
an SPF record on the apex for this; the apex's own mail (if any) is unaffected. Gmail and Yahoo's bulk-sender rules
(SPF and DKIM, DMARC present, low complaint rate) are met by this set, even though our volume is far below "bulk".

## 5. Transport architecture (implemented, provider-neutral)

```
business event (order paid, licence delivered, refund …)
  → notify(order, template, body)        guest-commerce.ts: once per order for once-only notices
  → Mailer.send(to, template, body, { key, lang, reference })
        refuses any body/subject with a licence token
        INSERT OR IGNORE into mail_outbox (sealed recipient, subject, body; unique idempotency key)
  → Mailer.dispatch()                    claims each due message (queued → sending), then
  → MailTransport.deliver(OutgoingMail)  provider adapter: SES / Postmark / Resend / HCG relay
        ok            → sent (provider message id kept)
        temporary     → queued again after 1 min, 5 min, 30 min, 2 h, 6 h (at most 6 attempts)
        permanent     → failed (hard bounce, rejected address): never retried
  → mail_attempts                        one append-only row per attempt: outcome, code, redacted detail
```

- **Idempotency:** one message per key (`order:<id>:<template>`). Re-processing a payment event, a poll or a retry
  sends nothing twice. Two dispatchers never deliver the same row twice (atomic claim). The key is passed to the
  provider as its idempotency key where supported.
- **Diagnostics without secrets:** `mail_attempts` and `mailDiagnostics()` hold no recipient, subject or body.
  `redactDiagnostic` removes licence tokens, email addresses and long opaque values from provider error text and
  caps it at 200 characters. Message content stays sealed (AES-GCM with the Store's key) in `mail_outbox`.
- **No licence in email.** Licences are fetched on the order page or through "Recover purchases". `send` throws on
  a licence token.
- **Reusable across HCG:** the `MailTransport` interface (`deliver(OutgoingMail) → ok | {permanent, code}`) is all an
  adapter implements. Another HCG service can reuse the module, or the Store can later expose a small signed
  internal endpoint. Ownership of that shared service is a founder decision.
- **Not wired:** no production adapter exists, `HCG_STORE_MAIL` still accepts only `none` | `test-capture`, and no
  dispatcher runs on a schedule. Wiring one is a reviewed change after the provider decision.
- Bounce and complaint events (SES via SNS, or provider webhooks) must update a suppression record and mark a message
  failed. That is designed here and implemented with the adapter.

Code: `server/src/mailer.ts`, `server/src/mail-templates.ts`, migration 27. Tests: `server/test/mail-transport.test.ts`
(idempotency, bounded retries, permanent failure, concurrent dispatch, redaction, token refusal, nb/en templates) and
the order notices in `guest-commerce.test.ts` / `withdrawal-authority.test.ts`.

## 6. Messages (nb/en)

| Message | Template | Status |
|---|---|---|
| Order confirmation | `receipt` | Sent at payment confirmation (the contract). Existing durable confirmation with seller, VAT, terms and withdrawal information |
| Payment confirmation | `payment-confirmation` | Template ready. Used only if a payment confirms after the order confirmation (delayed methods), which the current card-only flow never does |
| Pending delivery | `delivery-pending` | **New.** Once per order, when delivery is held past the moment the customer was told (HCG Payments not authorising, unreachable, a record needing review). Never for a dispute or a refund |
| Licence delivery | `licence-delivered` | **Now always separate** from the order confirmation, also for immediate delivery and after a successful retry |
| Refund confirmation | `refund-confirmed`, `licence-revoked`, `founding-late-refund`, `preorder-cancelled` | Existing |
| Withdrawal confirmation | `withdrawal-received` | Existing |
| Delivery failure | `delivery-failed` | **New.** Once per order, after the order confirmation, when fulfilment fails; the retry then sends the delivery notice |

Every template has a Norwegian and an English subject (`HCG Store – …`). The texts are drafts for the founder's and
counsel's review together with the legal documents.

## 7. Real-inbox qualification (to run after approval; sends only to HCG-controlled test mailboxes)

Preconditions: provider account, F-E2 DNS records, test mode (`TEST MODE` banner in every message).

For each of **Gmail, Outlook.com/Hotmail, iCloud Mail and a Norwegian provider** (e.g. a Telenor or Altibox mailbox):
1. Place a test order in each language and walk it through order confirmation, delivery pending, licence delivered,
   withdrawal received, refund confirmed and delivery failed (the test hooks in the simulated gateway).
2. Record placement (inbox, promotions or spam), `Authentication-Results` (SPF, DKIM and DMARC all `pass`, aligned
   with `transactional.hakmicapitalgroup.com`), correct æ/ø/å, sender name and Reply-To, and that no message contains
   a licence or download link.
3. Bounce test: an address the provider's simulator rejects → `failed` with `hard_bounce`, not retried.
4. Keep the results (headers redacted of addresses) in `docs/qualification/email/`.

## 8. Founder actions (in order; none authorised yet)

- **F-E1** Look up and send the current DNS records of `hakmicapitalgroup.com`, `mail.` and `transactional.` (MX, TXT/SPF,
  `_dmarc`). Nothing is changed.
- **F-E2** Choose the provider (recommended: SES `eu-north-1`) and the sending domain (recommended `transactional.`),
  and name the support Reply-To and the DMARC report mailbox.
- **F-E3** Create the provider account; on SES, request production access. Create a sending-only credential and store
  it as a Fly secret (never in the repository).
- **F-E4** Publish the DNS records in section 4.
- **F-E5** Approve the adapter change, then the inbox qualification (section 7).
- **F-E6** Approve customer mail in production together with Gate A.
