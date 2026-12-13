// @vitest-environment node
/**
 * HCG's synthetic STAGING backend (main-site staging handoffs, 2 Dec 2026): a local test Store may trust it, with
 * exactly the issued values; production never does; staging and production never mix. Production configuration
 * (fly.toml) is unchanged.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEnvFile } from "../../scripts/hcg-dev-env";
import { ConfigError, hcgEnvironmentOf, parseStoreConfig, STAGING_HCG } from "../src/config";

const root = resolve(import.meta.dirname, "../..");
const staging = () => ({ ...loadEnvFile(join(root, "server/dev/hcg-connect.staging.env")), HCG_STORE_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") });
/** fly.toml [env], as `hcg-dev-verify --production` reads it. */
function flyEnv(): Record<string, string> {
  const section = readFileSync(join(root, "fly.toml"), "utf8").split(/^\[env\]\s*$/m)[1]!.split(/^\[/m)[0]!;
  const env: Record<string, string> = {};
  for (const m of section.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*"([^"]*)"\s*(?:#.*)?$/gm)) env[m[1]!] = m[2]!;
  return env;
}
const refused = (env: Record<string, string | undefined>) => {
  try {
    parseStoreConfig(env);
    return "";
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    return e.problems.join("\n");
  }
};

describe("HCG staging test Store (server/dev/hcg-connect.staging.env)", () => {
  it("uses exactly the issued staging values, in test mode, at the registered loopback, with publication off", () => {
    const c = parseStoreConfig(staging());
    expect(c.mode).toBe("test");
    expect(c.publicOrigin).toBe("http://127.0.0.1:8787");
    expect(c.hcgConnect).toMatchObject({
      issuer: "https://pkpbtkucqecpuphcwouz.supabase.co/auth/v1",
      authorizationEndpoint: "https://pkpbtkucqecpuphcwouz.supabase.co/auth/v1/oauth/authorize",
      tokenEndpoint: "https://pkpbtkucqecpuphcwouz.supabase.co/auth/v1/oauth/token",
      jwksUri: "https://pkpbtkucqecpuphcwouz.supabase.co/auth/v1/.well-known/jwks.json",
      clientId: "11f1d8dd-82ed-4a4d-be69-2b11fd8a2d83",
      redirectUri: "http://127.0.0.1:8787/auth/callback",
      scopes: "openid email profile",
    });
    expect(c.ecosystem?.baseUrl).toBe("https://migration.hakmicapitalgroup.com/api/public/ecosystem/v1");
    expect(c.entitlementAuthority).toBe("hcg-ecosystem");
    expect(c.publishing).toMatchObject({ mode: "uploads", publicationEnabled: false, clientIds: ["2bf540c6-9313-428f-b60b-f6c40e4fa595"], adminCentralId: "store.admin", offersCentralId: "store.offers" });
    expect(c.paymentProvider).toBe("none");
    expect(c.protectedDownloads).toBe(false);
    expect(c.grants).toBeNull();
    expect(hcgEnvironmentOf(c.hcgConnect!.issuer)).toBe("staging");
  });

  it("refuses to run in production mode, on the production Store address, or mixed with production HCG", () => {
    expect(refused({ ...staging(), HCG_STORE_MODE: "production", HCG_STORE_PUBLIC_ORIGIN: "https://store.example.test", HCG_CONNECT_REDIRECT_URI: "https://store.example.test/auth/callback" })).toMatch(/STAGING issuer\. A production Store never trusts staging/);
    expect(refused({ ...staging(), HCG_STORE_PUBLIC_ORIGIN: "https://store.hakmicapitalgroup.com", HCG_CONNECT_REDIRECT_URI: "https://store.hakmicapitalgroup.com/auth/callback" })).toMatch(/production Store address must never trust HCG's staging issuer/);
    expect(refused({ ...staging(), HCG_ECOSYSTEM_API_URL: "https://beta.hakmicapitalgroup.com/api/public/ecosystem/v1" })).toMatch(/must be on migration\.hakmicapitalgroup\.com, never production HCG/);
    // A production client ID with the staging issuer: never reuse production clients.
    expect(refused({ ...staging(), HCG_CONNECT_CLIENT_ID: flyEnv().HCG_CONNECT_CLIENT_ID })).toMatch(/must be HCG Store's staging client/);
    // Only staging desktop clients (HCG Store Manager's staging client) may call its publishing API.
    expect(refused({ ...staging(), HCG_STORE_PUBLISHING_CLIENT_APPS: "fb9b6edf-2bfc-4b5e-a354-dbb1af697029=hcg-executable-maker" })).toMatch(/not a staging client/);
  });
});

describe("production configuration (fly.toml) is unchanged and refuses every staging value", () => {
  const prod = () => ({ ...flyEnv(), HCG_STORE_SECRET_KEY: Buffer.alloc(32, 9).toString("base64") });

  it("fly.toml still trusts production HCG only and contains no staging identifier", () => {
    const toml = readFileSync(join(root, "fly.toml"), "utf8");
    for (const v of [STAGING_HCG.issuerHost, STAGING_HCG.apiHost, STAGING_HCG.storeWebClientId, STAGING_HCG.storeManagerClientId]) expect(toml).not.toContain(v);
    const c = parseStoreConfig(prod());
    expect(c.mode).toBe("production");
    expect(hcgEnvironmentOf(c.hcgConnect!.issuer)).toBe("production");
    expect(c.publicOrigin).toBe("https://store.hakmicapitalgroup.com");
  });

  it("refuses the staging issuer, staging clients and the staging API in production", () => {
    const p = prod();
    expect(refused({ ...p, HCG_CONNECT_ISSUER: STAGING_HCG.issuer })).toMatch(/STAGING issuer/);
    expect(refused({ ...p, HCG_CONNECT_CLIENT_ID: STAGING_HCG.storeWebClientId })).toMatch(/STAGING client and is refused in production/);
    expect(refused({ ...p, HCG_ECOSYSTEM_API_URL: "https://migration.hakmicapitalgroup.com/api/public/ecosystem/v1" })).toMatch(/STAGING API and is refused in production/);
    expect(refused({ ...p, HCG_STORE_PUBLISHING_CLIENT_IDS: `${flyEnv().HCG_STORE_PUBLISHING_CLIENT_IDS},${STAGING_HCG.storeManagerClientId}` })).toMatch(/STAGING client and is refused in production/);
  });
});
