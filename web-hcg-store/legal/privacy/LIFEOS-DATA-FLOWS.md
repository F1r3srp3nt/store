# HCG LifeOS for macOS: data flows (evidence)

Status: **working document for founder and counsel review**, prepared with AI assistance on **2026-12-13**. It feeds
`PROCESSING-INVENTORY.md` (rows C3 and the LifeOS sections) and the drafts in `legal/documents/privacy-policy/`.

## 1. Method and limits

- **Static analysis only.** The LifeOS source at `main`, commit `3ea9df7` (version 0.2.0 in the Xcode project), was
  read: every Swift file under `Sources/` and `App/`, the two entitlements files, `Package.swift` and
  `App/LifeOS.xcodeproj/project.pbxproj`. Searches covered `URLSession`, `URLRequest`, `URL(string:`, `http`/`https`,
  WebSocket, the Network framework, `ASWebAuthenticationSession`, analytics, telemetry, crash reporting,
  Sparkle/update checks, CloudKit/iCloud/ubiquity, Keychain, HealthKit, location, contacts, calendar (EventKit),
  notifications, speech, audio, accessibility APIs, AI/LLM providers (OpenAI, Anthropic, local models, Core ML,
  Foundation Models, Natural Language) and `UserDefaults`.
- **The app was not built or run** (no macOS in this environment), no binary was inspected, and no network traffic was
  captured. LifeOS's own `docs/STATUS.md` says the SwiftUI layer (`LifeOSUI`) and the app targets have never been
  compiled in a verified way. Conclusions hold for the source at this commit only.
- Operating-system behaviour outside the app's code (Gatekeeper and notarisation checks, the system browser used for
  sign-in, Keychain, Spotlight) was not assessed.
- Scope is the macOS app (`hcg.lifeos`). The iOS **LifeOS Companion** in `Companion/` is a separate product and was not
  audited. Other branches were only compared by keyword count; they were not audited.
- Evidence references are `path:line` at `3ea9df7`, relative to the LifeOS repository root.

## 2. Build configurations that matter

| Item | Founder beta (target "LifeOS") | Public release (target "LifeOS Release") | Evidence |
| --- | --- | --- | --- |
| Bundle ID and name | `com.hakmicapitalgroup.lifeos`, "HCG LifeOS Beta" | `com.hakmicapitalgroup.lifeos.release`, "HCG LifeOS" | `App/LifeOS.xcodeproj/project.pbxproj:262-271, 324-333` |
| Compilation flag | `LIFEOS_FOUNDER_BETA` | none | `project.pbxproj:273, 304`; `App/LifeOS/LifeOSApp.swift:4-6, 17-21` |
| Founder's private data module (`LifeOSFounderData`) | Linked | **Not linked** | `project.pbxproj:28-35` (release frameworks: LifeOSUI, LifeOSCore only), `:37-45`; `Sources/LifeOSUI/LifeOSScene.swift:56-61` |
| Edition, Keychain service, share port | founderBeta; `…lifeos.founderbeta.hcgconnect`; port 7611 | release; `com.hakmicapitalgroup.lifeos.hcgconnect`; port 7612 | `Sources/LifeOSCore/Integrations/HCGConnect.swift:38-43`; `Sources/LifeOSCore/Share/ShareContract.swift:11` |
| Sandbox entitlements | App Sandbox; user-selected files read/write; **network client**; **network server** | Same | `App/LifeOS/LifeOS.entitlements`; `App/LifeOS/LifeOS-Release.entitlements` |
| Not requested | Camera, microphone/audio input, location, contacts, calendars, photos, iCloud/CloudKit, HealthKit, Apple Events | Same | Entitlements files (the beta file notes that audio input is "Not requested") |
| Hardened runtime | Yes | Yes | `project.pbxproj:259, 290, 321, 351` |
| Third-party packages | None (`Package.swift` declares no `.package` dependency) | None | `Package.swift` |
| `swift run LifeOSDevApp` | Unsandboxed development launcher, links founder data | — | `Package.swift`; not a customer build |

