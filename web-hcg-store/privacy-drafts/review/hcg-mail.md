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

HCG Mail works on your computer and connects directly to the mail servers you choose. It does not send your e-mail, contacts, account details or usage to Hakmi Capital Group: the app has no HCG server, no telemetry, no analytics, no crash reporting, no advertising and no AI features. (Windows itself may report a program crash to Microsoft, depending on your Windows settings.) Your mail provider (for example your web host or e-mail company) is responsible for the mail it stores and processes for you, under its own privacy policy.

## What we process, why, and on what legal basis

Because the app sends nothing to Hakmi Capital Group, HCG processes no personal data through HCG Mail itself. What the app keeps on your own computer, and what it sends to other parties when you use it, is described here so you know where your data is.

**What HCG Mail keeps on your computer and sends to others**

| What | Where it is kept or sent | Details |
| --- | --- | --- |
| Your accounts | On your computer: accounts.json in %LOCALAPPDATA%\HCG\HCG Mail | Account name, e-mail address, user name and server settings. It does not contain your password. |
| Passwords | On your computer: Windows Credential Manager, entries named "HCG Mail/…" | Stored by Windows for your user account on this computer and not roamed. HCG Mail adds no encryption of its own. |
| Your e-mail | Stays on your mail server | Messages and attachments are not saved to disk by HCG Mail, apart from attachments you choose to save. Recently opened messages are kept in memory only while the app runs. |
| Sending history | On your computer: delivery-history.json | The last 300 send attempts across all your accounts, including failed and refused ones: time, sending account and address, outgoing server, Message-ID, number of recipients, priority and the server's reply (up to 300 characters, which can include a refused recipient's address). You can clear an account's history in Mail Health. |
| Settings | On your computer: settings.json | Theme, download folder, display options and similar preferences, the account you used last, and the names (never the contents) of stored passwords that Windows has not yet let HCG Mail delete. |
| Log files | On your computer: logs folder, one file per day | Technical events and errors: account IDs, server names and ports, numbers of recipients, and error details, which can include replies from your mail servers, server names, e-mail domains and file paths. The part of an e-mail address before the @, passwords and tokens are removed. HCG Mail's own log messages do not include subjects or message text. Files older than 7 days are deleted the next time HCG Mail starts. |
| Your mail servers | Sent to the IMAP and SMTP servers you enter | Your user name and password, and your messages, over encrypted connections only (TLS 1.2 or 1.3; TLS 1.2 only on Windows 10 versions before build 22000; the app never falls back to an unencrypted connection). When sending, HCG Mail introduces itself to your outgoing server with your computer's local network address on that connection (not its name); mail servers may record it in message headers. |
| Name lookups and checks | Your network's DNS resolver; certificate authorities, through Windows | The connection test and Mail Health look up DNS records for the servers and domains involved. During encrypted connections Windows contacts the certificate authorities named in the servers' certificates to check whether they have been revoked. |
| Images in e-mails | The sender's web server, only if you allow it | Remote images are blocked by default. If you load images for a message, or turn on loading them automatically, all its images load, including tracking images, and the servers hosting them can see your IP address and that you opened the message. Images over plain http are loaded too. |
| Links | Your web browser | A link opens in your browser only when you click it, and HCG Mail asks you to confirm first by default. Reference links in Mail Health open the same way. |

This Public Beta supports mail accounts with a user name and password (IMAP and SMTP). Microsoft and Google sign-in are not set up in it: the sign-in buttons are shown but cannot complete, unless you set your own sign-in client IDs in environment variables before starting the app, in which case HCG Mail connects to Microsoft or Google for you. ⟦Q13⟧

If you contact Hakmi Capital Group about HCG Mail, we process what you send us to answer you: ⟦Q14⟧ ⟦Q10⟧

## Service providers and recipients

HCG Mail uses no service providers of Hakmi Capital Group and sends no data to HCG. The only parties it contacts are the ones listed in the table above: your mail servers, your DNS resolver, certificate authorities contacted by Windows, and, only when you allow it, the servers hosting images in a message. Links and Mail Health reference sites are opened by your browser. A troubleshooting option started from the command line (--diagnose-tls) connects to the server you name.

## Transfers outside the EEA

Hakmi Capital Group transfers no personal data from HCG Mail, inside or outside the EEA. Where your mail provider stores your mail is set by that provider.

## How long we keep it

- Accounts, settings and passwords stay on your computer until you remove the account in HCG Mail. Removing an account deletes its entry, its sending history and its stored password (if Windows refuses, HCG Mail tries again at every start). It does not delete mail on your server, earlier log lines that mention the account, the record of the account you used last, backups of files HCG Mail could not read (named *.corrupt-…), or attachments you saved.
- Sending history: the last 300 send attempts across all accounts; you can clear an account's history at any time in Mail Health.
- Log files: files older than 7 days are deleted the next time HCG Mail starts. If you stop using HCG Mail, they stay until you delete them.
- HCG Mail is a single program file with no installer or uninstaller. Deleting HCGMail.exe does not remove the settings and log folder (%LOCALAPPDATA%\HCG\HCG Mail), the "HCG Mail/…" entries in Windows Credential Manager, attachments you saved, or the folder %TEMP%\.net\HCGMail, where the program unpacks its own libraries. To remove everything, delete those too. ⟦Q15⟧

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
