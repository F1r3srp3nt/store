/**
 * Guided verification of HCG Store's sign-in against the REAL HCG Connect.
 *
 * - Development (default): the local server from `npm run hcg:dev`, development client.
 *   `npm run hcg:dev:verify` (`-- --auto-only` runs only the automatic checks).
 * - Staging: `npm run hcg:staging:verify`: the local TEST Store from `npm run hcg:staging` against HCG's synthetic
 *   STAGING backend, with the handoff's A-test (session issuer, refresh after an hour, library/access, Control Center
 *   menus against staging /check, store.offers grant and revoke). The ERP binding stays configured_untested: only the
 *   Owner records the result (docs/STAGING.md).
 * - Production: `npm run hcg:dev:verify -- --production` checks https://store.hakmicapitalgroup.com
 *   with the production client configured in fly.toml, and reads the deployed server's evidence through
 *   `fly ssh console` (you must be logged in to Fly with access to the app).
 *
 * Evidence comes only from HCG's public endpoints, from the Store server's HTTP answers, and from the
 * server's database: the `auth_events` trail and token-free session columns (whether a token column is
 * empty, never its value). Nothing here reads, prints or stores a token, code or cookie.
 *
 * A report is written to `.hcg-dev/evidence-<time>.md`. Steps you skip are reported as "not run",
 * never as passed.
 */
import { randomBytes, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";
import { loadEnvFile } from "./hcg-dev-env";

type Outcome = "pass" | "fail" | "not run" | "inconclusive";
interface Check {
  group: "Configuration (HCG)" | "Local server" | "Sign-in (you)" | "Staging A-test (you)";
  item: string;
  outcome: Outcome;
  evidence: string;
}

const root = resolve(import.meta.dirname, "..");
const production = process.argv.includes("--production");
const staging = !production && process.argv.includes("--staging");
const DIR = staging ? ".hcg-staging" : ".hcg-dev";

/** The uncommented `KEY = "value"` lines of fly.toml's [env] section, and the app name. */
function flyConfig(): { app: string; env: Record<string, string> } {
  const toml = readFileSync(join(root, "fly.toml"), "utf8");
  const app = /^app\s*=\s*"([^"]+)"/m.exec(toml)?.[1] ?? "";
  const section = toml.split(/^\[env\]\s*$/m)[1]?.split(/^\[/m)[0] ?? "";
  const env: Record<string, string> = {};
  for (const m of section.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*"([^"]*)"\s*(?:#.*)?$/gm)) env[m[1]!] = m[2]!;
  return { app, env };
}
const fly = production ? flyConfig() : null;
const env = production ? fly!.env : loadEnvFile(join(root, staging ? "server/dev/hcg-connect.staging.env" : "server/dev/hcg-connect.development.env"));
if (production && (!env.HCG_CONNECT_CLIENT_ID || env.HCG_CONNECT_CLIENT_ID.startsWith("<"))) {
  console.error("fly.toml has no production HCG Connect client configured (phase 2). Nothing to verify yet.");
  process.exit(2);
}
const ORIGIN = env.HCG_STORE_PUBLIC_ORIGIN!;
const ISSUER = env.HCG_CONNECT_ISSUER!;
const CLIENT = env.HCG_CONNECT_CLIENT_ID!;
const REDIRECT = env.HCG_CONNECT_REDIRECT_URI!;
const ECOSYSTEM = env.HCG_ECOSYSTEM_API_URL!;
const DB_FILE = production ? "" : join(root, env.HCG_STORE_DATA_DIR!, "hcg-store.sqlite");
const autoOnly = process.argv.includes("--auto-only");
const MODE = production ? "production" : staging ? "staging" : "development";

interface SessionRow {
  session_ref: string;
  created_at: number;
  last_seen_at: number;
  ended_at: number | null;
  ended_reason: string | null;
  refresh_token_deleted: number;
  access_token_deleted: number;
}

/**
 * The server's evidence since `since`: the local database in development; in production, the deployed
 * server's own read-only report (server-dist/auth-evidence.mjs) through `fly ssh console`.
 */
