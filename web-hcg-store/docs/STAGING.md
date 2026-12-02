# HCG Store against HCG's synthetic staging backend

A **test** HCG Store that trusts HCG's staging HCG Connect, for the A-test of HCG Store (web) and HCG Store Manager.
It is built only from the values HCG issued for staging. Sources:
- HCG-Migration `docs/staging/handoffs/hcg-store-web.md`, source commit `6fe22047`, 2 Dec 2026;
- HCG-Migration `docs/staging/handoffs/hcg-store-manager.md`.

It uses synthetic accounts only. The production Store, its domain and its configuration (`fly.toml`) are unchanged
and never trust staging.

> **Both ERP bindings stay `configured_untested`.** They are `hcg-store-web-development` (web) and
> `hcg-store-manager-macos-testing` (Store Manager). A binding stays `configured_untested` until the Owner has watched
> the real app complete the website consent screen and return through the registered callback with a working
> session, and has recorded that on staging. Nothing in this repository changes either status.

## The test Store

| | |
| --- | --- |
| **URL** | **`http://127.0.0.1:8787`**. This is the only callback registered for the Store's staging client, so the Store runs on the tester's own computer, and the browser and HCG Store Manager run on that same computer |
| Start | `npm run build` once, then `npm run hcg:staging` |
| Configuration | [`server/dev/hcg-connect.staging.env`](../server/dev/hcg-connect.staging.env). Not secret: public clients, no client secret |
| Data, key, evidence | `.hcg-staging/` (git-ignored). The session key is created on first start (mode 0600) and never printed |
| Guided A-test | `npm run hcg:staging:verify`. It writes a report to `.hcg-staging/evidence-staging-<time>.md` |

These are the values. Each one is exact, and the server refuses any change:

| Setting | Value |
| --- | --- |
| Issuer | `https://pkpbtkucqecpuphcwouz.supabase.co/auth/v1` |
| Authorize, token, JWKS | `…/auth/v1/oauth/authorize`, `…/auth/v1/oauth/token`, `…/auth/v1/.well-known/jwks.json` |
| Web client | `11f1d8dd-82ed-4a4d-be69-2b11fd8a2d83` ("HCG Store"; public, PKCE S256, no secret) |
| Callback | `http://127.0.0.1:8787/auth/callback` |
| Scopes | `openid email profile` |
| Central API | `https://migration.hakmicapitalgroup.com/api/public/ecosystem/v1` (`/me`, `/check`, `/library`, `/access`) |
| Desktop client accepted | `2bf540c6-9313-428f-b60b-f6c40e4fa595` = HCG Store Manager (staging) |
| Permissions asked of staging `/check` | `store.admin`, `store.publish`, `store.release.approve`, `store.release.publish`, `store.offers` |
| Publishing | **`uploads`**: drafts, uploads and submission only. Approval, publication and delivery are off, so nothing can be published |
| Payments, protected downloads, central purchase grants | Off. Staging answers `503` to grants by design |

**Safety rules** (`server/src/config.ts` `STAGING_HCG`, tested in `server/test/staging-config.test.ts`):
- In production, every staging value is refused: the issuer, both staging clients and the staging API.
- With the staging issuer, the Store refuses:
  - production HCG (the production central API);
  - the production Store address;
  - any client that is not HCG Store's staging client;
  - any desktop client that is not a staging client.
- A Store that trusts staging says so on every page with a **STAGING (synthetic accounts)** banner, and in
  `/api/v1/health` and `/api/v1/session` (`hcgEnvironment: "staging"`, and the issuer).

## Before you start

- **A computer to run the test** with Node.js 22.5 or later, git and a browser. For HCG Store Manager, use a Mac with
  Apple silicon on macOS 14 or later.
- **The staging login** (HTTP basic auth, user `hcg-staging`). The Owner shares it outside chat. Never paste it into a
  chat, issue or file.
- **The synthetic accounts** the Owner names: the synthetic Owner (`owner@rehearsal.invalid`) and an ordinary
  synthetic member (`member@rehearsal.invalid`). Their passwords are synthetic fixtures; the Owner provides them.
- **Someone who can grant and revoke on staging only** (ERP › App Integrations › HCG Store › Feature access, audited),
  for `store.offers` and, for Store Manager, `store.publish`.

## 1. Start the test Store

Run these on the computer with the browser:

```bash
git clone https://github.com/F1r3srp3nt/store.git
```

```bash
cd store/web-hcg-store && git checkout <tested commit> && npm ci && npm run build
```

```bash
npm run hcg:staging
```