**The sandbox does not stop network use**: both builds hold `com.apple.security.network.client`. Whether data leaves
the Mac depends on the app's code and on the files described in §4, not on the sandbox.

## 3. Data stored on the Mac

Inside the App Sandbox, "Application Support" is the app's own container
(`~/Library/Containers/<bundle ID>/Data/Library/Application Support/`).

| What | Where | Content | Evidence |
| --- | --- | --- | --- |
| Main data | `HCG LifeOS/lifeos.json` | Quests (title, details, **notes**, **evidence**, category such as "Health", priority, dates, project, dependencies, subtasks, completion criteria), realms, XP ledger, statistics | `Sources/LifeOSCore/Persistence/JSONFileRepository.swift:12-32`; `Sources/LifeOSCore/Models/Quest.swift:33, 51`; `Sources/LifeOSCore/Models/QuestCategory.swift:12` |
| Backups | `HCG LifeOS/Backups/` (newest 30) | Copies of the data | `Sources/LifeOSCore/Persistence/BackupService.swift:16, 27, 72-75` |
| Checkpoints | `HCG LifeOS/Checkpoints/` | Exports made before change sets | `Sources/LifeOSUI/Store/LifeOSStore.swift:778-791` |
| Preferences | `UserDefaults` (one JSON value) | Theme, motion and similar settings | `Sources/LifeOSCore/Preferences/Preferences.swift:109-114`; `LifeOSStore.swift:91` |
| Sharing state | `HCG LifeOS/Sharing.json` | On/off, chosen profile, allowed categories, approved local apps | `Sources/LifeOSUI/Share/LocalShareServer.swift:50-53` |
| HCG Connect configuration (only if installed) | `HCG LifeOS/HCGConnect.json` | Public registration values (issuer, endpoints, client ID, redirect URI, workspace) and the approval flag | `Sources/LifeOSUI/Connect/HCGConnectModel+Live.swift:9-11`; `HCGConnect.swift:52-60` |
| Sync state (only if linked) | `HCG LifeOS/HCGSync.json` | Link (workspace ID and title, owner account ID, edition, time), random device ID, **computer name**, queued changes, conflicts | `Sources/LifeOSCore/Sync/SyncEngine.swift:174`; `Sources/LifeOSCore/Connect/HCGConnectModel.swift:546-552` |
| First-sync reports (only if linked) | `HCG LifeOS/first-sync-reports/` | Inventories before the first upload | `Sources/LifeOSCore/Persistence/BackupVerification.swift:73, 132` |
| HCG session (only if signed in) | macOS Keychain, service per edition, `AfterFirstUnlockThisDeviceOnly`, **not** synchronised via iCloud Keychain | HCG account ID, display name, e-mail, access and refresh tokens, expiry | `Sources/LifeOSCore/Connect/KeychainHCGSessionStore.swift:7-12, 48-49`; `HCGNativeSignIn.swift:394` |
| Files the user picks | Wherever the user saves them | Exports and imports through Open/Save panels | `Sources/LifeOSCore/Interchange/ImportExportService.swift:24`; entitlement `files.user-selected.read-write` |

## 4. Every outbound or inbound network flow

All HTTP traffic goes through one transport, `URLSessionHCGTransport`
(`Sources/LifeOSCore/Integrations/HCGNativeSignIn.swift:462-465`), created only in
`Sources/LifeOSUI/Connect/HCGConnectModel+Live.swift:14`. No other `URLSession`, `URLRequest`, WebSocket or
Network-framework client exists in `Sources/` or `App/`.

**Gate:** none of the HCG flows (N1-N7) can run unless `HCGConnect.json` exists in the data folder **and** carries an
approval (`founderApproval.approved` or `approvedByFounder`). At launch the app only restores a saved session when a
configuration is installed (`Sources/LifeOSUI/LifeOSScene.swift:69-85`). On macOS there is **no in-app way to install
it**: `installCentralConfiguration` exists (`HCGConnectModel.swift:411-413`) but only the iOS Companion calls it; on the
Mac the file must be placed in the sandbox container by hand. HCG's own release configuration embedded in the app says
the release edition is inactive and no customer workspace is provisioned
(`Sources/LifeOSCore/Integrations/HCGCentralConfigurations.swift:84-130`). The app also pins the identity issuer and the
LifeOS resource host it will accept (`Sources/LifeOSCore/Integrations/HCGTrustPolicy.swift:117-118`).