function readEvidence(since: number): { events: Ev[]; sessions: SessionRow[] } | null {
  if (!production) {
    if (!existsSync(DB_FILE)) return null;
    const db = new DatabaseSync(DB_FILE);
    const events = db.prepare("SELECT id, at, type, session_ref, sub, detail FROM auth_events WHERE at >= ? ORDER BY id").all(since) as unknown as Ev[];
    const sessions = db
      .prepare(
        `SELECT substr(id_hash, 1, 12) AS session_ref, created_at, last_seen_at, ended_at, ended_reason,
                refresh_token IS NULL AS refresh_token_deleted, access_token IS NULL AS access_token_deleted FROM sessions`,
      )
      .all() as unknown as SessionRow[];
    db.close();
    return { events, sessions };
  }
  const r = spawnSync("fly", ["ssh", "console", "--app", fly!.app, "--command", `node --no-warnings server-dist/auth-evidence.mjs --since ${since}`], {
    encoding: "utf8",
    timeout: 60_000,
  });
  const line = (r.stdout ?? "").split("\n").reverse().find((l) => l.trim().startsWith("{"));
  if (!line) {
    console.error(`Could not read the deployed server's evidence (fly ssh exit ${r.status}). Is flyctl installed and logged in?`);
    return null;
  }
  return JSON.parse(line) as { events: Ev[]; sessions: SessionRow[] };
}

const checks: Check[] = [];
const add = (group: Check["group"], item: string, outcome: Outcome, evidence: string) => {
  checks.push({ group, item, outcome, evidence });
  const mark = outcome === "pass" ? "✔" : outcome === "fail" ? "✖" : "–";
  console.log(`${mark} ${item}: ${outcome}${evidence ? ` (${evidence})` : ""}`);
};
const b64url = (b: Buffer) => b.toString("base64url");
const pkcePair = () => {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
};
async function get(url: string, init: RequestInit = {}) {
  try {
    return await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), ...init });
  } catch (e) {
    return { status: 0, headers: new Headers(), text: async () => String(e), json: async () => ({}) } as unknown as Response;
  }
}

