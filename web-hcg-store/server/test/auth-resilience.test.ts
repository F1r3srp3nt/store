// @vitest-environment node
/**
 * AUTH-02: desktop sign-in resilience. A desktop app (Store Manager, Executable Maker) presents an HCG Connect access
 * token. Only a token HCG Connect's keys prove invalid is answered 401, which tells the app its saved sign-in no
 * longer works. When the keys cannot be obtained (network down, timeout, an error page, a key not yet published) the
 * answer is 503 with `retryable: true`, and an unexpected failure is 500. None of them ever grants access.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { errors } from "jose";
import { classifyVerificationError, HcgConnectClient, TokenRejected, VerifierUnavailable, type JwksOptions } from "../src/hcg-connect";
import { startHarness, type Harness } from "./harness";
import type { TestLedgerAuthority } from "../src/entitlements";
import { featureEdition } from "../src/entitlements";

const MAKER_CLIENT = "99999999-8888-4777-8666-555555555555";
const PUBLISHER = { sub: "user-publisher", email: "pub@example.test", name: "Publisher" };
const PRODUCT = "fixture-quasar-shell";
const RELEASE = { productId: PRODUCT, editionId: "standard", version: "1.2.0", build: "42", releaseNotes: ["Build."], compatibility: { minimumOs: { ios: "15.0" }, architectures: ["arm64"], notes: [] }, distribution: "paid", eligibility: "public" };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

let h: Harness | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await h?.stop();
  h = undefined;
});

async function start(jwks: JwksOptions = {}) {
  h = await startHarness({
    jwks: { timeoutMs: 300, cooldownMs: 250, ...jwks },
    env: { HCG_STORE_PUBLISHING: "enabled", HCG_STORE_PUBLISHING_CLIENT_IDS: MAKER_CLIENT, HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish", HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve", HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish" },
  });
  h.idp.otherClients.add(MAKER_CLIENT);
  (h.authority as TestLedgerAuthority).grant(PUBLISHER.sub, "*", featureEdition("store.publish"), "test", null);
  return h;
}

async function call(token: string, method = "GET", path = "/api/v1/publishing/whoami", body?: unknown) {
  const r = await fetch(h!.origin + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, headers: r.headers, body: (await r.json()) as { error?: { code: string; reason?: string; retryable?: boolean }; [k: string]: unknown } };
}

const token = () => h!.idp.accessToken(PUBLISHER, MAKER_CLIENT);

/** A 503 the app must answer by keeping its saved sign-in and trying again. */
function expectRetryable(r: Awaited<ReturnType<typeof call>>, reason: string) {
  expect(r.status, JSON.stringify(r.body)).toBe(503);
  expect(r.body.error).toMatchObject({ code: "hcg_unavailable", reason, retryable: true });
  expect(r.headers.get("retry-after")).toBe("30");
  expect(r.headers.get("www-authenticate")).toBeNull();
}

/** A 401: HCG Connect's keys prove the token invalid. */
function expectRejected(r: Awaited<ReturnType<typeof call>>, reason: string) {
  expect(r.status, JSON.stringify(r.body)).toBe(401);
  expect(r.body.error).toMatchObject({ code: "invalid_token", reason, retryable: false });
  expect(r.headers.get("www-authenticate")).toBe(`Bearer error="invalid_token", error_description="${reason}"`);
}

