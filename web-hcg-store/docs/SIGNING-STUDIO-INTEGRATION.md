# HCG Signing Studio: HCG Store integration and central handoff

HCG Signing Studio is a new desktop product. It signs and notarizes applications with **HCG Executable Maker's local
signing engine**, then uploads them to HCG Store through the **same publishing contract** as Executable Maker, Store
Manager and the website ([PUBLISHING-CONTRACT.md](PUBLISHING-CONTRACT.md)). HCG Store adds nothing of its own for it:
- no new identity system;
- no new permission;
- no new release authority;
- no second upload path.

Status: **prepared in HCG Store; not active.** Nothing below has been registered centrally, and HCG Store's production
configuration is unchanged. Each step is for the founder to approve.

## 1. What HCG Store already supports (implemented and tested)

| Need | How |
| --- | --- |
| Sign in | HCG Connect with Signing Studio's own client (bearer token), allow-listed by the Store |
| Show where an upload came from | `HCG_STORE_PUBLISHING_CLIENT_APPS=<client-id>=hcg-signing-studio`; recorded as `uploadSource.app` and shown as "via HCG Signing Studio" |
| Decide new product / new version / another platform / resume | `POST /api/v1/publishing/ship-plan`, `GET /api/v1/publishing/drafts` |
| Upload large signed archives over unreliable networks | chunked, resumable uploads; idempotent re-declare and complete |
| Report signing and notarization | HCG Signing Report v1, bound to the file's SHA-256, size and name; recorded as reported, never as verified by the Store |
| Show the actual signer | `signer` on each file and `parties.signers` on the release, apart from the registered owner and the publisher |
| Keep approval honest | approval bound to the exact file hashes; replacing bytes takes the release back to draft |
| Stay within policy | Signing Studio can upload and submit. Approval and publication happen in the browser, by another person, as for every app. |

Tests: `server/test/publishing-contract.test.ts` runs the whole flow with a Signing Studio client, against the real
server code.

## 2. Central configuration needed (handoff to HCG; exact requests)

### 2.1 HCG Connect: issue Signing Studio's client

Register a new HCG Connect client:

- **Name:** "HCG Signing Studio".
- **Kind:** public native client. Authorization code with PKCE, no client secret, as for HCG Executable Maker's client
  `fb9b6edf-2bfc-4b5e-a354-dbb1af697029`.
- **Redirects and scopes:** the same registration profile as Executable Maker's client (loopback redirect for the
  desktop sign-in; the same scopes). The access tokens must carry `client_id`, so HCG Store can tell the app apart.
- **Deliverable:** the issued client ID, a UUID. It is not a secret.

### 2.2 HCG Store configuration (operator, after 2.1)

Set this on the HCG Store server. It is not a secret, so it belongs in `fly.toml [env]` or the deployment's environment:

```
HCG_STORE_PUBLISHING_CLIENT_APPS=fb9b6edf-2bfc-4b5e-a354-dbb1af697029=hcg-executable-maker,<signing-studio-client-id>=hcg-signing-studio
```

Clients named there are allow-listed automatically; `HCG_STORE_PUBLISHING_CLIENT_IDS` can stay as it is. The config
check refuses development clients in production and HCG Store's own sign-in client. Deploying the change is a
separate, approved action.

### 2.3 HCG ERP: register the product (if it is distributed through HCG Store)

- **Request:** register HCG Signing Studio in HCG's product registry, with its central product ID, editions and
  pricing model. The ID is HCG's to choose; `hcg.signing-studio` is only a suggestion.
- **Until then:** it can exist only as a private Store **draft product**, created with Upload application → Add new
  product, or `POST /api/v1/publishing/products`. That is enough for private uploads and internal testing.
- **Public listing** needs the central registration, a reviewed catalogue entry and official artwork. No catalogue
  entry has been invented here.

### 2.4 Permissions: nothing new

- People who upload from Signing Studio need HCG's existing personal grant `store.publish` on `hcg.store`.
- Approvers and publishers keep `store.release.approve` and `store.release.publish`.
- A Signing Studio licence, purchase or organisation role never counts as a Store permission.

## 3. What Signing Studio implements (client side)

1. **Sign in.** Use HCG Connect with its own client. Call `GET /api/v1/publishing/whoami` and
   `GET /api/v1/publishing/capabilities`. Check `contractVersion >= 2` and the `signingReports` and `shipPlan` flags.
2. **Plan.** Sign and notarize locally with the Executable Maker engine. Compute SHA-256 and size. Call `ship-plan`
   and follow its `intent`.
3. **Prepare.**
   - Create the draft product or release if the plan says so.
   - Declare the file with its build provenance and the **signing report** (`signingReport`).
   - Upload chunks and complete. On restart, re-declare the same file: you get the received offset back.
4. **Submit** when the release is ready. Approval and publication are done by others in the browser. Signing Studio
   can record a request (`POST /releases/:id/requests`) but never approves or publishes.
5. **Show** what HCG Store answers: readiness, the signer, the registered owner and the publisher.

## 4. Not done here (by design)

- No HCG Connect client registration, ERP product or catalogue entry was created.
- No deployment.
- No signing keys, certificates or notarization credentials were handled. They stay on the signing machine.
- HCG Store does not verify signatures cryptographically; it records the tool's report bound to the bytes. Verifying
  signatures server-side would need a separate, reviewed design.