| # | Flow | Trigger | Destination | What is sent | What comes back / is kept | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| N1 | Discovery check | User presses "Sign In with HCG…" | HCG main site (beta host), LifeOS discovery document | Plain GET, no account data | Compared with the installed configuration; mismatch stops sign-in | `HCGNativeSignIn.swift:306-311, 404-416` |
| N2 | Sign-in in the system browser | Same | HCG Connect identity service (Supabase-hosted), authorisation endpoint, via `ASWebAuthenticationSession` with a **shared** browser session | Client ID, redirect URI, scopes `openid email profile offline_access`, PKCE challenge, state, nonce. The user types credentials into HCG's page, not into LifeOS | Authorisation code to `hcg-lifeos://auth/callback` | `HCGNativeSignIn.swift:215-231`; `Sources/LifeOSUI/Connect/BrowserAuthenticationAdapter.swift:29`; `HCGConnectModel+Live.swift:15-16` |
| N3 | Token exchange | After N2 | Identity token endpoint | Code, PKCE verifier, client ID, redirect URI | ID and access tokens (verified: issuer, audience, nonce, expiry, subject, client), refresh token; identity (account ID, name, e-mail) saved in the Keychain | `HCGNativeSignIn.swift:261-266, 379-402` |
| N4 | Account details (optional) | After N3 and on refresh, only if a userinfo endpoint is configured | Identity service | Access token | Name, e-mail, account ID | `HCGNativeSignIn.swift:313-319, 390-396` |
| N5 | Token refresh | Restoring a session at launch (configured only), before protected calls | Identity token endpoint | Refresh token, client ID | New tokens | `HCGNativeSignIn.swift:268, 418-433`; `HCGConnectModel.swift:455-457` |
| N6 | Sign-out | User signs out | Identity logout endpoint, only if configured | Access token; the identity project's public key in an `apikey` header | — (the Keychain item is deleted locally regardless) | `HCGNativeSignIn.swift:436-445` |
| N7 | LifeOS workspace API (`lifeos.v1`) | User actions only: "Check My LifeOS Workspace", "Back Up and Link", "Preview First Upload", "Back Up and Enable Sync", "Sync Now", conflict resolution | HCG main site (beta host), `/workspaces`, `/workspaces/{id}`, `/sync`, `/import-preview`, `/import` | Access token. Link: nothing uploaded. Sync and import: each changed quest as title, notes, description, status, priority, project, parent, due date, dependencies, **plus the full native LifeOS record** in `fields.source.lifeos` (evidence, subtasks, category, rewards, dates) **and** the device's random ID, **computer name** (`Host.current().localizedName`, up to 80 characters) and platform | Server records merged locally; receipts | `Sources/LifeOSCore/Sync/LifeOSV1Client.swift:47-54, 88-122`; `Sources/LifeOSCore/Sync/LifeOSV1Mapping.swift:6-11, 110-126, 136-153`; `LifeOSStore.swift:1125-1127`; `HCGConnectModel.swift:526-556, 573, 610, 723`; buttons `Sources/LifeOSUI/Connect/AccountConnectionsView.swift:36-39, 106, 245, 265, 283, 291` |
| N8 | Local sharing (`hcg.lifeos.share/1`) | **Inbound**, only after the user switches sharing on (off by default) and approves each app | Listener bound to `127.0.0.1` port 7612 (release), local connections only | To approved apps on the same Mac (first client: FR33D0M): quest ID, title, status, realm, category, project, tags, times; by default also descriptions, priorities, due dates, dependencies, completion times; **notes and evidence only if the user allows them** (off by default). Never XP. The HCG account ID is not sent; a hashed profile ID is | — | `Sources/LifeOSUI/Share/LocalShareServer.swift:166-175`; `Sources/LifeOSCore/Share/ShareContract.swift:34-50, 69-86, 121-147` |

