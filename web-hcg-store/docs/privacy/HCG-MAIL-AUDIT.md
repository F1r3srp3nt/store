# HCG Mail for Windows 1.0.0-beta.1: privacy audit of the released file

Audit date 2026-12-09. Static review only: the binary was never executed, and no repository was modified.
Machine-readable version: `hcg-mail-audit-findings.json` in this folder. Prepared with AI assistance; a person must review it before any of it is approved. Paths are relative to the repo root at commit 90726ae.
`D/` = `HCG Mail Project/Desktop/`, `S/` = `HCG Mail Project/Desktop/src/`.

## 1. What was audited

| Item | Value |
|---|---|
| Store release | `rel-bc6c2096b73a977f`, 1.0.0-beta.1, build 1.0.0.0, beta, Windows x64, portable-app, unsigned |
| File | `HCGMail.exe`, 119,023,581 bytes, SHA-256 `0424c7c6…2202fdf` |
| Downloaded from | `github.com/F1r3srp3nt/HCG-Mail/releases/download/v1.0.0.0-beta.1-windows-x64/HCGMail.exe` |
| Download check | Same size, same SHA-256 as the Store file |
| Source tag | `v1.0.0.0-beta.1-windows-x64`, a lightweight tag on commit `90726ae21d42f25cdc5ca81d97ab334d5dd5dfce` (also tagged `v1.0.0-beta.1-macos-arm64`) |
| Runtime | .NET 10.0.14 self-contained single-file bundle (v6, 230 entries), Avalonia 12.2.0 UI. **No WebView2.** |

### Linking the binary to the source: consistent with the tagged commit, but not proven

- **GitHub API.** `gh api …/releases` returned HTTP 403 in the audit environment. I could not read the release body, its asset digest or its
  `target_commitish`. I downloaded the asset anonymously from its public release URL instead, and its hash matched the Store file.
- **Tag.** `git ls-remote` confirms that the tag points to 90726ae. The `Desktop/src` tree (`dc07a851…`) is the same at 9e24860,
  7ff2e88 and 90726ae.
- **Code match.** I extracted the bundle and compared string literals. Of the 941 literals in `Desktop/src` at 90726ae, 873 occur
  in the bundled `HCG*.dll` files; the rest are artefacts of my extraction regex. The literals and identifiers added by
  later commits are absent: a095331's welcome text, `AccountHealth`, `AutosaveAsync`, `AccountSignature`, `WelcomeScroller`,
  and so on. 90726ae's welcome text is present.
- **Differences from the tagged source:**
  - The assemblies report version 1.0.0 / 1.0.0.0, but `D/Directory.Build.props:9` at the tag says `0.1.0`. The build
    overrode the version.
  - The embedded debug-symbol paths point to an HCG Executable Maker workspace on a Mac.
    So the file was built locally with HCG Executable Maker on macOS, not by CI or `scripts/publish-windows.*` (those pass
    `-p:DebugType=none`). Whether that workspace had uncommitted changes cannot be known.
  - No commit hash is embedded (`Directory.Build.props:14`), and I did not attempt a reproducible rebuild.
- **CI.** `.github/workflows/release-windows.yml:9` runs on any pushed `v*` tag. I could not check whether it ran for this tag.
- **Side note.** The debug-symbol paths in the binary include the builder's macOS user folder. Executable Maker could
  strip or map these paths (`-p:PathMap`) in future builds.

## 2. Answers

| ID | Question (short) | Answer |
|---|---|---|
| Q-A | Does personal data reach HCG infrastructure? | **no** |
| Q-B | Are credentials kept only in OS-protected storage? Is OAuth reachable? | **yes** (OAuth is off; it can be switched on with environment variables) |
| Q-C | Is e-mail content cached on disk? | **no** (send metadata is kept; WebView2 does not apply) |
| Q-D | Are attachments written anywhere except where the user saves them? | **no** |
| Q-E | Do logs contain personal information? | **yes** |
| Q-F | Does the app transmit crash reports? | **no** (Windows Error Reporting is OS behaviour) |
| Q-G | Analytics or telemetry? | **no** |
| Q-H | Update checks to HCG or any endpoint? | **no** |
| Q-I | Do dependencies process personal data? | **yes** (locally) |
| Q-J | Does account removal delete all of that account's local data? | **no** |
| Q-J2 | Does this release have an installer or uninstaller? | **no** |
| Q-K | AI processing? | **no** |
| Q-L | Advertising or tracking by the app? | **no** |
| Q-M | Elevated or special permissions? | **no** |
| Q-N | Age gating? | **no** |
| Q-O | International transfers by HCG? | **no** |

