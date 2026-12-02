# DRAFT: HCG Store Privacy Policy

> **Draft, not published.** Will be published at `https://store.hakmicapitalgroup.com/privacy` once the open questions are answered.
> Blocking questions: Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q8, Q9, Q10, Q12 (see [STATUS.md](../STATUS.md)). Based on repository `F1r3srp3nt/store`, commit `1768176`.

Version 1.0 · effective 2026-12-01 · last updated 2026-12-01

**Controller:** ⟦Q1⟧ (trading as Hakmi Capital Group), org. no. 936 378 625, ⟦Q2⟧, Norway. Privacy contact: ⟦Q3⟧.

How HCG Store handles personal data when you browse, sign in, download apps and use the Control Center. HCG Store has no analytics, advertising or tracking.

## What this notice covers

This notice explains how HCG Store handles personal data: the website at https://store.hakmicapitalgroup.com, the HCG Store server behind it, signing in to HCG Store, My Library, downloads, the Control Center used by HCG staff, and HCG Store's service for the Sileo and Zebra package managers.

It does not cover what an app does once you install and use it. Each app has its own notice at https://store.hakmicapitalgroup.com/privacy/ followed by the app's name in the address, linked from every product page. It also does not cover your HCG account itself (creating it, your password, your organisation), which HCG Connect manages: ⟦Q9⟧.

## Who is responsible

The controller is ⟦Q1⟧, trading as Hakmi Capital Group, organisation number 936 378 625, ⟦Q2⟧, Norway.

Privacy questions and requests: ⟦Q3⟧.

## What we process, why, and on what legal basis

HCG Store has no analytics, advertising or tracking. The site loads nothing from other companies: its fonts and images are served by HCG Store itself, and its Content-Security-Policy only allows connections to HCG Store.

**Processing by HCG Store**

| Activity | Personal data | Purpose | Legal basis |
| --- | --- | --- | --- |
| Visiting the Store without signing in | Your IP address and the browser information every web request carries. HCG Store does not write them to a log. To limit downloads without an account to 20 per minute, it keeps the IP address in memory for at most one minute. | Delivering the site; preventing abuse of free downloads. | Legitimate interests (GDPR art. 6(1)(f)) ⟦Q10⟧ |
| Theme and visual effects | Your choice of theme and of visual effects, stored in your own browser (localStorage keys hcg-store.theme and hcg-store.effects). It is never sent to HCG Store. | Remembering how you want the Store to look. | Not sent to us; it stays on your device. |
| Signing in with HCG Connect | From HCG Connect: your HCG account ID, e-mail address and name. HCG's access and refresh tokens. A session cookie (__Host-hcg_store_session: an opaque random value, HttpOnly, Secure, SameSite=Lax). Session times (start, last activity, end). | Keeping you signed in and confirming your account with HCG. | Contract (art. 6(1)(b)): the service you ask for ⟦Q10⟧ |
| Sign-in records | Time, type of event (sign-in started, succeeded or refused, session ended), a short session reference, your HCG account ID and the outcome. | Security and investigating sign-in problems. | Legitimate interests (art. 6(1)(f)) ⟦Q10⟧ |
| My Library and access checks | Your HCG account ID and HCG's tokens, sent to HCG's account service. Its answers (your organisations, licences and permissions) are used for that request only and are not stored by HCG Store. | Showing what you own and deciding what you may download or do. | Contract (art. 6(1)(b)) ⟦Q10⟧ |
| Downloads | Downloads of free public files without an account: nothing about you is stored. Signed-in downloads: a short-lived download permission linked to your HCG account ID, the file and an expiry time, together with your HCG access token (encrypted) so that access can be checked again while the file downloads. | Delivering the file you asked for, only to someone allowed to have it. | Contract (art. 6(1)(b)) ⟦Q10⟧ |
| Package managers (Sileo, Zebra) | Only if you link a package manager to your HCG account: a link token (stored only as a hash), your HCG account ID, a keyed hash of the device identifier the package manager sends (not the identifier itself), the device model, the package manager's name, and creation, last-use and revocation times. Download permissions for each package, deleted 24 hours after they expire. | Letting your package manager install what you are entitled to, on the device you linked. | Contract (art. 6(1)(b)) ⟦Q10⟧ |
| Publishing and administration (HCG staff and publishers only) | The HCG account ID of whoever creates, uploads, submits, approves, publishes or changes a release or product page, with the time and what changed. A display name and designation set by the operator. For HCG's own signing checks, the GitHub username of the operator who ran the check. | Proving who published which file, keeping the software HCG Store distributes trustworthy, and holding people accountable for releases. | Legitimate interests (art. 6(1)(f)) ⟦Q10⟧ |
| Purchases | Payments are not switched on: HCG Store takes no payments and processes no payment data. This notice will be updated before that changes. | — | — |

## Service providers and recipients

- Fly.io, Inc. hosts the HCG Store server, its database, the files it distributes and its backups. The server and its storage volume are in Fly's Stockholm region (Sweden). Fly's network carries connections to it from wherever you are. ⟦Q8⟧
- HCG Connect and HCG's account service, both operated by Hakmi Capital Group, confirm who you are and what you may access. ⟦Q9⟧
- GitHub, Inc. runs HCG's operator workflows. When HCG checks the signature of a macOS file, the record names the GitHub user who ran the check. Customers' data is not sent to GitHub.
- Nobody else receives your personal data from HCG Store. HCG Store does not sell personal data or use it for advertising.

## Transfers outside the EEA

HCG Store's server and storage are in Sweden. Fly.io, Inc. is a company in the United States: ⟦Q8⟧. HCG Connect and HCG's account service: ⟦Q9⟧.

## How long we keep it

- Session cookie: up to 30 days, or 7 days without activity. Signing out ends the session at once.
- HCG's access and refresh tokens: encrypted (AES-256-GCM) while your session is active, and deleted when it ends.
- Session records after a session ends (account ID, e-mail address, name, times): ⟦Q4⟧.
- Sign-in records: ⟦Q5⟧.
- Unfinished sign-in attempts: deleted after 10 minutes.
- Download permissions: ⟦Q7⟧. Package-manager download permissions: 24 hours after they expire. Revoked package-manager links: ⟦Q7⟧.
- Publishing and administration records: ⟦Q6⟧. They cannot be changed or deleted, because they prove who published what.
- IP addresses used to limit downloads: in memory for at most one minute, never written to storage.
- Backups: the server writes a full backup every day and keeps the newest 14. Fly.io keeps a daily snapshot of the storage volume for 14 days. Data deleted from HCG Store can therefore remain in backups for up to about 14 days.

## Your rights

Under the GDPR and the Norwegian Personal Data Act you may ask for access to your personal data, correction, deletion, restriction of processing, and a copy of data you gave us in a portable format. You may object to processing based on legitimate interests. Records that prove who published software may be kept where the law allows, and we will tell you why.

Send requests to ⟦Q3⟧. You can end your HCG Store session yourself at any time by signing out. Your HCG account is managed by HCG Connect: ⟦Q9⟧.

## Questions and complaints

Contact us first at ⟦Q3⟧. You may also complain to Datatilsynet, the Norwegian Data Protection Authority (https://www.datatilsynet.no), or to the data protection authority where you live or work.

## Changes to this notice

When HCG Store's processing changes, for example before payments are switched on, we update this notice, give it a new version number and date, and record the change in the version history below. The address of this notice does not change.

## Version history

| Version | Date | Changes |
| --- | --- | --- |
| 1.0 | 2026-12-01 | First version. ⟦Q12⟧ |

_Required sections: scope, controller, processing, providers, transfers, retention, rights, complaints, changes._