**Not found anywhere in `Sources/` or `App/`:** analytics, telemetry, crash reporting, advertising identifiers,
update checks (no Sparkle or appcast), CloudKit/iCloud, HealthKit, location, contacts, calendars, notifications (on
macOS), microphone, speech recognition, camera, Apple Events, licence checks, and any call to an AI provider. The
frameworks imported are Foundation, SwiftUI, AppKit, Observation, UniformTypeIdentifiers, Security, CryptoKit,
Compression, AuthenticationServices and Network. The constant `knownBrowserLoginPage`
(`HCGConnect.swift:56`) is defined but not used to open a connection.

**There is no licence verification in the app.** No `hcg.license/1` parsing and no fetch of the Store's revocation list
exist at this commit, so licence revocation cannot affect the app today. When it is added, fetching the revocation list
will be a new network flow (the Store contract describes it as optional and best effort) and must be added here.

## 5. AI, accessibility and special-category (Art. 9) findings

| Topic | Finding | Evidence |
| --- | --- | --- |
| AI | **None active.** "AI Daily Briefing" and "AI Task Decomposition" exist only as protocols whose single implementation throws `unavailable`; the UI shows a locked "AI briefing" tag. No model, provider, key or endpoint exists | `Sources/LifeOSCore/Integrations/HCGIntegrations.swift:3-13, 115-135`; `Sources/LifeOSUI/Features/Daily/DailyMissionsView.swift:179` |
| Accessibility | Only standard SwiftUI accessibility labels for VoiceOver. No accessibility API use (`AXIsProcessTrusted`), no screen reading of other apps, no speech | `Sources/LifeOSUI/Navigation/RootView.swift:407` (example); keyword search |
| Mood | "Mood" appears only for the Companion's fox character Pip (`PipMood`), in the iOS Companion code, not as a user mood record | `Sources/LifeOSCompanionCore/Pip/PipBrain.swift:29-67` |
| Health and other sensitive content | A built-in quest category **"Health"**, and the editor suggests "Personal health" as an example project. Notes and evidence are free text. Users can therefore record health information, and potentially other special categories (for example notes about neurodivergence), about themselves | `QuestCategory.swift:12, 32`; `Sources/LifeOSUI/Features/Quests/QuestEditorView.swift:78`; `Sources/LifeOSUI/Components/ProjectLabel.swift:140` |
| Where it goes | Stays on the Mac by default. Leaves the Mac only (a) to HCG when the user links and syncs (N7, full native record including notes and evidence), or (b) to an approved local app when the user enables sharing and allows notes (N8) | §4 |

HCG does not seek special-category data, but **once sync is used HCG stores whatever the user writes**, including
health notes. `[[COUNSEL: whether Art. 9(2)(a) explicit consent, or another condition, is needed before the first
upload, and what the first-upload screen must say]]`.

## 6. Conclusion

**Default public release build (target "LifeOS Release", source `3ea9df7`): no personal data leaves the Mac.**
Confidence: **high for the source code, medium for a shipped binary** (not built, not run, no traffic capture, UI
layer never compiled).

The conclusion depends on these conditions:
1. No `HCGConnect.json` with an approval is present in the app's data folder. If one is placed there, the user can sign
   in (N1-N6) and, once HCG provisions a workspace, sync quests to HCG (N7). Today HCG's release configuration has no
   workspace and the release edition is inactive.
2. The build is the "LifeOS Release" target without `LIFEOS_FOUNDER_BETA` (the beta links the founder's private data
   module and uses the founder workspace configuration).
3. Local sharing stays off, or only approved local apps read it (N8). That traffic never leaves `127.0.0.1`.

So "all data stays local" is **not** a safe unconditional statement: the release app contains working sign-in and
sync code, holds the network-client entitlement, and its About screen claims "No accounts, no cloud, no analytics or
telemetry" and "Data stored only in your Mac's sandboxed app container"
(`Sources/LifeOSUI/Features/Settings/SettingsView.swift:631-633`), which stops being true once sign-in or sync is used.
The accurate statement is: *LifeOS works fully offline and sends nothing unless you choose to sign in with HCG Connect
and link a LifeOS workspace; then the quests you sync are stored by HCG.*