describe("AUTH-02: an unreachable HCG Connect is 503, never 401, and never access", () => {
  it("network interruption: the key set cannot be fetched → 503; after the network returns the same token works", async () => {
    await start();
    const t = await token();
    h!.idp.jwksMode = "reset";
    expectRetryable(await call(t), "jwks_network");
    // A change attempted during the outage is refused and creates nothing.
    expectRetryable(await call(t, "POST", "/api/v1/publishing/releases", RELEASE), "jwks_network");
    h!.idp.jwksMode = "ok";
    expect((await call(t)).status).toBe(200);
    const drafts = await call(t, "GET", "/api/v1/publishing/releases");
    expect(drafts.status).toBe(200);
    expect(JSON.stringify(drafts.body)).not.toContain("1.2.0");
  });

  it("JWKS timeout: a key-set request that never answers → 503 after the timeout, then recovery", async () => {
    await start({ timeoutMs: 300 });
    const t = await token();
    h!.idp.jwksMode = "hang";
    const began = Date.now();
    expectRetryable(await call(t), "jwks_timeout");
    expect(Date.now() - began).toBeLessThan(5_000);
    h!.idp.jwksMode = "ok";
    expect((await call(t)).status).toBe(200);
  });

  it("an error status or a maintenance page instead of the key set → 503", async () => {
    await start();
    const t = await token();
    h!.idp.jwksMode = 500;
    expectRetryable(await call(t), "jwks_http_500");
    h!.idp.jwksMode = 429;
    expectRetryable(await call(t), "jwks_http_429");
    h!.idp.jwksMode = "html";
    expectRetryable(await call(t), "jwks_malformed");
    h!.idp.jwksMode = "ok";
    expect((await call(t)).status).toBe(200);
  });

  it("cache expiry: cached keys keep working through an outage; once they expire the answer is 503 (not stale keys, not 401)", async () => {
    await start({ cacheMaxAgeMs: 400 });
    const t = await token();
    expect((await call(t)).status).toBe(200);
    const fetched = h!.idp.jwksRequests;
    h!.idp.jwksMode = "reset";
    expect((await call(t)).status).toBe(200); // the cached key set is still fresh: no fetch needed
    expect(h!.idp.jwksRequests).toBe(fetched);
    await sleep(450);
    expectRetryable(await call(t), "jwks_network"); // expired: must be fetched again, and cannot be
    h!.idp.jwksMode = "ok";
    expect((await call(t)).status).toBe(200);
  });

  it("an outage never lets an unverifiable token through: a forged token is 503 while the keys are unreachable, 401 once they are", async () => {
    await start();
    const forged = await h!.idp.forgedAccessToken(PUBLISHER, MAKER_CLIENT);
    h!.idp.jwksMode = "reset";
    expectRetryable(await call(forged), "jwks_network");
    h!.idp.jwksMode = "ok";
    expectRejected(await call(forged), "invalid_signature");
  });
});

describe("AUTH-02: key rotation", () => {
  it("a newly published key is picked up; tokens signed with the previous key keep working while it is published", async () => {
    await start({ cooldownMs: 200 });
    const before = await token();
    expect((await call(before)).status).toBe(200);
    await h!.idp.rotateKey({ publish: "now" });
    const after = await token();
    await sleep(250); // past the refetch cooldown
    expect((await call(after)).status).toBe(200);
    expect((await call(before)).status).toBe(200);
  });

  it("a token signed with a key not yet in the key set that was just fetched → 503 (retry), then 200 once it is published", async () => {
    await start({ cooldownMs: 300 });
    expect((await call(await token())).status).toBe(200); // key set fetched now
    const rotation = await h!.idp.rotateKey({ publish: "later" });
    const t = await token();
    expectRetryable(await call(t), "signing_key_not_yet_known");
    rotation.publish();
    await sleep(350);
    expect((await call(t)).status).toBe(200);
  });

  it("a key HCG Connect does not publish, confirmed by a fresh key set → 401", async () => {
    await start({ cooldownMs: 200 });
    expect((await call(await token())).status).toBe(200);
    await h!.idp.rotateKey({ publish: "later" }); // never published
    const t = await token();
    await sleep(250);
    expectRejected(await call(t), "unknown_signing_key");
  });

  it("a retired key: once HCG Connect stops publishing it, its tokens are 401", async () => {
    await start({ cooldownMs: 200, cacheMaxAgeMs: 300 });
    const old = await token();
    expect((await call(old)).status).toBe(200);
    await h!.idp.rotateKey({ publish: "now", retireOld: true });
    await sleep(350); // cache expired: the key set is fetched again and no longer has the old key
    expectRejected(await call(old), "unknown_signing_key");
    expect((await call(await token())).status).toBe(200);
  });
});

