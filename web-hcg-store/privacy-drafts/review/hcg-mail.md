# DRAFT: hcg-mail Privacy Policy

> **Draft, not published.** Will be published at `https://store.hakmicapitalgroup.com/privacy/hcg-mail` once the open questions are answered.
> Blocking questions: Q1, Q2, Q3, Q10, Q12, Q13, Q14, Q15 (see [STATUS.md](../STATUS.md)). Based on repository `F1r3srp3nt/HCG-Mail`, tag `v1.0.0.0-beta.1-windows-x64`, commit `90726ae21d42f25cdc5ca81d97ab334d5dd5dfce`.

Version 1.0 · effective 2026-12-01 · last updated 2026-12-01

**Controller:** ⟦Q1⟧ (trading as Hakmi Capital Group), org. no. 936 378 625, ⟦Q2⟧, Norway. Privacy contact: ⟦Q3⟧.

HCG Mail works on your computer and connects directly to your own mail servers. It sends no e-mail, account data or usage to Hakmi Capital Group.

## What this notice covers

This notice covers the HCG Mail app for Windows, Public Beta 1.0.0-beta.1, the version distributed through HCG Store. HCG Mail for macOS and iOS are not distributed yet; this notice will be updated before they are.

Downloading HCG Mail through HCG Store, and signing in to HCG Store, are covered by HCG Store's Privacy Policy (https://store.hakmicapitalgroup.com/privacy).

## Who is responsible

HCG Mail is published by ⟦Q1⟧, trading as Hakmi Capital Group, organisation number 936 378 625, ⟦Q2⟧, Norway. Privacy questions: ⟦Q3⟧.

HCG Mail works on your computer and connects directly to the mail servers you choose. It does not send your e-mail, contacts, account details or usage to Hakmi Capital Group: the app has no HCG server, no telemetry, no analytics, no crash reporting, no advertising and no AI features. Your mail provider (for example your web host or e-mail company) is responsible for the mail it stores and processes for you, under its own privacy policy.

## What we process, why, and on what legal basis

Because the app sends nothing to Hakmi Capital Group, HCG processes no personal data through HCG Mail itself. What the app keeps on your own computer, and what it sends to other parties when you use it, is described here so you know where your data is.

**What HCG Mail keeps on your computer and sends to others**

| What | Where it is kept or sent | Details |
| --- | --- | --- |
| Your accounts | On your computer: accounts.json in %LOCALAPPDATA%\HCG\HCG Mail | Account name, e-mail address, user name and server settings. It does not contain your password. |
| Passwords | On your computer: Windows Credential Manager, entries named "HCG Mail/…" | Stored by Windows for your user account on this computer and not roamed. HCG Mail adds no encryption of its own. |
| Your e-mail | Stays on your mail server | Messages and attachments are not saved to disk by HCG Mail, apart from attachments you choose to save. Recently opened messages are kept in memory only while the app runs. |
| Sending history | On your computer: delivery-history.json | The last 300 messages you sent: time, sending account and address, outgoing server, Message-ID, number of recipients, priority and the server's reply (up to 300 characters, which can include a refused recipient's address). You can clear it in Mail Health. |
| Settings | On your computer: settings.json | Theme, download folder, display options and similar preferences. |
| Log files | On your computer: logs folder, one file per day, deleted after 7 days | Technical events and errors. E-mail addresses are shortened to their domain, passwords and tokens are removed, and subjects, message text and recipient lists are never logged. |
| Your mail servers | Sent to the IMAP and SMTP servers you enter | Your user name and password, and your messages, over encrypted connections only (TLS 1.2 or 1.3; the app never falls back to an unencrypted connection). When sending, HCG Mail introduces itself to your outgoing server with your computer's local network address on that connection (not its name); mail servers may record it in message headers. |
| Name lookups and checks | Your network's DNS resolver; Windows' certificate checks | The connection test and Mail Health look up DNS records for the servers and domains involved. Windows checks whether server certificates have been revoked. |
| Images in e-mails | The sender's web server, only if you allow it | Remote images are blocked by default, and tiny tracking images are removed. If you load images, the server hosting them can see your IP address and that you opened the message. |
| Links | Your web browser | A link opens in your browser only when you click it, and HCG Mail asks you to confirm first by default. |

This Public Beta supports mail accounts with a user name and password (IMAP and SMTP). Microsoft and Google sign-in are not set up in it. ⟦Q13⟧

If you contact Hakmi Capital Group about HCG Mail, we process what you send us to answer you: ⟦Q14⟧ ⟦Q10⟧

## Service providers and recipients

HCG Mail uses no service providers of Hakmi Capital Group and sends no data to HCG. The only parties it contacts are the ones listed in the table above: your mail servers, your DNS resolver, certificate services used by Windows, and, only when you allow it, the servers hosting images in a message.

## Transfers outside the EEA

Hakmi Capital Group transfers no personal data from HCG Mail, inside or outside the EEA. Where your mail provider stores your mail is set by that provider.

## How long we keep it

- Accounts, settings and passwords stay on your computer until you remove the account in HCG Mail. Removing an account deletes its entry, its sending history and its stored password. It does not delete mail on your server.
- Sending history: the last 300 sends; you can clear it at any time in Mail Health.
- Log files: deleted automatically after 7 days.
- Uninstalling HCG Mail does not remove the settings and log folder (%LOCALAPPDATA%\HCG\HCG Mail) or the Credential Manager entries. To remove everything, delete that folder and the "HCG Mail/…" entries in Windows Credential Manager. ⟦Q15⟧

## Your rights

Everything HCG Mail keeps is on your own computer, where you can read, change or delete it yourself as described above. For anything you have sent to Hakmi Capital Group, you may ask for access, correction, deletion, restriction or a portable copy, and you may object, under the GDPR and the Norwegian Personal Data Act: ⟦Q3⟧. For mail stored by your mail provider, contact that provider.

## Questions and complaints

Contact us first at ⟦Q3⟧. You may also complain to Datatilsynet, the Norwegian Data Protection Authority (https://www.datatilsynet.no), or to the data protection authority where you live or work.

## Changes to this notice

Before HCG Mail adds anything that changes this notice, such as Microsoft or Google sign-in, or versions for macOS and iOS, we update it, give it a new version number and date, and record the change in the version history below. The address of this notice does not change.

## Version history

| Version | Date | Changes |
| --- | --- | --- |
| 1.0 | 2026-12-01 | First version, for HCG Mail for Windows Public Beta 1.0.0-beta.1. ⟦Q12⟧ |

_Required sections: scope, controller, processing, providers, transfers, retention, rights, complaints, changes._
