# LifeOS ↔ HCG Store: verified network data flows

Status: **facts for the LifeOS privacy declaration (LIFEOS-DATA-FLOWS §7)**, coordinated with LifeOS. This is a draft
for founder and counsel review, not a published policy. Each fact is marked as verified in code, verified by
observation, or stated by the provider with a source. "Not stated" means the source is silent; it never means "does
not happen".

## 1. Requests LifeOS makes to HCG Store

Host: **`store.hakmicapitalgroup.com`** (HTTPS only). The release privacy gate requires this host to be listed in the
approved declaration.

| Request | Sent by the app | Verified |
| --- | --- | --- |
| `GET /api/public/v1/offers/hcg-lifeos` (prices, purchase-button state) | No cookie, no sign-in, no account, licence, order or device identifier | Code (`server/src/app.ts`). Not in the deployed build yet |
| `GET /api/public/v1/licences/revocations` (signed list, checked on the Mac) | Nothing identifying; the server reads no identifier | Code, and hcg-license-v1 §Revocation |
| `GET /api/public/v1/licences/keys` (optional; keys are embedded) | Nothing identifying. Not among LifeOS 1.0's reported flows (only L1 and L2): LifeOS pins the document in the app and compares it with the endpoint when it is built | Code; LifeOS report (a735e6d) |

**Exact request identity** (captured on the wire by LifeOS, commit 534a3f9; to be reconfirmed on the signed binary).
Each request is a `GET` with no query string, no body, no cookie and no authorisation, and exactly these headers:

```
Host: store.hakmicapitalgroup.com
Accept: application/json
Accept-Language: en
Accept-Encoding: gzip, deflate
Connection: keep-alive
User-Agent: LifeOS
```

- `Accept-Language: en` is the same for every user. It reveals no locale or region.
- **Timing reveals licence presence.** The revocation fetch (L2) runs about once a day, and only while a licence is
  stored. Its regular appearance from an IP address therefore suggests that a LifeOS licence is present there. Nothing
  in the request says which licence. The declaration states this (draft `hcg-lifeos-macos-1.0.0.json`, item L2).

What every request still reveals, as any HTTPS request does:
- **IP address.** Fly.io's proxy accepts the connection and passes the client address to the Store as `Fly-Client-IP`
  and `X-Forwarded-For` ([docs.fly.io/networking/services](https://docs.fly.io/networking/services)).
- **User-Agent.** LifeOS 1.0 sends exactly `User-Agent: LifeOS`, with no app version, OS or Darwin version, from an
  ephemeral URLSession with no cookies, cache or credentials (reported by LifeOS for its 1.0 RC, commit 5fdc0b3; to be
  reconfirmed on the signed binary). No app version is transmitted.
- Request metadata: time, path, TLS parameters, including the server name (SNI) `store.hakmicapitalgroup.com`,
  which is visible to the network path as well as to Fly.io.

Licence verification itself is offline: no activation, licence, order, account or device identifier is ever sent.

## 2. HCG Store application

- The Store server writes **no request log** (verified in code: no access logging in `server/src`). It reads
  `Fly-Client-IP` only for short-lived, in-memory rate limits: anonymous downloads, Sileo sign-in, and the purchase,
  recovery and interest forms. The three LifeOS requests are not rate-limited by address and store nothing about the request.
- What the server writes to stdout (start-up lines, backup results, errors) becomes Fly.io app logs (§3). None of the
  three LifeOS requests causes a log line on success.

## 3. Infrastructure: Fly.io (hosting, edge, TLS)

Read on 16 Dec 2026 from Fly.io's own pages:

| Topic | What Fly.io states | Source |
| --- | --- | --- |
| Role | "For the data in your applications, fly.io acts as a processor … and you are the controller" | [fly.io/legal/privacy-policy](https://fly.io/legal/privacy-policy/) (effective 24 Oct 2026) |
| Edge and TLS | "All requests to Fly.io apps are routed to our edge servers." The Fly Proxy "will terminate TLS on the host a client connects to" (Anycast, nearest edge), then forwards to the Machine (Stockholm, `arn`) | [docs.fly.io/networking/services](https://docs.fly.io/networking/services) |
| **Per-request edge access logs** (IP, User-Agent, path) and their retention | **Not stated** | — |
| Edge metrics | Aggregated counters (`fly_edge_http_responses_count` by status, response times, bytes), labelled by app, region, host; no client IP label | [docs.fly.io/monitoring/metrics](https://docs.fly.io/monitoring/metrics) |
| Metrics retention | "approximately 15 days" | same |
| App logs (stdout/stderr) | Collected through Fly's pipeline. Log search "retain[s] logs for 7 days" (beta). Live-tail stream retention not stated | [docs.fly.io/monitoring/logging-overview](https://docs.fly.io/monitoring/logging-overview), [docs.fly.io/monitoring/search-logs](https://docs.fly.io/monitoring/search-logs) |
| Support access | "During support and abuse investigations … platform log lines, which include whatever your application writes to stdout" can be processed | [fly.io/legal/sub-processors](https://fly.io/legal/sub-processors/) |
| Volume snapshots | Daily, encrypted at rest; retention configurable 1–60 days (default 5). This app sets 14 (`fly.toml`) | [docs.fly.io/volumes/snapshots](https://docs.fly.io/volumes/snapshots) |
| Location | "Information that we collect will be stored and processed in the United States" (account and service information). No commitment that app data stays in `arn` | privacy policy |
| Transfers | EU-U.S. Data Privacy Framework (and the UK and Swiss extensions) | privacy policy, [fly.io/legal/data-privacy-framework](https://fly.io/legal/data-privacy-framework/) |
| DPA | On request: "For SOC2 reports, BAAs, DPAs … email compliance@fly.io". `fly.io/legal/dpa/` answered 404 | [docs.fly.io/security/security-at-fly-io](https://docs.fly.io/security/security-at-fly-io) |
| Sub-processors | Listed, mostly United States, with 30 days' notice of changes | [fly.io/legal/sub-processors](https://fly.io/legal/sub-processors/) (updated 7 Dec 2026) |

Other providers on the path: **none** for these three requests. DNS for `hakmicapitalgroup.com` is outside this
repository. Its provider sees DNS lookups, not HTTP requests; to be confirmed by the founder.

## 4. Open items (STORE-AUDIT Q8, narrowed)

1. **Ask Fly.io** (compliance@fly.io) whether the Fly Proxy keeps per-request logs with client IP or User-Agent, and
   for how long. Until it answers, the declaration must not say that no infrastructure logging occurs.
2. **Obtain and sign Fly.io's DPA.** Record the transfer mechanism (DPF) in the Store's records of processing.
3. ~~Decide the LifeOS User-Agent.~~ Settled: `LifeOS`, without a version (LifeOS 5fdc0b3).
4. LifeOS confirms the identity host in the 1.0 binary (`strings`), for the declaration's `networkHosts`
   (docs/privacy/drafts/README.md).

## 5. Wording that is accurate today (proposal)

> LifeOS keeps your data on this Mac. It has no accounts and no cloud sync. When online, it fetches LifeOS prices and
> HCG Store's public licence revocation list from store.hakmicapitalgroup.com. These requests contain no account,
> licence, order or device identifier, and name the app only as "LifeOS", without a version. Like any web request,
> they show your IP address to HCG Store and its hosting provider, Fly.io (USA; EU-U.S. Data Privacy Framework), which
> may keep technical logs.

The draft declaration built from these facts: docs/privacy/drafts/hcg-lifeos-macos-1.0.0.json.