// ----------------------------------------------------------------- configuration (real HCG)
async function configurationChecks() {
  console.log(`\nConfiguration checks against ${staging ? "HCG's STAGING backend (synthetic)" : "the real HCG Connect"}`);
  const d = await get(`${ISSUER}/.well-known/openid-configuration`);
  if (d.status === 0) {
    for (const i of ["Discovery document matches the handoff", "Signing keys (JWKS)", "Client is registered (exact callback accepted)", "Unregistered callback refused", "Ecosystem /me requires a token"]) {
      add("Configuration (HCG)", i, "not run", "HCG is not reachable from this machine");
    }
    return;
  }
  if (d.status !== 200) {
    add("Configuration (HCG)", "Discovery document", "fail", `HTTP ${d.status}`);
  } else {
    const doc = (await d.json()) as Record<string, unknown>;
    const has = (k: string, v: string) => Array.isArray(doc[k]) && (doc[k] as unknown[]).includes(v);
    const problems = [
      doc.issuer !== ISSUER && "issuer",
      doc.authorization_endpoint !== env.HCG_CONNECT_AUTHORIZATION_ENDPOINT && "authorization_endpoint",
      doc.token_endpoint !== env.HCG_CONNECT_TOKEN_ENDPOINT && "token_endpoint",
      doc.jwks_uri !== env.HCG_CONNECT_JWKS_URI && "jwks_uri",
      !has("code_challenge_methods_supported", "S256") && "PKCE S256",
      !has("grant_types_supported", "authorization_code") && "authorization_code",
      !has("grant_types_supported", "refresh_token") && "refresh_token",
      Array.isArray(doc.token_endpoint_auth_methods_supported) && !has("token_endpoint_auth_methods_supported", "none") && "public clients",
    ].filter(Boolean);
    add("Configuration (HCG)", "Discovery document matches the handoff", problems.length ? "fail" : "pass", problems.length ? `differs: ${problems.join(", ")}` : `issuer ${ISSUER}`);
    add(
      "Configuration (HCG)",
      "Revocation / end-session endpoint",
      "pass",
      doc.revocation_endpoint || doc.end_session_endpoint ? "ADVERTISED: review the logout model" : "not advertised (Store logout is local only, as documented)",
    );
  }
  const j = await get(env.HCG_CONNECT_JWKS_URI!);
  const keys = j.status === 200 ? (((await j.json()) as { keys?: { alg?: string }[] }).keys ?? []) : [];
  add("Configuration (HCG)", "Signing keys (JWKS)", keys.length ? "pass" : "fail", keys.length ? `${keys.length} key(s): ${keys.map((k) => k.alg ?? "?").join(", ")}` : `HTTP ${j.status}`);

  const authorize = (redirectUri: string) => {
    const { challenge } = pkcePair();
    const u = new URL(env.HCG_CONNECT_AUTHORIZATION_ENDPOINT!);
    u.search = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT,
      redirect_uri: redirectUri,
      scope: env.HCG_CONNECT_SCOPES ?? "openid email profile",
      state: b64url(randomBytes(24)),
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    return get(u.toString());
  };
  const ok = await authorize(REDIRECT);
  const okBody = ok.status >= 400 ? await ok.text() : "";
  const okLoc = ok.headers.get("location") ?? "";
  if (/oauth_client_not_found/.test(okBody)) add("Configuration (HCG)", "Client is registered", "fail", "HCG answered oauth_client_not_found");
  else if ((ok.status === 302 || ok.status === 303) && !/error=/.test(okLoc)) add("Configuration (HCG)", "Client is registered (exact callback accepted)", "pass", `HTTP ${ok.status} to ${new URL(okLoc, ISSUER).host}`);
  else add("Configuration (HCG)", "Client is registered", "inconclusive", `HTTP ${ok.status}${okLoc ? ` → ${okLoc.slice(0, 80)}` : ""}`);

  const wrong = await authorize(`${REDIRECT}-not-registered`);
  const wrongLoc = wrong.headers.get("location") ?? "";
  if (wrong.status >= 400 || /error=/.test(wrongLoc)) add("Configuration (HCG)", "Unregistered callback refused", "pass", `HTTP ${wrong.status}`);
  else add("Configuration (HCG)", "Unregistered callback refused", "fail", `HCG did not refuse it at authorize (HTTP ${wrong.status}); report this to the main site`);

  const me = await get(`${ECOSYSTEM}/me`);
  add("Configuration (HCG)", "Ecosystem /me requires a token", me.status === 401 ? "pass" : "fail", `HTTP ${me.status}`);
  if (staging) {
    const chk = await get(`${ECOSYSTEM}/check`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ org_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", product_id: "hcg.store", feature_key: "store.publish" }) });
    add("Configuration (HCG)", "Staging /check requires a token", chk.status === 401 ? "pass" : "fail", `HTTP ${chk.status}`);
  }
}

// ----------------------------------------------------------------- local server (no sign-in)
async function localChecks() {
  console.log(`\nLocal server checks (${ORIGIN})`);
  const h = await get(`${ORIGIN}/api/v1/health`);
  if (h.status !== 200) {
    add("Local server", "Server running", "fail", `HTTP ${h.status}${production ? "" : `: start it with npm run ${staging ? "hcg:staging" : "hcg:dev"}`}`);
    return false;
  }
  const health = (await h.json()) as Record<string, string>;
  if (staging) {
    const issuerOk = health.hcgEnvironment === "staging" && health.hcgConnectIssuer === ISSUER;
    add("Local server", "Test Store trusts the STAGING issuer only", issuerOk ? "pass" : "fail", `hcgEnvironment=${health.hcgEnvironment}, issuer ${health.hcgConnectIssuer}`);
    add("Local server", "Publishing in uploads mode (no approval or publication)", health.publishing === "uploads" ? "pass" : "fail", `publishing=${health.publishing}`);
  }
  add(
    "Local server",
    "Running with HCG Connect; purchases and downloads off",
    health.hcgConnect === "configured" && health.payments === "disabled" && health.protectedDownloads === "disabled" ? "pass" : "fail",
    `hcgConnect=${health.hcgConnect}, payments=${health.payments}, protectedDownloads=${health.protectedDownloads}`,
  );

  const starts = [await get(`${ORIGIN}/auth/login?return_to=/account`), await get(`${ORIGIN}/auth/login?return_to=/account`)];
  const urls = starts.map((r) => (r.status === 302 ? new URL(r.headers.get("location") ?? "") : null));
  const p = urls.map((u) => u?.searchParams);
  const problems = [
    !urls[0] && "no redirect",
    urls[0] && `${urls[0].origin}${urls[0].pathname}` !== env.HCG_CONNECT_AUTHORIZATION_ENDPOINT && "wrong authorize endpoint",
    p[0]?.get("client_id") !== CLIENT && "client_id",
    p[0]?.get("redirect_uri") !== REDIRECT && "redirect_uri",
    p[0]?.get("response_type") !== "code" && "response_type",
    p[0]?.get("code_challenge_method") !== "S256" && "PKCE method",
    !/^[A-Za-z0-9_-]{43}$/.test(p[0]?.get("code_challenge") ?? "") && "code_challenge",
    (p[0]?.get("state") ?? "").length < 32 && "state length",
    !p[0]?.get("nonce") && "nonce",
    p[0]?.get("state") === p[1]?.get("state") && "state reused",
    p[0]?.get("code_challenge") === p[1]?.get("code_challenge") && "challenge reused",
  ].filter(Boolean);
  add("Local server", "1. Authorization starts with PKCE S256, state and nonce", problems.length ? "fail" : "pass", problems.length ? problems.join(", ") : `fresh state and challenge per attempt; callback ${REDIRECT}`);

  const forged = await get(`${ORIGIN}/auth/callback?code=forged&state=${b64url(randomBytes(24))}`);
  const noState = await get(`${ORIGIN}/auth/callback?code=forged`);
  add("Local server", "6. Forged and stateless callbacks rejected", forged.status === 400 && noState.status === 400 ? "pass" : "fail", `HTTP ${forged.status}, ${noState.status}`);
  // Replay: a real sign-in attempt, its callback sent with an invalid code (HCG's token endpoint refuses
  // it), then the same callback again. The state must already be used up.
  const attempt = await get(`${ORIGIN}/auth/login?return_to=/account`);
  const state = attempt.status === 302 ? new URL(attempt.headers.get("location") ?? "").searchParams.get("state") : null;
  if (state) {
    const cb = `${ORIGIN}/auth/callback?code=${b64url(randomBytes(16))}&state=${encodeURIComponent(state)}`;
    const first = await get(cb);
    const again = await get(cb);
    const reasons = (readEvidence(Date.now() - 120_000)?.events ?? [])
      .filter((e) => e.type === "login_rejected")
      .slice(-2)
      .map((e) => JSON.parse(e.detail ?? "{}") as { reason: string; check?: string });
    const ok = first.status === 400 && again.status === 400 && reasons[0]?.reason === "exchange_or_verification_failed" && reasons[1]?.reason === "state_unknown_or_already_used";
    add("Local server", "6. Replayed callback rejected (state is single-use)", ok ? "pass" : "fail", `invalid code: HTTP ${first.status} (${reasons[0]?.check ?? "?"}); replay: HTTP ${again.status} (${reasons[1]?.reason ?? "?"})`);
  } else add("Local server", "6. Replayed callback rejected (state is single-use)", "fail", "could not start a sign-in attempt");

  const lib = await get(`${ORIGIN}/api/v1/library`);
  add("Local server", "6. Protected request without a session rejected", lib.status === 401 ? "pass" : "fail", `/api/v1/library HTTP ${lib.status}`);
  const csrf = await get(`${ORIGIN}/auth/logout`, { method: "POST", headers: { origin: "https://attacker.example" } });
  add("Local server", "Logout refuses other origins", csrf.status === 403 ? "pass" : "fail", `HTTP ${csrf.status}`);
  return true;
}

// ----------------------------------------------------------------- guided sign-in (real account)
interface Ev {
  id: number;
  at: number;
  type: string;
  session_ref: string | null;
  sub: string | null;
  detail: string | null;
}
const detail = (e: Ev | undefined) => (e?.detail ? (JSON.parse(e.detail) as Record<string, unknown>) : {});

async function guided(t0: number) {
  if (!readEvidence(t0)) {
    add("Sign-in (you)", "Server evidence", "fail", production ? "fly ssh could not read the deployed server" : `database not found at ${DB_FILE}`);
    return;
  }
  const eventsSince = (at: number) => readEvidence(at)?.events ?? [];
  const sessionRow = (ref: string) => readEvidence(0)?.sessions.find((r) => r.session_ref === ref);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const step = async (text: string) => (await rl.question(`\n${text}\nPress Enter when done (or type "skip"): `)).trim().toLowerCase() !== "skip";

  // 2 + 3: sign-in
  if (!(await step(`STEP A. In your browser open ${ORIGIN}/account, choose "Sign in with HCG Connect" and sign in with your HCG account.`))) {
    for (const i of ["2. Callback at the exact registered URI", "3. Code exchange and account matches /me", "4. Session restored after restart", "4. Token refresh with rotation", "5. Logout clears session and tokens"]) add("Sign-in (you)", i, "not run", "skipped");
    rl.close();
    return;
  }
  const ev = eventsSince(t0);
  const ok = [...ev].reverse().find((e) => e.type === "login_succeeded");
  const rejected = ev.filter((e) => e.type === "login_rejected").map((e) => detail(e).reason);
  if (!ok) {
    add("Sign-in (you)", "2. Callback at the exact registered URI", "fail", rejected.length ? `rejected: ${rejected.join(", ")}` : "no completed sign-in recorded");
    add("Sign-in (you)", "3. Code exchange and account matches /me", "not run", "sign-in did not complete");
    rl.close();
    return;
  }
  const d = detail(ok);
  const sessionRef = ok.session_ref!;
  add("Sign-in (you)", "2. Callback at the exact registered URI", d.callback === REDIRECT ? "pass" : "fail", `${d.callback}`);
  if (staging) add("Sign-in (you)", "Session issued by the STAGING issuer and client", d.issuer === ISSUER && d.clientId === CLIENT ? "pass" : "fail", `issuer ${d.issuer}, client ${d.clientId}`);
  add(
    "Sign-in (you)",
    "3. Code exchange and account matches /me",
    d.idTokenVerified && d.accessTokenVerified && d.accountWithMe === "matched" ? "pass" : "fail",
    `ID and access tokens verified; /me: ${d.accountWithMe}; account ${String(ok.sub).slice(0, 8)}…`,
  );
  const loginAt = ok.at;

  // 4a: restore after restart
  const restartHow = production ? `run \`fly apps restart ${fly!.app}\`, wait until it is running again,` : `stop the server (Ctrl-C in its terminal), start it again with \`npm run ${staging ? "hcg:staging" : "hcg:dev"}\`,`;
  if (await step(`STEP B. Restart: ${restartHow} then reload the Account page. You should still be signed in.`)) {
    const restart = [...eventsSince(loginAt)].reverse().find((e) => e.type === "server_started");
    const row = sessionRow(sessionRef);
    const restored = !!restart && !!row && row.ended_at === null && row.last_seen_at > restart.at;
    add("Sign-in (you)", "4. Session restored after restart", restored ? "pass" : "fail", restart ? `server restarted ${new Date(restart.at).toISOString()}; session ${restored ? "used afterwards" : "not used afterwards"}` : "no restart recorded");
  } else add("Sign-in (you)", "4. Session restored after restart", "not run", "skipped");

  // 4b: refresh
  if (await step("STEP C. Refresh: wait at least 30 seconds, then reload the Account page.")) {
    const refreshed = eventsSince(loginAt).filter((e) => e.session_ref === sessionRef && e.type === "session_refreshed");
    const rotated = refreshed.some((e) => detail(e).refreshTokenRotated === true);
    const failed = eventsSince(loginAt).filter((e) => e.session_ref === sessionRef && e.type === "session_refresh_failed").map((e) => `${detail(e).status}: ${detail(e).reason}`);
    add("Sign-in (you)", "4. Token refresh with rotation", rotated ? "pass" : "fail", rotated ? `${refreshed.length} refresh(es), refresh token rotated` : failed.length ? failed.join("; ") : "no refresh recorded");
  } else add("Sign-in (you)", "4. Token refresh with rotation", "not run", "skipped");

  if (staging) await stagingATest(step, sessionRef, loginAt, eventsSince);

  // 5: logout
  if (await step("STEP D. Logout: on the Account page choose \"Sign out\".")) {
    const row = sessionRow(sessionRef);
    const gone = !!row && !!row.refresh_token_deleted && !!row.access_token_deleted;
    const done = !!row && row.ended_reason === "logout" && gone;
    add("Sign-in (you)", "5. Logout clears session and tokens", done ? "pass" : "fail", row ? `ended: ${row.ended_reason ?? "no"}; stored tokens deleted: ${gone ? "yes" : "no"}. HCG Connect itself is not signed out (no end-session endpoint).` : "session not found");
  } else add("Sign-in (you)", "5. Logout clears session and tokens", "not run", "skipped");
  rl.close();
}

// ----------------------------------------------------------------- staging A-test (synthetic accounts)
/** The Store's own permission diagnosis (read-only towards HCG) for this session: /me and /check per Store feature. */
function diagnose(sessionRef: string): { checks: { permission: string; feature: string; storeDecision: string; perOrg?: { allowed: unknown; source: unknown }[] }[] } | null {
  const key = readFileSync(join(root, DIR, "secret.key"), "utf8").trim();
  const r = spawnSync(process.execPath, ["--import", "tsx", "server/src/permission-diagnosis-cli.ts", "--session-ref", sessionRef], {
    cwd: root, encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env, HCG_STORE_SECRET_KEY: key },
  });
  const line = (r.stdout ?? "").split("\n").reverse().find((l) => l.trim().startsWith("{"));
  if (!line) return null;
  const out = JSON.parse(line) as { error?: string; checks?: never };
  return out.error ? null : (out as never);
}
const decisions = (d: ReturnType<typeof diagnose>) =>
  d ? Object.fromEntries(d.checks.filter((c) => c.feature).map((c) => [c.feature, c.storeDecision === "granted"])) as Record<string, boolean> : null;