## 7. Draft product privacy declaration (`hcg.privacy-declaration` v1)

> **Release 1.0 (16 Dec 2026):** this 0.2.0 draft is superseded for LifeOS 1.0.0 by
> `docs/privacy/drafts/hcg-lifeos-macos-1.0.0.json`. In 1.0 the HCG Connect panes are hidden, and the app adds the
> Store price and revocation requests (`docs/privacy/LIFEOS-NETWORK-FLOWS.md`).

Shape: `src/domain/privacy-declaration.ts` and `docs/privacy/CONTRACTS.md` §1. It is **prepared, unreviewed** content
for HCG Store's review workflow; it is not added to `catalogue/privacy-declarations.json` (only an approval in HCG Store
puts a declaration there). Open points for the reviewer, kept out of the JSON so it stays valid:
`[[FOUNDER: release channel and version range]]`, `[[FOUNDER: add the identity issuer host to networkHosts]]`,
`[[FOUNDER: minimum age]]`, `[[COUNSEL: legal bases and Art. 9 position]]`.

The declaration separates **local application data** (topics `localProcessing`, `permissions`, `userControls`) from
**data sent to HCG infrastructure** (topics `serverProcessing`, `networkConnections`, `internationalTransfers`,
`retention`), which happens only when the user opts in.

