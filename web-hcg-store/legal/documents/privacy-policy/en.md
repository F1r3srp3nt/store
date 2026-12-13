---
id: privacy-policy
language: en
title: HCG Store and HCG LifeOS Privacy Policy
version: 0.2.0
status: draft
phase: first-party-launch
category: privacy-gdpr
audience: consumer
acceptance: notification
products: [hcg.store, hcg.lifeos]
jurisdictions: [NO, EEA]
summary: What personal data HCG Store and HCG LifeOS process, why, on which legal basis, how long it is kept, who receives it, and how you use your rights or complain to Datatilsynet.
---

> **DRAFT — not in force. For review by the founder and qualified counsel.**

# HCG Store and HCG LifeOS Privacy Policy

Version 0.1.0 (draft). Not in force.

This policy describes what actually happens to personal data in HCG Store (store.hakmicapitalgroup.com) and in the
HCG LifeOS app for macOS. It is based on a review of the software itself, not on what we would like it to do. Where
something has not been decided yet, the text says so.

## 1. Who is responsible

The controller for the processing described here is:

**HAKMI CAPITAL GROUP**
Enkeltpersonforetak (sole proprietorship). The owner is personally liable; the business is not a separate legal person.
Organisation number 936 378 625
Jerpefaret 4B, 0788 Oslo, Norway
[[FOUNDER: decide whether the owner's name appears in the seller block]]

Privacy contact: [[FOUNDER: privacy contact address]]

HCG Payments, which handles checkout for the Store, and HCG Connect, which handles HCG accounts, are internal services
of HAKMI CAPITAL GROUP. They are not separate companies, so the same controller is responsible for them.

## 2. Reading this policy is not consent

This policy is information, not an agreement. Reading it, scrolling past it or ticking a box that says you have seen
it does not mean that you consent to anything, and we do not treat it as consent. Each purpose below has its own
legal basis. None of the processing in this policy is based on consent today. If we ever want to rely on consent, we
will ask for it separately and clearly, and you will be able to withdraw it as easily as you gave it.

## 3. What this policy covers

- Visiting HCG Store and downloading free items without an account.
- Signing in to the Store with an HCG Connect account, your library, and downloads.
- Buying without an account ("guest purchases"), payment, the licence you receive, and downloads after purchase.
- Getting a purchase back in another browser ("recovery").
- Optionally linking a guest purchase to an HCG Connect account ("claiming").
- Refunds, lost payment disputes and licence revocation.
- Privacy requests, security, logs and backups.
- The HCG LifeOS app, including its optional sign-in and sync.

It does not cover pages or services run by others, such as Stripe's payment page, which have their own policies.

Guest purchases and payments are not open yet. The Store currently runs them in test mode only. This policy
describes how they will work when they open.

## 4. What we use your data for, and why we may

| Purpose | Data | Legal basis (GDPR) |
| --- | --- | --- |
| Showing the website and protecting it against abuse | Your IP address and basic request information, held briefly in the server's memory to limit how many requests one address can make | Legitimate interests (Art. 6(1)(f)): keeping the service available and safe |
| Keeping you signed in | Your HCG account ID, email address, name, a hashed session reference and the sign-in tokens we receive from HCG Connect (stored encrypted) | Contract (Art. 6(1)(b)): you asked to use the Store with your account |
| Sign-in security log | Time, type and outcome of sign-in events, and your account ID | Legitimate interests (Art. 6(1)(f)): finding and stopping misuse of accounts |
| Showing your library and deciding what you may download | Your account ID; the answer from HCG Connect about what you are entitled to; short-lived download grants | Contract (Art. 6(1)(b)) |
| Taking a guest order | Your email address (stored encrypted, plus a keyed hash so we can find it), the order details, price, the terms version you accepted and when you agreed to immediate delivery | Contract (Art. 6(1)(b)) |
| Payment | Order reference, amount and your email address, passed to Stripe through HCG Payments so you can pay | Contract (Art. 6(1)(b)) |
| Keeping accounting records of sales | Order, amount, date, payment and refund results | Legal obligation (Art. 6(1)(c)) under the Norwegian Bookkeeping Act |
| Issuing your licence and letting you download | Licence ID, order reference, product and edition; a cookie in the browser you bought with; short-lived download grants | Contract (Art. 6(1)(b)) |
| Recovering a purchase | A keyed hash of the email address you enter, a one-time code (stored only as a hash), attempt counts and times | Contract (Art. 6(1)(b)) for buyers; legitimate interests (Art. 6(1)(f)) for addresses that turn out to have no purchase, so that the answer never reveals whether a purchase exists |
| Claiming a guest purchase into HCG Connect | Your account ID linked to the guest purchase, the time, and the version of the explanation you confirmed | Contract (Art. 6(1)(b)): it is a step you ask for [[COUNSEL: confirm that the claim confirmation is not relied on as consent under Art. 6(1)(a)]] |
| Refunds, payment disputes and revocation | Order status, refunded amount, dispute status, licence status | Contract (Art. 6(1)(b)); legal obligation for the accounting record (Art. 6(1)(c)); legitimate interests in defending against unjustified chargebacks (Art. 6(1)(f)) |
| Records of what you agreed to and were told | The documents, versions and statements shown at checkout, and any withdrawal notice | Legal obligation (Art. 6(1)(c)) and legitimate interests in proving what was agreed (Art. 6(1)(f)) |
| Answering privacy requests | Your request, our answers and who handled it | Legal obligation (Art. 6(1)(c), with Arts. 12 to 22) |
| Error logs | Error messages from the server; the Store does not write a request log and does not log IP or email addresses | Legitimate interests (Art. 6(1)(f)): running the service |
| Backups | A copy of the Store database, in which encrypted values stay encrypted | Legitimate interests (Art. 6(1)(f)): restoring the service after a failure |
| HCG LifeOS sync (optional) | See section 9 | Contract (Art. 6(1)(b)) |

We do not use analytics, advertising, tracking pixels, social-media plugins or profiling. The Store loads no
third-party scripts or fonts. We do not sell personal data and we do not use it to train AI models.

Where we rely on legitimate interests, we have weighed them against your interests, and you may object (section 12).

## 5. Buying without an account

You can buy with only an email address. You do not need an HCG Connect account, and we do not ask for your name,
postal address, phone number or date of birth. Card details go to Stripe, never to us.

When you start a purchase, we store your email address encrypted and create an order. After Stripe confirms payment,
the Store issues your licence and shows it on the completion page. The browser you bought with gets a purchase cookie
that lets it see the order, the licence and the downloads for 14 days.

Your licence key is signed by us and checked by the app on your own Mac, without contacting us. It does not contain
your name or email address. It does contain a licence ID and your order reference, which we can link to your order,
so we treat the licence as personal data about you. It also contains the time your payment was confirmed and, for a
Founding Player licence, the Founding Player keys.

When your Mac is online and holds a licence, LifeOS may download our public list of revoked licences, at most once a
day. The request carries no cookie, licence ID or other identifier; like any internet request, it reveals your IP
address to our server.

We plan to send you a receipt and other order messages by email. [[FOUNDER: name the email delivery provider and
where it processes data; no provider is set up yet, and the Store cannot send email today]]

## 6. Getting a purchase back

If you lose the purchase cookie, for example because you use another browser, you can enter the email address you
bought with. If a purchase exists, we send a one-time 8-digit code to that address. The code is valid for 15 minutes
and can be tried 5 times. The Store always gives the same answer, whether or not the address has a purchase, so no one
can use the form to find out what someone else has bought. A verified code gives your browser a recovery cookie for
30 minutes.

To make that work, we store a keyed hash of every address entered in the form, also when no purchase exists. We never
store the address itself or the code in readable form.

## 7. Linking a purchase to an HCG Connect account (optional)

Claiming is optional. If you are signed in to HCG Connect, you can link a guest purchase to your account. We record
your account ID against the purchase, the time and the version of the explanation you confirmed, and we give the
licence to your account in HCG's central licensing. After that, HCG's central licensing decides whether your access
is valid. Before a claim, the Store's own guest licensing does.

If you never claim a purchase, your purchase is not connected to any HCG account.

## 8. Refunds, disputes and revocation

Refunds are made by HCG, not in the Store. After a full refund, or if a card payment dispute is decided against us,
the Store revokes your licence: it is added to a signed list of revoked licence IDs, and if you had claimed the
purchase, the licence is also removed from your account. A partial refund does not remove access.

Revocation **never deletes, encrypts or locks your own data**. Your HCG LifeOS quests, progress and backups stay on
your Mac, readable and exportable. The app may stop offering the features the licence unlocked.

The revocation list contains only licence IDs, not names or email addresses.

## 9. HCG LifeOS

HCG LifeOS stores what you create on your own Mac, inside the app's macOS sandbox. Without optional sign-in, the app
sends nothing to HCG or anyone else: it has no analytics, no crash reporting, no advertising, no AI features and no
automatic update checks. HCG cannot see your local data.

Two features can send data, and both are off until you turn them on:

- **HCG Connect sign-in and sync.** Sign-in uses your system browser and the session is stored in the macOS Keychain.
  If you sign in and use sync, the app sends your quests to HCG, including titles, notes, descriptions, dates, status
  and the other details you entered, together with a random device ID and your Mac's computer name. Sign-in and sync are
  available only when HCG has set them up for your installation. Signing out or unlinking does not delete what was already sent;
  you can ask us to delete it (section 12). [[FOUNDER: decide how long synced data is kept and add deletion]]
- **Local sharing.** You can share selected quests with devices on your own network. The app then serves them from
  your Mac; nothing passes through HCG. Notes are not shared unless you choose to include them.

Your quests can contain anything you write, including information about your health. HCG LifeOS does not ask for
health data and does not read Apple Health. If you write health information and turn on sync, that information is a
special category of personal data. [[COUNSEL: decide the Art. 9(2) condition for synced content that may include
health information, for example explicit consent when sync is turned on, or excluding such content from sync]]

You can export your data from the app, and you can delete it by deleting it in the app or removing the app and its data.

## 10. Who receives your data

| Recipient | Role | What they receive | Where |
| --- | --- | --- | --- |
| Fly.io | Processor: hosts the Store | Everything the Store stores and its backups | Servers in Stockholm, Sweden; Fly.io is a US company |
| Supabase | Processor: hosts HCG Connect accounts, central licensing and LifeOS sync | Account data, licences linked to accounts, synced quests | [[FOUNDER: Supabase project region and contracting party]] |
| Stripe | [[COUNSEL: independent controller for payment and fraud prevention, or processor]] | Your email address, order reference, amount, and the card details you give Stripe directly | [[COUNSEL: Stripe contracting entity and transfer basis]] |
| Email delivery provider | Processor | Your email address and the message | [[FOUNDER: none chosen yet]] |
| GitHub | Processor for source code and release files | No customer data from the Store | — |
| Public authorities, courts, auditors | Independent recipients | Only what the law requires | Norway |

Data processing agreements with these processors: [[COUNSEL: confirm DPA status for each processor]]

Some of these companies are based in the United States. Where personal data can be accessed from outside the EEA,
we rely on [[COUNSEL: transfer mechanism for each recipient, for example the EU-US Data Privacy Framework or standard
contractual clauses]].

## 11. How long we keep data

| Data | How long |
| --- | --- |
| Accounting records of paid orders, payments and refunds | [[COUNSEL: confirm the period under the Bookkeeping Act (bokføringsloven) and which fields it covers]] |
| Your email address on a paid order | [[COUNSEL: whether the buyer's email is part of the accounting documentation]]; otherwise as long as you may need recovery, then deleted |
| Unpaid, expired or cancelled orders | [[FOUNDER: decide a short period]] |
| Recovery attempts, purchase and recovery sessions, download grants | [[FOUNDER: decide a short period]] |
| Store sessions and sign-in security events | [[FOUNDER: decide]] |
| Records of the terms you accepted and withdrawal notices | [[COUNSEL: limitation period for claims]] |
| Backups | The newest 14 daily backups and 14 days of storage snapshots |
| IP addresses for request limits | Only in the server's memory; never written to disk [[FOUNDER: add a fixed time limit]] |
| HCG LifeOS data on your Mac | Until you delete it |
| HCG LifeOS synced data | [[FOUNDER: decide]] |

The Store does not yet delete these records automatically. Retention rules must be in place before guest purchases open.

## 12. Your rights

You have the right to:

- get a copy of the personal data we hold about you and information about how we use it;
- have incorrect data corrected;
- have data deleted when we no longer need it or have no legal basis for it;
- have processing restricted while a question is being resolved;
- receive data you gave us in a machine-readable format and have it moved;
- object to processing based on legitimate interests;
- complain to the data protection authority.

Some data cannot be deleted while the law requires us to keep it, for example accounting records. We then keep it
only for that purpose. If we delete your email address, we can no longer help you recover a purchase, but the licence
you already have keeps working: deleting data never revokes a licence.

Deleting your HCG Connect account does not delete accounting records of your purchases.

**How to make a request:** contact [[FOUNDER: privacy contact address]]. If you bought as a guest, we will ask you to
prove that you can read the purchase email address, for example with a one-time code. [[FOUNDER: decide the guest
request procedure; there is no form for guests yet]] We answer within one month. If a request is complex, we may
extend this by up to two more months and will tell you why within the first month.

## 13. Complaints

If you think we process your data unlawfully, you can complain to Datatilsynet, the Norwegian Data Protection
Authority (www.datatilsynet.no). If you live in another EEA country, you can also complain to the authority there.
We would appreciate the chance to fix the problem first, but you do not have to contact us before complaining.

## 14. Security

We encrypt email addresses and sign-in tokens in the database, store codes and session tokens only as hashes, sign
licences and payment messages, use secure cookies that scripts cannot read, limit attempts, and serve the Store only
over HTTPS. No system is perfectly secure. If a breach is likely to put you at risk, we will tell you and Datatilsynet
as the law requires.

## 15. Automated decisions

We do not make decisions about you based solely on automated processing that have legal or similarly significant
effects. Revocation after a full refund or a lost dispute follows from the refund or the dispute result, which a
person decided. [[COUNSEL: confirm, including Stripe's fraud screening]]

## 16. Children

[[FOUNDER: decide the minimum age for buying and for HCG Connect accounts]]

## 17. Changes

We will publish changes to this policy on this page with a new version number and date. If a change matters for how
we use data you have already given us, we will tell you before it takes effect.