### Q-A: HCG infrastructure (no)

No code path contacts an HCG host.

- `S/HCG.Mail.Core/Integrations/IHcgIntegration.cs:3-17` is an extension point with no implementation.
- The composition root (`S/HCG.Mail.App/AppServices.cs:70-100`) registers only MailKit, DnsClient, a TCP probe,
  `RemoteImageLoader`, and unconfigured Microsoft/Google sign-in.
- I searched every URL literal in the source and found no HCG host.
- I searched all 230 bundled files and the exe, as ASCII and UTF-16, for `hakmicapitalgroup`, `fly.dev`, `supabase.co`
  and `hcg-store`. None occur.

The full list of destinations is in §3.

### Q-B: Credentials and tokens (yes, OS-protected only)

**Passwords.**
- Each password is a Windows Credential Manager generic credential named `HCG Mail/account:<random GUID>`
  (`S/HCG.Mail.Infrastructure/Credentials/WindowsCredentialVault.cs:17-19,64-73`).
- It uses `CRED_PERSIST_LOCAL_MACHINE`: it belongs to this Windows user on this computer and is not roamed.
- Windows provides the protection; HCG Mail adds no encryption of its own.
- One credential serves both IMAP and SMTP, and `accounts.json` contains no password.

**OAuth code exists but is not configured in the release.**
- If enabled, the Google refresh token would be stored as `HCG Mail/oauth:google:<sub>`
  (`S/HCG.Mail.Infrastructure/Google/GoogleOAuth.cs:146`).
- If enabled, MSAL tokens would be stored in `msal-token-cache.bin`, protected by DPAPI, in the data folder. There is no
  plaintext fallback (`S/HCG.Mail.Infrastructure/Microsoft/MsalMicrosoftAuth.cs:215-234`).
- In the binary, the `AssemblyMetadata` values `HcgMicrosoftClientId`, `HcgGoogleClientId` and `HcgGoogleClientSecret`
  in `HCGMail.dll` are all empty, so sign-in is not set up.

**How OAuth could still become reachable.**
- The "Add Microsoft/Google account" buttons are still shown, because `SignInPresentation.Default` offers unconfigured
  providers (`S/HCG.Mail.Presentation/Services/SignInPresentation.cs:10`). They open a "not set up" dialog.
- At runtime the app reads the environment variables `HCG_MAIL_MICROSOFT_CLIENT_ID` and `HCG_MAIL_GOOGLE_CLIENT_ID` +
  `HCG_MAIL_GOOGLE_CLIENT_SECRET` before the build values (`MsalMicrosoftAuth.cs:14,22-29`,
  `GoogleAuthOptions.cs:13-14,54-61`). The variable names are present in the binary.
- So a user who sets these variables can enable Microsoft or Google sign-in.

### Q-C: Local caching of mail (no)

**What the app does not write.**
- None of the app's file writes contains message bodies, attachments or a search index. I checked every `File.*`,
  `FileStream` and `GetTempPath` use in the source.
- Search runs on the server with IMAP SEARCH (`S/HCG.Mail.Email/Imap/MailKitMailSession.cs:112-121`).
- Drafts are appended to the server's Drafts folder (`MailKitMailSession.cs:267-272`).

**What is kept in memory.**
- Up to 6 parsed messages per IMAP account (`MailKitMailSession.cs:35,49`).
- Remote images, when loaded, are held in memory only (`RemoteImageLoader.cs:50-60`).