```json
{
  "format": "hcg.privacy-declaration",
  "formatVersion": 1,
  "productId": "hcg-lifeos",
  "declarationVersion": "0.1",
  "appliesTo": {
    "platforms": [{ "platform": "macos", "versions": { "from": "0.2.0", "to": "0.2.0" } }],
    "channels": ["stable"],
    "releaseIds": []
  },
  "controller": { "kind": "hcg" },
  "privacyPolicy": { "noticeId": "hcg-lifeos", "version": null },
  "topics": {
    "accountRequirements": {
      "classification": "no",
      "summary": "LifeOS works without any account. Signing in with HCG Connect is optional and only needed to sync with an HCG LifeOS workspace.",
      "items": [],
      "evidence": [
        { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSUI/LifeOSScene.swift:69-85", "note": "A session is restored only when a configuration is installed.", "origin": "ai-assisted" },
        { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Integrations/HCGConnect.swift:15-19", "origin": "ai-assisted" }
      ]
    },
    "personalData": {
      "classification": "yes",
      "summary": "The quests and notes the user writes, kept on the Mac. If the user signs in: HCG account ID, name and e-mail and session tokens.",
      "items": [
        { "label": "Quests and notes", "detail": "Titles, details, notes, evidence, categories (including Health), dates, projects, dependencies, XP. Free text may contain anything the user writes about themselves.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Models/Quest.swift:33,51", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Models/QuestCategory.swift:12", "origin": "ai-assisted" }] },
        { "label": "HCG identity (optional)", "detail": "Account ID, display name, e-mail, access and refresh tokens, in the macOS Keychain.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Connect/KeychainHCGSessionStore.swift:7-12,48-49", "origin": "ai-assisted" }] },
        { "label": "Device name (only when syncing)", "detail": "The Mac's computer name and a random device ID are added to synced records.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Sync/LifeOSV1Mapping.swift:149-153", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSUI/Store/LifeOSStore.swift:1125-1127", "origin": "ai-assisted" }] }
      ],
      "evidence": []
    },
    "dataSources": {
      "classification": "yes",
      "summary": "What the user types or imports from files they choose; HCG Connect (identity) and the user's HCG workspace (synced records) only if the user signs in and links.",
      "items": [
        { "label": "The user", "detail": "Typed quests and imported JSON or ZIP files chosen in Open panels.", "evidence": [{ "kind": "configuration", "ref": "HCG LifeOS @3ea9df7 App/LifeOS/LifeOS-Release.entitlements (files.user-selected.read-write)", "origin": "ai-assisted" }] },
        { "label": "HCG Connect and the HCG workspace (optional)", "detail": "Identity claims and server-side quest records.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Sync/LifeOSV1Client.swift:88-122", "origin": "ai-assisted" }] }
      ],
      "evidence": []
    },
    "localProcessing": {
      "classification": "yes",
      "summary": "All quest data is stored and processed on the Mac, in the app's sandbox container.",
      "items": [
        { "label": "Data folder", "detail": "lifeos.json, Backups (newest 30), Checkpoints, Sharing.json; HCGConnect.json, HCGSync.json and first-sync reports only when sign-in or sync is set up.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Persistence/JSONFileRepository.swift:12-32", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Persistence/BackupService.swift:16,27", "origin": "ai-assisted" }] },
        { "label": "Preferences", "detail": "Theme and similar settings in UserDefaults.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Preferences/Preferences.swift:109-114", "origin": "ai-assisted" }] }
      ],
      "evidence": []
    },
    "serverProcessing": {
      "classification": "yes",
      "summary": "Only if the user signs in with HCG Connect and links a LifeOS workspace: synced quests are stored by HCG. By default nothing is sent.",
      "items": [
        { "label": "HCG LifeOS workspace (optional)", "detail": "Each synced quest: title, notes, description, status, priority, project, dates, dependencies, the full LifeOS record, and the device ID, computer name and platform. Sent only on the user's link, upload and Sync Now actions.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Sync/LifeOSV1Mapping.swift:6-11,110-126", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSUI/Connect/AccountConnectionsView.swift:106,265,283,291", "origin": "ai-assisted" }] },
        { "label": "HCG Connect sign-in (optional)", "detail": "Standard OAuth sign-in with PKCE in the system browser.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Integrations/HCGNativeSignIn.swift:215-231,379-402", "origin": "ai-assisted" }] }
      ],
      "evidence": []
    },
    "purposes": {
      "classification": "yes",
      "summary": "Running the app for the user; optional sign-in and sync of the user's own quests across devices.",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Connect/HCGConnectModel.swift:526-556,723", "origin": "ai-assisted" }]
    },
    "legalBases": {
      "classification": "unverified",
      "summary": "Proposed: contract (GDPR art. 6(1)(b)) for optional sync the user asks for. Local processing on the user's own Mac is not processing by HCG. Needs the controller's decision and counsel's view on special-category content.",
      "items": [],
      "evidence": []
    },
    "permissions": {
      "classification": "yes",
      "summary": "App Sandbox with user-selected file access, outgoing network connections (sign-in and sync) and incoming local connections (sharing, off by default). No camera, microphone, location, contacts, calendars, photos or iCloud.",
      "items": [],
      "evidence": [{ "kind": "configuration", "ref": "HCG LifeOS @3ea9df7 App/LifeOS/LifeOS-Release.entitlements", "origin": "ai-assisted" }]
    },
    "networkConnections": {
      "classification": "yes",
      "summary": "None by default. Only after the user installs and approves an HCG Connect configuration: HCG's identity service and HCG's LifeOS workspace API. Local sharing listens on 127.0.0.1 only after the user switches it on.",
      "items": [
        { "label": "HCG identity service (optional)", "detail": "Discovery, sign-in, token refresh, optional user info and sign-out.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Integrations/HCGNativeSignIn.swift:306-319,404-445", "origin": "ai-assisted" }] },
        { "label": "HCG LifeOS workspace API (optional)", "detail": "Workspace list, state, sync, import preview and import, on user actions.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Sync/LifeOSV1Client.swift:47-54,88-122", "origin": "ai-assisted" }] },
        { "label": "Local sharing (off by default)", "detail": "Loopback listener for apps on the same Mac that the user approves; notes and evidence off by default.", "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSUI/Share/LocalShareServer.swift:166-175", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Share/ShareContract.swift:34-50,69-86", "origin": "ai-assisted" }] }
      ],
      "evidence": []
    },
    "thirdPartyRecipients": {
      "classification": "unverified",
      "summary": "No third party receives data from the app's code. If sync is used, HCG stores it with its hosting provider; the provider's processor status and agreement are not verified. Apps the user approves for local sharing receive what the user allows.",
      "items": [],
      "evidence": []
    },
    "analyticsTelemetry": {
      "classification": "no",
      "summary": "No analytics, telemetry or crash-reporting code or dependency exists; the package has no third-party dependencies.",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Package.swift (no .package dependencies); keyword search of Sources/ and App/", "origin": "ai-assisted" }]
    },
    "advertisingTracking": {
      "classification": "no",
      "summary": "No advertising, advertising identifiers or cross-app tracking.",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 keyword search of Sources/ and App/; imported frameworks listed in LIFEOS-DATA-FLOWS.md §4", "origin": "ai-assisted" }]
    },
    "aiProcessing": {
      "classification": "no",
      "summary": "AI features are placeholders that always report unavailable; no AI model or provider is called.",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Integrations/HCGIntegrations.swift:115-135", "origin": "ai-assisted" }]
    },
    "internationalTransfers": {
      "classification": "unverified",
      "summary": "None by default. If sync is used, depends on the region and provider of HCG's identity and workspace hosting, which are not verified.",
      "items": [],
      "evidence": []
    },
    "retention": {
      "classification": "yes",
      "summary": "On the Mac until the user deletes it (backups: newest 30). On HCG, synced records have no retention rule yet; unlinking does not delete them.",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Persistence/BackupService.swift:16,72-75", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Connect/HCGConnectModel.swift:561-566", "origin": "ai-assisted" }]
    },
    "deletion": {
      "classification": "yes",
      "summary": "Local: the user deletes quests in the app or removes the app's container and backups. Signing out deletes the Keychain session. Synced data on HCG: by request to HCG; the app has no delete-on-HCG function.",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Integrations/HCGNativeSignIn.swift:434-445", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Connect/HCGConnectModel.swift:561-566", "origin": "ai-assisted" }]
    },
    "userControls": {
      "classification": "yes",
      "summary": "Export of all data; sign-in, sign-out, link and unlink; sync only on user action; sharing on/off, per-app approval and per-category choices (notes off by default).",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Interchange/ImportExportService.swift:24", "origin": "ai-assisted" }, { "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSUI/Connect/AccountConnectionsView.swift:36-39,106,185-195", "origin": "ai-assisted" }]
    },
    "automatedDecisions": {
      "classification": "no",
      "summary": "Levels, XP and quest suggestions are game mechanics for the user only; no decision with legal or similarly significant effect is made.",
      "items": [],
      "evidence": [{ "kind": "source", "ref": "HCG LifeOS @3ea9df7 Sources/LifeOSCore/Progression/, Sources/LifeOSCore/Randomizer/", "origin": "ai-assisted" }]
    },
    "children": {
      "classification": "unverified",
      "summary": "No age-specific measures exist; the intended audience and minimum age are not decided.",
      "items": [],
      "evidence": []
    }
  },
  "inventory": {
    "permissions": [
      "com.apple.security.app-sandbox",
      "com.apple.security.files.user-selected.read-write",
      "com.apple.security.network.client",
      "com.apple.security.network.server"
    ],
    "networkHosts": ["beta.hakmicapitalgroup.com", "127.0.0.1"],
    "dependencies": []
  },
  "verification": {
    "lastVerified": "2026-12-13",
    "method": "Static reading of the LifeOS source at commit 3ea9df7 (release target LifeOS Release, version 0.2.0), its entitlements and Xcode project. Not built, not run, no binary inspected, no network capture.",
    "origin": "ai-assisted"
  }
}
```

## 8. Items for the LifeOS team (not changed here)

1. Correct the About screen claims (`SettingsView.swift:631-633`) to the conditional statement in §6.
2. Show, before the first upload, that notes and evidence (which may contain health information) will be stored by
   HCG; `[[COUNSEL]]` on whether explicit consent is required.
3. Consider not sending the computer name (`LifeOSStore.swift:1125-1127`), or let the user edit it; it often contains
   the user's real name.
4. Offer deletion of synced data on HCG from the app, or document the request route.
5. When licence verification is added, keep it offline-first, and record any revocation-list fetch as a new flow.