const menu = (x: Record<string, boolean>) =>
  `Upload and submit ${x["store.publish"] ? "✓" : "—"} · Approve ${x["store.release.approve"] ? "✓" : "—"} · Publish ${x["store.release.publish"] ? "✓" : "—"} · Offers and prices ${x["store.offers"] ? "✓" : "—"} · Control Center ${x["store.admin"] ? "opens" : "refused"}`;

async function stagingATest(step: (t: string) => Promise<boolean>, sessionRef: string, loginAt: number, eventsSince: (at: number) => Ev[]) {
  const G = "Staging A-test (you)" as const;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const yes = async (q: string) => /^y/i.test((await rl.question(`${q} [y/n]: `)).trim());

  // Session survives a reload; /api/v1/session names the staging issuer.
  if (await step(`STEP S1. Reload ${ORIGIN}/account. Then open ${ORIGIN}/api/v1/session in the same browser.`)) {
    const ok = await yes(`Does /api/v1/session show "signedIn": true and "issuer": "${ISSUER}" with "hcgEnvironment": "staging"?`);
    add(G, "Session after reload; /api/v1/session uses the staging issuer", ok ? "pass" : "fail", `observed by the tester; server: session ${sessionRef} active`);
  } else add(G, "Session after reload; /api/v1/session uses the staging issuer", "not run", "skipped");

  // Library and access reflect staging grants.
  if (await step(`STEP S2. Open ${ORIGIN}/library and ${ORIGIN}/account. Note what HCG Store shows for your apps and access.`)) {
    const ok = await yes("Do My Library and Account show only what staging grants this synthetic account (no production data, no error)?");
    add(G, "Library and access reflect staging", ok ? "pass" : "fail", "observed by the tester");
  } else add(G, "Library and access reflect staging", "not run", "skipped");

  // Control Center menus against staging /check.
  const before = decisions(diagnose(sessionRef));
  if (!before) add(G, "Control Center menus match staging /check", "fail", "the Store's permission diagnosis could not run for this session");
  else if (await step(`STEP S3. Staging /check answers for this account: ${menu(before)}.\nOpen ${ORIGIN}/control-center and look at the sidebar ("Your action permissions").`)) {
    const ok = await yes("Does the Control Center match that line exactly (opens or is refused; each ✓ and —)?");
    add(G, "Control Center menus match staging /check", ok ? "pass" : "fail", `staging /check: ${menu(before)}; tester ${ok ? "confirmed" : "saw a difference"}`);
  } else add(G, "Control Center menus match staging /check", "not run", "skipped");

  // store.offers: closed, opened by a staging grant, closed again by the revoke.
  if (before && !before["store.offers"]) add(G, "Offers and prices closed before the staging grant", "pass", "staging /check: store.offers not granted");
  else if (before) add(G, "Offers and prices closed before the staging grant", "fail", "store.offers was already granted on staging before the test");
  if (await step("STEP S4. Owner, on STAGING only: ERP › App Integrations › HCG Store › Feature access › grant \"Store pricing and offers\" (store.offers) to this synthetic account. Then reload the Control Center.")) {
    const after = decisions(diagnose(sessionRef));
    const seen = await yes("Does the sidebar now show \"Offers and prices ✓\"?");
    add(G, "Offers and prices opens after the staging grant", after?.["store.offers"] && seen ? "pass" : "fail", `staging /check store.offers: ${after ? (after["store.offers"] ? "granted" : "not granted") : "unavailable"}; tester saw ✓: ${seen ? "yes" : "no"}`);
    if (await step("STEP S5. Owner, on STAGING only: revoke store.offers again. Then reload the Control Center.")) {
      const revoked = decisions(diagnose(sessionRef));
      const seenClosed = await yes("Does the sidebar show \"Offers and prices —\" again?");
      add(G, "Offers and prices closes again after the revoke", revoked && !revoked["store.offers"] && seenClosed ? "pass" : "fail", `staging /check store.offers: ${revoked ? (revoked["store.offers"] ? "still granted" : "not granted") : "unavailable"}; tester saw —: ${seenClosed ? "yes" : "no"}`);
    } else add(G, "Offers and prices closes again after the revoke", "not run", "skipped");
  } else {
    add(G, "Offers and prices opens after the staging grant", "not run", "skipped");
    add(G, "Offers and prices closes again after the revoke", "not run", "skipped");
  }

  // Refresh after an hour (the staging access token's lifetime).
  if (await step(`STEP S6. Leave the browser signed in. At ${new Date(loginAt + 3_600_000).toLocaleTimeString()} or later (one hour after sign-in), reload ${ORIGIN}/account.`)) {
    const late = eventsSince(loginAt + 3_600_000).filter((e) => e.session_ref === sessionRef && e.type === "session_refreshed");
    const failed = eventsSince(loginAt).filter((e) => e.session_ref === sessionRef && e.type === "session_refresh_failed");
    const ended = eventsSince(loginAt).some((e) => e.session_ref === sessionRef && e.type === "session_ended");
    const ok = late.length > 0 && !ended && Date.now() - loginAt >= 3_600_000;
    add(G, "Refresh after an hour", ok ? "pass" : "fail", ok ? `${late.length} refresh(es) after ${new Date(loginAt + 3_600_000).toISOString()}, session still active` : Date.now() - loginAt < 3_600_000 ? "less than an hour since sign-in" : failed.length ? `refresh failed: ${failed.map((e) => detail(e).reason).join(", ")}` : "no refresh recorded after the hour");
  } else add(G, "Refresh after an hour", "not run", "skipped");
  rl.close();
}