**Exception: `delivery-history.json` keeps send metadata.** Each record holds the account address, SMTP host, Message-ID,
recipient count, priority, and the server reply (up to 300 characters). A rejection reply can contain a recipient's address.

**WebView2: not applicable.** There is no WebView2 package or assembly. HTML is rendered in-process by Avalonia.HtmlRenderer,
so there is no user-data folder, cookie store or image cache.

**Not verified by execution:** MailKit/MimeKit internal buffering, and OS paging or hibernation files.

### Q-D: Attachments (no)

- **Saving.** Attachments are only saved, never opened (`S/HCG.Mail.Presentation/ViewModels/MainWindowViewModel.cs:641-695`).
  - The default destination is Downloads; the user can choose another folder or ask to be prompted each time.
  - The file name is sanitized and made unique (`S/HCG.Mail.Core/Mail/AttachmentFileNames.cs`).
  - Executable file types require a confirmation first.
- **Temporary files.** Data streams to `<name>.hcgpart` in the destination folder and is then renamed. A `finally` block
  deletes the `.hcgpart` file if anything fails. No temp folder is used.
- **Cleanup.** Saved files stay until the user deletes them; removing the account does not remove them.
- **No Mark-of-the-Web.** The app does not add a `Zone.Identifier` to saved files.
- **Outgoing attachments** are read from the files the user picks and are not copied.

### Q-E: Logs (yes)

**Location:** `%LOCALAPPDATA%\HCG\HCG Mail\logs\hcg-mail-YYYYMMDD.log`, at Information level and above (`AppServices.cs:36-51`).

**What HCG Mail's own log messages contain:**
- random account IDs
- IMAP `host:port` (`MailKitMailSession.cs:416`)
- recipient counts (`:218`)
- error kinds and exception type names

**What errors add:** the full exception text and stack trace (`FileLoggerProvider.cs:38-43`).

**Redaction** (`LogRedactor.cs:106-133`):
- e-mail addresses become `***@domain`
- Bearer tokens, JWTs, SASL/AUTH payloads and `password=`/`token=` values are removed
- host names, e-mail domains, server reply text and any file paths in exception messages are kept

**Retention** (`FileLoggerProvider.cs:14,23,64-77`): only when the app starts, it deletes files last written more than 7
days ago. Nothing is deleted while the app is not started.

Logs are never transmitted.

### Q-F: Crash reports (no)

- There is no crash SDK and no upload code. Unhandled exceptions are logged locally and shown to the user
  (`S/HCG.Mail.App/App.axaml.cs:65-84`).
- The binary contains no Sentry, AppCenter, Application Insights, Bugsnag or Raygun.
- **OS behaviour, not the app's:** if the process terminates on an unhandled exception, Windows Error Reporting may send
  data to Microsoft, depending on Windows settings.

### Q-G: Analytics and telemetry (no)

- No analytics or telemetry SDK in the source or the binary. Settings › About says "No telemetry"
  (`S/HCG.Mail.App/Views/SettingsWindow.axaml:240`).
- **Library note (MSAL):** it includes OpenTelemetry instrumentation, but the app has no exporter. When MSAL is used, it
  sends its standard `x-client-*` headers to Microsoft. MSAL is reachable only through the environment variables in Q-B.

### Q-H: Update checks (no)

- No update URL in the source.
- No Squirrel, Velopack or NetSparkle in the binary.
- The Store notes say: "a new version is a new download".

### Q-I: Dependencies (yes, local processing)

See the table in §5. MailKit/MimeKit, HtmlSanitizer/AngleSharp, Avalonia.HtmlRenderer, BouncyCastle (DKIM check in Mail
Health), DnsClient and Microsoft.Extensions.Logging all handle personal data, and all of them do it locally.

**Finding: Avalonia.HtmlRenderer 12.0.0 contains oEmbed fetch code.**
- For `<iframe>` elements, the library would contact YouTube, Twitter, Instagram, Reddit, Bluesky, Threads and TikTok
  endpoints (strings in `Avalonia.HtmlRenderer.dll`).
