/**
 * HCG Connect relying party (server side). Follows the contract HCG's identity provider already
 * serves (Supabase Auth OAuth 2.1 server): authorization code + PKCE S256, ES256-signed tokens,
 * refresh-token rotation, no revocation or end-session endpoint.
 *
 * The browser never sees an HCG token: tokens stay on the server, sealed at rest, and the browser
 * holds only an opaque HttpOnly session cookie.
 */
import { createRemoteJWKSet, customFetch, jwtVerify, type JWTPayload } from "jose";
import type { HcgConnectSettings } from "./config";

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
}

export interface Identity {
  sub: string;
  email: string | null;
  name: string | null;
}

/** Refresh outcomes. "ended": HCG says the session no longer exists. "unavailable": try later. */
export type RefreshResult =
  | { status: "ok"; tokens: TokenSet; sub: string }
  | { status: "ended"; reason: string }
  | { status: "unavailable"; reason: string };

/** Error codes the provider uses for a refresh token that can never work again. */
const DEAD_REFRESH_CODES = new Set([
  "refresh_token_not_found",
  "refresh_token_already_used",
  "session_not_found",
  "session_expired",
  "invalid_grant",
  "user_not_found",
  "user_banned",
]);

/**
 * HCG Connect looked at the token and it is not valid: bad signature, expired, wrong issuer, malformed, signed by a key
 * HCG Connect does not publish (checked against a freshly fetched key set), no subject, or issued to a client that may
 * not use this API. The only verification outcome that means "this sign-in no longer works".
 */
export class TokenRejected extends Error {
  constructor(readonly reason: TokenRejectionReason, message: string) {
    super(message);
    this.name = "TokenRejected";
  }
}
export type TokenRejectionReason = "expired" | "invalid_signature" | "invalid_claims" | "malformed" | "unknown_signing_key" | "no_subject" | "client_not_allowed";

/**
 * The token could not be checked because HCG Connect's signing keys could not be obtained (network down, timeout, an
 * error or a non-key-set answer from HCG Connect), or because it is signed by a key that was not yet published when
 * the key set was last fetched. Says nothing about the token: never grants access, and never means "signed out".
 */
export class VerifierUnavailable extends Error {
  constructor(readonly reason: string, options?: { cause?: unknown }) {
    super(`HCG Connect's signing keys are unavailable (${reason}).`, options);
    this.name = "VerifierUnavailable";
  }
}

/** jose error codes that are a verdict on the token itself. */
const TOKEN_VERDICTS: Record<string, TokenRejectionReason> = {
  ERR_JWT_EXPIRED: "expired",
  ERR_JWS_SIGNATURE_VERIFICATION_FAILED: "invalid_signature",
  ERR_JWT_CLAIM_VALIDATION_FAILED: "invalid_claims",
  ERR_JOSE_ALG_NOT_ALLOWED: "invalid_claims",
  ERR_JWS_INVALID: "malformed",
  ERR_JWT_INVALID: "malformed",
};

/**
 * Sorts a verification failure into the three outcomes the API answers with: TokenRejected (401), VerifierUnavailable
 * (503) or anything else, which callers must treat as an internal failure (fail closed, 500).
 *
 * `keysWereRecent` is whether the key set had been fetched within the cooldown before this verification started. jose
 * refetches the key set when a token names an unknown key, but not during the cooldown; an unknown key then may be a
 * key HCG Connect has only just started using (rotation), so it is "unavailable, retry", not a rejection.
 */
export function classifyVerificationError(e: unknown, keysWereRecent: boolean): unknown {
  if (e instanceof TokenRejected || e instanceof VerifierUnavailable) return e;
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "";
  const message = e instanceof Error ? e.message : String(e);
  if (code in TOKEN_VERDICTS) return new TokenRejected(TOKEN_VERDICTS[code]!, message);
  if (code === "ERR_JWKS_NO_MATCHING_KEY") {
    return keysWereRecent ? new VerifierUnavailable("signing_key_not_yet_known", { cause: e }) : new TokenRejected("unknown_signing_key", "The token is signed by a key HCG Connect does not publish.");
  }
  if (code === "ERR_JWKS_TIMEOUT") return new VerifierUnavailable("jwks_timeout", { cause: e });
  if (code === "ERR_JWKS_INVALID") return new VerifierUnavailable("jwks_malformed", { cause: e });
  return e;
}