// ----------------------------------------------------------------- report
function report(t0: number) {
  const outDir = join(root, DIR);
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `evidence-${MODE}-${new Date(t0).toISOString().replace(/[:.]/g, "-")}.md`);
  const rows = checks.map((c) => `| ${c.group} | ${c.item} | **${c.outcome}** | ${c.evidence.replace(/\|/g, "/")} |`).join("\n");
  const signInPassed = checks.filter((c) => c.group === "Sign-in (you)").every((c) => c.outcome === "pass") && checks.some((c) => c.group === "Sign-in (you)");
  writeFileSync(
    file,
    `# HCG Store × HCG Connect ${MODE} client: evidence\n\nRun ${new Date(t0).toISOString()} on ${ORIGIN}. Client ${CLIENT} (${MODE}), callback ${REDIRECT}.\nNo tokens, codes or cookies are included.\n\n| Group | Check | Result | Evidence |\n| --- | --- | --- | --- |\n${rows}\n\n${
      signInPassed ? "All sign-in checks passed with a real HCG account." : "The real sign-in flow has NOT fully passed; do not mark the client verified."
    }\n${staging ? `\nStaging, synthetic accounts. The ERP binding \`hcg-store-web-development\` stays \`configured_untested\` until the Owner has observed the complete flow (consent screen and callback) and records it on staging. This report is evidence for that record; it changes nothing at HCG.\n` : ""}`,
    { mode: 0o600 },
  );
  console.log(`\nReport: ${file}`);
}

const t0 = Date.now();
await configurationChecks();
const serverUp = await localChecks();
if (!autoOnly && serverUp) await guided(t0);
report(t0);
process.exit(checks.some((c) => c.outcome === "fail") ? 1 : 0);