- HCG Mail's sanitizer removes iframe, frame, object and embed together with their content before rendering
  (`S/HCG.Mail.Email/Html/MailHtmlSanitizer.cs:19-42`; covered by `HtmlSanitizerTests.cs:14`).
- So the code is not reachable from message HTML. This conclusion comes from the source and tests, not from running the app.

### Q-J: Account removal (no, not everything is deleted)

Removal (`MainWindowViewModel.cs:875-981`) does the following after the user confirms:
1. Rewrites `accounts.json` without the account.
2. Closes the account's connection.
3. Clears the account's records in `delivery-history.json`.
4. Deletes its Credential Manager entry (or its Google token / MSAL entry, if configured).

If a credential deletion fails, the key name is saved in `settings.json` `PendingCredentialDeletions` and retried at each
start (`:1020-1037`). Nothing is deleted on the mail server.

**What remains:**
- log lines with the account ID and server host, until a later start's 7-day cleanup
- `settings.json` `LastAccountId`, which may still name the removed account; no code clears it
- pending-deletion key names
- any `*.corrupt-*` backups (`S/HCG.Mail.Infrastructure/Storage/JsonFile.cs:24-28`)
- saved attachments

### Q-J2: Installer / uninstaller (no)

- The Store lists the release as `kind: portable-app`.
- The exe is a .NET single-file host plus its bundle. It contains no Inno Setup or other installer and registers nothing
  in Apps & features.
- The repo's packaging can build an installer, but only with `--installer` (`D/scripts/maker/package-windows.cs.template:33,70-75`).
  That is not this file.
- "Uninstalling" therefore means deleting `HCGMail.exe`. Everything in §4 stays behind.

### Q-K to Q-O

- **Q-K (AI): no.** No AI or LLM code or endpoint in the source or the binary.
- **Q-L (advertising and tracking): no.**
  - The app has no ad or tracking SDK.
  - Remote images are blocked by default (`AppSettings.cs:35-39`).
  - Remote stylesheets, fonts and CSS backgrounds are always blocked (`MessageBodyView.axaml.cs:56-61`, `MailHtmlSanitizer.cs:126-139`).
  - Once the user allows images, tracking pixels are fetched too, and plain `http` images are allowed.
- **Q-M (permissions): no.**
  - The manifest has no `requestedExecutionLevel`, so the app runs as the invoking user (checked in the source and in
    the exe's resources).
  - It uses: network, the user profile folder, Credential Manager, the default browser for clicked links, Explorer for
    "show saved file", and the clipboard for Mail Health "copy report".
  - It does not use the camera, microphone, location or contacts.
- **Q-N (children): no.** There is no age gate or child-specific handling.
- **Q-O (international transfers): no.** HCG receives nothing from the app, so HCG makes no transfers. Mail goes to the
  user's own provider, and to Microsoft or Google only if the user enables them.

## 3. Network destinations

| Destination | When | What |
|---|---|---|
| User's IMAP server | At start (Connect on startup is on by default), refresh (automatic refresh is off by default), reading, search, moving, drafts, Sent copies, connection test | Credentials over TLS, mailbox operations |
| User's SMTP server | Sending and connection test | EHLO with the local IP literal (e.g. `[192.168.1.20]`), credentials, the message. Message-ID uses the account's domain. |
| System DNS servers | Resolving hosts; Mail Health and connection-test lookups (TXT/MX/A/AAAA/PTR, DKIM keys) | The user's domain and server names |
| CRL/OCSP endpoints of the servers' certificate authorities | TLS handshakes; revocation checking is on, and Windows makes the requests | Certificate status requests (reveal the user's IP address) |
| Hosts of remote images | Only after "Load images", or when automatic loading is enabled (off by default) | GET with User-Agent `HCGMail/0.1`, no cookies; reveals IP address and time of opening |
| URLs the user clicks | Links in messages (a confirmation is shown by default); six Mail Health reference sites | Opened by the browser, not the app |
| `--diagnose-tls` target and its revocation URLs | Command-line switch only | TLS handshake and HTTP GET |
| login.microsoftonline.com, graph.microsoft.com | Only if `HCG_MAIL_MICROSOFT_CLIENT_ID` is set | Sign-in in the system browser, tokens, mail |
| accounts.google.com, oauth2.googleapis.com, gmail.googleapis.com | Only if the Google ID and secret variables are set | Sign-in, tokens, mail |
| 127.0.0.1 / localhost | Only during OAuth sign-in | Local redirect |
| Any HCG host | Never | — |