export interface JwksOptions {
  /** How long a fetched key set is used before it is fetched again (default 1 hour). */
  cacheMaxAgeMs?: number;
  /** Minimum time between key-set fetches caused by unknown keys (default 30 s). */
  cooldownMs?: number;
  /** Time allowed for one key-set fetch (default 5 s). */
  timeoutMs?: number;
}

export class HcgConnectClient {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    private readonly s: HcgConnectSettings,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    jwks: JwksOptions = {},
  ) {
    this.jwks = createRemoteJWKSet(new URL(s.jwksUri), {
      cacheMaxAge: jwks.cacheMaxAgeMs ?? 60 * 60 * 1000,
      cooldownDuration: jwks.cooldownMs ?? 30_000,
      timeoutDuration: jwks.timeoutMs ?? 5_000,
      [customFetch]: (url: string, init: RequestInit) => this.fetchKeySet(url, init),
    });
  }

  /**
   * Fetches HCG Connect's key set. Every way of not getting one (network error, timeout, non-200, a body that is not
   * a key set) becomes VerifierUnavailable, so it can never be mistaken for a verdict on a token.
   */
  private async fetchKeySet(url: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, init);
    } catch (e) {
      const name = (e as { name?: string })?.name;
      throw new VerifierUnavailable(name === "TimeoutError" || name === "AbortError" ? "jwks_timeout" : "jwks_network", { cause: e });
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new VerifierUnavailable(`jwks_http_${res.status}`);
    }
    let text: string;
    try {
      text = await res.text();
    } catch (e) {
      throw new VerifierUnavailable("jwks_network", { cause: e });
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new VerifierUnavailable("jwks_malformed");
    }
    if (!body || typeof body !== "object" || !Array.isArray((body as { keys?: unknown }).keys)) throw new VerifierUnavailable("jwks_malformed");
    return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
  }

  get clientId() {
    return this.s.clientId;
  }

  authorizationUrl(p: { state: string; nonce: string; codeChallenge: string }): string {
    const u = new URL(this.s.authorizationEndpoint);
    u.searchParams.set("response_type", "code");
    u.searchParams.set("client_id", this.s.clientId);
    u.searchParams.set("redirect_uri", this.s.redirectUri);
    u.searchParams.set("scope", this.s.scopes);
    u.searchParams.set("state", p.state);
    u.searchParams.set("nonce", p.nonce);
    u.searchParams.set("code_challenge", p.codeChallenge);
    u.searchParams.set("code_challenge_method", "S256");
    return u.toString();
  }

  private async tokenRequest(body: Record<string, string>): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; status: number; code: string }> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.s.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ ...body, client_id: this.s.clientId }).toString(),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
    } catch {
      return { ok: false, status: 0, code: "network" };
    }
    let json: Record<string, unknown> = {};
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      /* non-JSON */
    }
    if (!res.ok) {
      const code = String(json.error_code ?? json.error ?? `http_${res.status}`);
      return { ok: false, status: res.status, code };
    }
    return { ok: true, json };
  }

  private tokenSet(json: Record<string, unknown>, previousRefresh: string | null): TokenSet | null {
    const accessToken = typeof json.access_token === "string" ? json.access_token : null;
    if (!accessToken) return null;
    const expiresIn = typeof json.expires_in === "number" ? json.expires_in : 3600;
    const refreshToken = typeof json.refresh_token === "string" ? json.refresh_token : previousRefresh;
    return { accessToken, refreshToken, expiresAt: this.now() + expiresIn * 1000 };
  }

  /** Verifies the access token's signature, issuer and subject, and that it was issued to this client. */
  async verifyAccessToken(token: string): Promise<JWTPayload> {
    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: this.s.issuer,
      algorithms: ["ES256", "RS256"],
      clockTolerance: 120,
      currentDate: new Date(this.now()),
    });
    if (!payload.sub) throw new Error("Access token has no subject.");
    if (payload.client_id !== undefined && payload.client_id !== this.s.clientId) throw new Error("Access token was issued to another client.");
    return payload;
  }

  /**
   * Verifies a bearer access token presented to the publishing API: signature (JWKS), issuer, subject, and that it
   * was issued to one of the allow-listed HCG Connect clients (e.g. HCG Executable Maker). Never the Store's own
   * session token: those stay server-side.
   */
  async verifyAccessTokenFrom(token: string, allowedClientIds: string[]): Promise<JWTPayload> {
    const keysWereRecent = this.jwks.coolingDown;
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.jwks, {
        issuer: this.s.issuer,
        algorithms: ["ES256", "RS256"],
        clockTolerance: 30,
        currentDate: new Date(this.now()),
      }));
    } catch (e) {
      throw classifyVerificationError(e, keysWereRecent);
    }
    if (!payload.sub) throw new TokenRejected("no_subject", "Access token has no subject.");
    if (typeof payload.client_id !== "string" || !allowedClientIds.includes(payload.client_id)) {
      throw new TokenRejected("client_not_allowed", "This application is not allowed to publish to HCG Store.");
    }
    return payload;
  }

  async exchangeCode(code: string, verifier: string, nonce: string): Promise<{ tokens: TokenSet; identity: Identity }> {
    const r = await this.tokenRequest({ grant_type: "authorization_code", code, redirect_uri: this.s.redirectUri, code_verifier: verifier });
    if (!r.ok) throw new Error(`Code exchange failed (${r.code}).`);
    const tokens = this.tokenSet(r.json, null);
    const idToken = typeof r.json.id_token === "string" ? r.json.id_token : null;
    if (!tokens || !idToken) throw new Error("Token response is missing the access or ID token.");
    const { payload } = await jwtVerify(idToken, this.jwks, {
      issuer: this.s.issuer,
      audience: this.s.clientId,
      algorithms: ["ES256", "RS256"],
      clockTolerance: 120,
      currentDate: new Date(this.now()),
    });
    if (payload.nonce !== nonce) throw new Error("ID token nonce does not match.");
    if (!payload.sub) throw new Error("ID token has no subject.");
    const access = await this.verifyAccessToken(tokens.accessToken);
    if (access.sub !== payload.sub) throw new Error("Access token subject differs from the ID token.");
    const str = (v: unknown) => (typeof v === "string" && v.length ? v : null);
    return {
      tokens,
      identity: { sub: payload.sub, email: str(payload.email), name: str(payload.name) ?? str((payload as { full_name?: unknown }).full_name) },
    };
  }

  async refresh(refreshToken: string, expectedSub: string): Promise<RefreshResult> {
    const r = await this.tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
    if (!r.ok) {
      if (r.status === 0 || r.status === 429 || r.status >= 500) return { status: "unavailable", reason: `HCG Connect unavailable (${r.code}).` };
      if (DEAD_REFRESH_CODES.has(r.code) || r.status === 400 || r.status === 401) return { status: "ended", reason: r.code };
      return { status: "unavailable", reason: r.code };
    }
    const tokens = this.tokenSet(r.json, refreshToken);
    if (!tokens) return { status: "unavailable", reason: "Malformed token response." };
    try {
      const access = await this.verifyAccessToken(tokens.accessToken);
      if (access.sub !== expectedSub) return { status: "ended", reason: "subject_changed" };
      return { status: "ok", tokens, sub: access.sub! };
    } catch {
      return { status: "unavailable", reason: "Refreshed access token could not be verified." };
    }
  }
}