describe("AUTH-02: invalid credentials are still 401", () => {
  it("invalid signature", async () => {
    await start();
    expectRejected(await call(await h!.idp.forgedAccessToken(PUBLISHER, MAKER_CLIENT)), "invalid_signature");
  });

  it("expired credentials (beyond the 30 s clock tolerance)", async () => {
    await start();
    const t = await token();
    h!.clock.advance(h!.idp.accessTtlSeconds + 31);
    expectRejected(await call(t), "expired");
  });

  it("malformed tokens, and tokens issued to a client that may not publish", async () => {
    await start();
    expectRejected(await call("not-a-jwt"), "malformed");
    expectRejected(await call(await h!.idp.accessToken(PUBLISHER, h!.idp.clientId)), "client_not_allowed");
  });
});

describe("AUTH-02: unexpected verification failures fail closed", () => {
  it("an internal error in verification → 500, retryable, no access, nothing changed", async () => {
    await start();
    const t = await token();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const spy = vi.spyOn(HcgConnectClient.prototype, "verifyAccessTokenFrom").mockRejectedValue(new TypeError("Cannot read properties of undefined"));
    for (const [method, path, body] of [["GET", "/api/v1/publishing/whoami"], ["POST", "/api/v1/publishing/releases", RELEASE]] as const) {
      const r = await call(t, method, path, body);
      expect(r.status).toBe(500);
      expect(r.body.error).toMatchObject({ code: "sign_in_check_failed", retryable: true });
      expect(r.headers.get("www-authenticate")).toBeNull();
    }
    spy.mockRestore();
    expect(JSON.stringify((await call(t, "GET", "/api/v1/publishing/releases")).body)).not.toContain("1.2.0");
  });

  it("the response never echoes the token", async () => {
    await start();
    const forged = await h!.idp.forgedAccessToken(PUBLISHER, MAKER_CLIENT);
    const r = await call(forged);
    expect(JSON.stringify(r.body)).not.toContain(forged.split(".")[2]);
  });
});

describe("classifyVerificationError", () => {
  it.each([
    [new errors.JWTExpired("expired", {}), "expired"],
    [new errors.JWSSignatureVerificationFailed(), "invalid_signature"],
    [new errors.JWTClaimValidationFailed("iss", {}, "iss"), "invalid_claims"],
    [new errors.JOSEAlgNotAllowed("alg"), "invalid_claims"],
    [new errors.JWSInvalid("bad"), "malformed"],
    [new errors.JWTInvalid("bad"), "malformed"],
  ])("%s is a rejection (%s)", (e, reason) => {
    const c = classifyVerificationError(e, false);
    expect(c).toBeInstanceOf(TokenRejected);
    expect((c as TokenRejected).reason).toBe(reason);
  });

  it("an unknown key is a rejection only when the key set was just fetched for this token", () => {
    expect(classifyVerificationError(new errors.JWKSNoMatchingKey(), false)).toBeInstanceOf(TokenRejected);
    expect(classifyVerificationError(new errors.JWKSNoMatchingKey(), true)).toBeInstanceOf(VerifierUnavailable);
  });

  it("key-set problems are unavailability; anything else stays an unexpected error", () => {
    expect(classifyVerificationError(new errors.JWKSTimeout(), false)).toBeInstanceOf(VerifierUnavailable);
    expect(classifyVerificationError(new errors.JWKSInvalid(), false)).toBeInstanceOf(VerifierUnavailable);
    const odd = new TypeError("boom");
    expect(classifyVerificationError(odd, false)).toBe(odd);
    const generic = new errors.JOSEError("something else");
    expect(classifyVerificationError(generic, false)).toBe(generic);
    const multi = new errors.JWKSMultipleMatchingKeys();
    expect(classifyVerificationError(multi, false)).toBe(multi);
  });
});