## 4. Where the app writes

**Data folder:** `%LOCALAPPDATA%\HCG\HCG Mail\`, or the folder in `HCG_MAIL_DATA_DIR`. It contains:
- `accounts.json`: no passwords
- `settings.json`
- `delivery-history.json`
- `logs\hcg-mail-YYYYMMDD.log`
- `*.corrupt-<timestamp>` files: only after a parse failure, never deleted
- transient `.<file>.<guid>.tmp` files during saves
- `msal-token-cache.bin`: only if Microsoft sign-in is enabled
- `credential-store-check.txt`: only with `--check-credential-store`
- `tls-diagnosis-<host>-<port>.txt`: only with `--diagnose-tls`

**Credential Manager:**
- `HCG Mail/account:<id>`
- `HCG Mail/oauth:google:<sub>`: only if Google sign-in is enabled
- `HCG Mail/self-test:<guid>`: only during `--check-credential-store`, then deleted

**Attachments:** Downloads, or the folder the user chose. `.hcgpart` partial files are transient.

**.NET single-file extraction folder:** `%TEMP%\.net\HCGMail\<bundle id>\`, or `DOTNET_BUNDLE_EXTRACT_BASE_DIR`.
- The .NET host extracts the native Skia, HarfBuzz and ANGLE DLLs here. They contain no personal data.
- The bundle marks these DLLs as native binaries, and the exe contains `DOTNET_BUNDLE_EXTRACT_BASE_DIR`.
- The folder location comes from .NET documentation; I did not run the app to confirm it.

**Registry:** no registry writes in HCG Mail's code; a grep for "Registry" finds nothing. Avalonia and Windows behaviour was not verified.

**WebView2 folders:** none.

## 5. Dependencies (versions from `D/Directory.Packages.props`, confirmed by the bundled `HCGMail.deps.json`)

| Package | Version | Personal data? | What |
|---|---|---|---|
| MailKit | 4.18.2 | yes | IMAP/SMTP, credentials, messages |
| MimeKit | 4.18.2 | yes | MIME parsing and building, DKIM |
| BouncyCastle.Cryptography | 2.7.0 | yes | DKIM verification (Mail Health) |
| HtmlSanitizer | 9.2.1039 | yes | Message HTML |
| AngleSharp / AngleSharp.Css | 1.7.2 / 1.0.2 | yes | HTML/CSS parsing |
| Avalonia.HtmlRenderer | 12.0.0 | yes | Renders HTML; oEmbed code not reachable (iframes stripped) |
| Avalonia (+ Desktop, Fluent, Fonts.Inter, Skia, Win32…) | 12.2.0 | yes | Displays mail (in memory) |
| SkiaSharp / HarfBuzzSharp | 3.119.4 / 8.3.1.3 | yes | Rendering |
| DnsClient | 1.8.0 | yes | Mail Health DNS for the user's domain |
| Microsoft.Identity.Client (+ Extensions.Msal) / IdentityModel.Abstractions | 4.91.1 / 8.14.0 | yes, if enabled | Microsoft sign-in (off) |
| Microsoft.Extensions.Logging (+ Abstractions, Debug) | 10.0.14 | yes | Log content |
| Microsoft.Extensions.DependencyInjection / Options / Primitives | 10.0.14 | no | Composition |
| CommunityToolkit.Mvvm | 8.4.2 | no | MVVM helpers |
| Tmds.DBus.Protocol, MicroCom.Runtime, Avalonia.Angle.Windows.Natives | 0.94.1, 0.11.7, 2.1.27548 | no | Platform plumbing |
| .NET runtime (self-contained) | 10.0.14 | yes | Host, HTTP, TLS |

## 6. Corrections to `privacy-drafts/hcg-mail.json`

1. **basedOn: tag/commit.**
   - **Draft:** the release is built from tag `v1.0.0.0-beta.1-windows-x64`, commit 90726ae.
   - **Finding:** the tag and the code match is confirmed, but the binary reports 1.0.0 (the tag's source says 0.1.0) and
     was built by hand on macOS with Executable Maker.
   - **Correction:** say it was built from that source with a version override, not that it is an exact build of the tag.
2. **Uninstalling.**
   - **Draft:** "Uninstalling HCG Mail does not remove…"
   - **Finding:** this release has no installer or uninstaller.
   - **Correction:** say "HCG Mail is a single program file; deleting it does not remove…", and add saved attachments
     and `%TEMP%\.net\HCGMail` to the list of what stays.
3. **Log deletion.**
   - **Draft:** logs are "deleted after 7 days".
   - **Finding:** deletion happens only when the app starts, for files last written more than 7 days ago.
   - **Correction:** say logs older than 7 days are deleted the next time HCG Mail starts.
4. **What logs contain.**
   - **Draft:** subjects, message text and recipient lists are never logged.
   - **Finding:** HCG's own log messages do not include them, but logs include account IDs, server host:port, recipient
     counts, and full exception text and stack traces. Only e-mail local parts, tokens and passwords are redacted.
   - **Correction:** say that error details can include server replies, host names, e-mail domains and file paths.
5. **History.**
   - **Draft:** "the last 300 messages you sent".
   - **Finding:** it keeps the last 300 send attempts across all accounts, including failed, deferred and rejected ones.
   - **Correction:** describe it that way, and note that clearing in Mail Health works per account.
6. **TLS versions.**
   - **Draft:** "TLS 1.2 or 1.3".
   - **Finding:** Windows 10 builds before 22000 get TLS 1.2 only. Encryption is enforced, and revocation checking makes
     Windows contact the certificate authorities.
   - **Correction:** state the Windows 10 limit and mention the revocation requests.
7. **SMTP HELO.**
   - **Draft:** the app introduces itself with the local network address, not the computer name.
   - **Finding:** confirmed (`S/HCG.Mail.Email/Smtp/SmtpConnector.cs:34,46-57`). The Message-ID also uses the account's
     domain, not the computer name.
   - **Correction:** none needed.
8. **Remote images.**
   - **Draft:** "tiny tracking images are removed".
   - **Finding:** that happens only while images are blocked. After the user allows images, tracking pixels load, and
     plain http images are allowed.
   - **Correction:** remove or qualify the claim.
9. **Account removal.**
   - **Draft:** removal deletes the account, its history and its password.
   - **Finding:** correct, but some data remains (§2 Q-J), and a failed password deletion is retried at each start.
   - **Correction:** list what remains.
10. **Microsoft/Google.**
    - **Draft:** "not set up".
    - **Finding:** correct for the build values, but the buttons are visible and the environment variables in Q-B can
      enable sign-in.
    - **Correction:** mention both.
11. **Settings.**
    - **Draft:** lists preferences only.
    - **Finding:** `settings.json` also holds the last account ID and the key names of credentials waiting to be deleted.
    - **Correction:** add both.
12. **Parties contacted.**
    - **Draft:** lists the parties the app contacts.
    - **Finding:** links the user clicks and Mail Health reference sites are opened by the browser, and `--diagnose-tls`
      contacts the named host and its revocation URLs. No HCG host is contacted.
    - **Correction:** add these.
13. **Crash reporting.**
    - **Draft:** "no crash reporting".
    - **Finding:** true for the app. Windows Error Reporting may send data to Microsoft as OS behaviour.
    - **Correction:** add a note about Windows Error Reporting.
14. **Confirmed as written:**
    - passwords in Credential Manager, per user, not roamed, no extra encryption
    - recently opened messages held in memory only
    - link confirmation on by default
    - no HCG server, no telemetry, no analytics, no ads, no AI