The first lines must name the staging issuer, client `11f1d8dd-…`, the central API on
`migration.hakmicapitalgroup.com`, desktop client `2bf540c6-…=hcg-store-manager` and "Publishing in uploads mode".
Behind a proxy, start it with `NODE_USE_ENV_PROXY=1 npm run hcg:staging` (Node's `fetch` ignores `HTTPS_PROXY`).

In a second terminal, run the guided A-test. Leave it running; it asks for each step:

```bash
npm run hcg:staging:verify
```

It first runs the automatic checks:
- staging's discovery document, keys and client registration;
- the exact callback is accepted, and an unregistered one is refused;
- `/me` and `/check` refuse requests without a token;
- the local server: PKCE S256, state and nonce; forged and replayed callbacks are refused; logout refuses other origins.

## 2. Sign in: staging login, `/auth`, consent screen, callback (STEP A)

1. Open `http://127.0.0.1:8787/account`. The page shows the **STAGING (synthetic accounts)** banner. Choose **Sign in
   with HCG Connect**.
2. The browser goes to the staging issuer's `…/oauth/authorize?…client_id=11f1d8dd-…&redirect_uri=http://127.0.0.1:8787/auth/callback&…code_challenge_method=S256`,
   which sends it on to `https://migration.hakmicapitalgroup.com`.
3. The browser asks for the **staging login** (basic auth). Enter what the Owner gave you.
4. On **`/auth`**, sign in as the **synthetic Owner**.
5. The **website consent screen** (`/.lovable/oauth/consent`) names **"HCG Store"** and the scopes `openid email
   profile`. Approve.
6. The browser returns to **`http://127.0.0.1:8787/auth/callback?code=…&state=…`** and then lands on the Account page,
   signed in. Never share that callback address: it holds a one-time code.

**Pass when** all six happen. Write down the exact name on the consent screen. The verifier then confirms from the
server's own records:
- the callback was the exact registered one;
- the ID and access tokens were verified;
- the account matches HCG's `/me`;
- the session was issued by the staging issuer and client.

## 3. Session, issuer, library, Control Center (STEPs B, C, S1–S5)

| Step | You do | Pass when |
| --- | --- | --- |
| B | Restart the Store (Ctrl-C, `npm run hcg:staging`), reload `/account` | Still signed in (the server confirms the session was used after the restart) |
| C | Wait 30 s, reload | A refresh with a rotated refresh token is recorded |
| S1 | Reload `/account`, then open `http://127.0.0.1:8787/api/v1/session` | `"signedIn": true`, `"issuer": "https://pkpbtkucqecpuphcwouz.supabase.co/auth/v1"`, `"hcgEnvironment": "staging"` |
| S2 | Open `/library` and `/account` | They show only what staging grants this synthetic account, with no production data and no error |
| S3 | Open `/control-center`; compare the sidebar's "Your action permissions" with the line the verifier prints (staging's `/check` for your session) | Match exactly. Expected for the synthetic Owner: Control Center opens; Upload and submit ✓, Approve ✓, Publish ✓, **Offers and prices —** |
| S4 | Owner, **on staging**: grant `store.offers` to the synthetic Owner; reload the Control Center | Staging `/check` grants it **and** the sidebar shows **Offers and prices ✓** |
| S5 | Owner, **on staging**: revoke `store.offers`; reload | Not granted, and **Offers and prices —** again |
| S6 | One hour after sign-in, reload `/account` (the verifier prints the time) | A refresh is recorded after the hour, and the session is still active |
| D | Sign out on the Account page | The session ends and the stored tokens are deleted. HCG Connect itself stays signed in: staging advertises no end-session endpoint |

Do not press Approve or Publish anywhere. They are off in this Store (uploads mode), and no release is ever
published from it.

**Ordinary account:** sign in again as the synthetic **member** and open `/control-center`. **Pass when** it is
refused: the member has no Store permissions on staging. Sign out again.

## 4. HCG Store Manager against this test Store

Store Manager uses the **same** test Store at `http://127.0.0.1:8787`, on the same Mac.

1. Build the app from HCG-Store-Manager `main`. Follow its `docs/STAGING.md`, step 0.
2. Import [`server/dev/hcg-store-manager.staging.json`](../server/dev/hcg-store-manager.staging.json): Settings ›
   Import configuration…. Or use Settings › Staging HCG Connect with the test Store `http://127.0.0.1:8787`; it
   generates the same file. The file was generated and validated by Store Manager's own CLI (`connect staging
   --test-store http://127.0.0.1:8787` and `connect check`, at commit `134fc79`). It contains:
   - client `2bf540c6-9313-428f-b60b-f6c40e4fa595`;
   - loopbacks `http://127.0.0.1:47830`, `47831` and `47832` `/callback`;
   - central API `https://migration.hakmicapitalgroup.com`, product `hcg.store.manager`;
   - `storeURL` `http://127.0.0.1:8787` and `"test": true`, because the test Store is plain HTTP on loopback.
3. Follow Store Manager's A-test (its `docs/STAGING.md`, steps 2–6). This test Store accepts Store Manager's staging
   tokens (signature, issuer and allow-listed `client_id`) and asks staging's `/check` for each action. Revoking
   `store.publish` on staging refuses Store Manager's next request.

Store Manager's own `scripts/staging-store.sh` starts an equivalent Store, but without `store.admin`, so it has no
Control Center. For the web A-test, use `npm run hcg:staging`.

## 5. Report and record

Send the verifier's report (`.hcg-staging/evidence-staging-<time>.md`) to the Owner, with:
- the Store commit and the date;
- the exact consent-screen name;
- pass or fail for: consent screen, callback, session after reload and restart, refresh, refresh after an hour,
  `/api/v1/session` issuer, library and access, Control Center versus `/check`, `store.offers` grant and revoke,
  ordinary account refused, logout.

The report contains no tokens, codes or cookies. **Only the Owner** changes `hcg-store-web-development` (and, after its
own A-test, `hcg-store-manager-macos-testing`) from `configured_untested`, on staging only. Follow HCG-Migration
`docs/staging/connected-clients-checklist.md`, "Recording results".
