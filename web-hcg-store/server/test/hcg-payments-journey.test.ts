// @vitest-environment node
/**
 * COMPLETE SANDBOX PURCHASE LIFECYCLE through Sileo, across the real services:
 *
 *   Sileo client (simulated, as its source sends) → HCG Store (this repository: provider, checkout, delivery)
 *   → HCG Payments (its real server code, from an HCG Payments checkout) → SIMULATED Stripe (signed webhooks)
 *   → HCG test licensing service (HCG Payments' stand-in for central licensing: real grant contract)
 *   → HCG Store's central entitlement check (/check) → authorised .deb download.
 *
 * Simulated parts, stated plainly: Stripe (no Stripe TEST key is configured; the same journey runs against Stripe test
 * mode with `npm run testenv` in HCG Payments once a key exists), and HCG Connect (the Store's protocol-faithful mock:
 * an automated test cannot sign in to a real account). No money moves; nothing production is contacted.
 *
 * Needs an HCG Payments checkout with dependencies installed: HCG_PAYMENTS_CHECKOUT, or ../../hcg-payments next to
 * this repository (branch claude/wonderful-wright-gh10pc of F1r3srp3nt/HCG-Payments). Skipped otherwise.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as netServer } from "node:net";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStoreApp, type StoreApp } from "../src/app";
import { parseStoreConfig } from "../src/config";
import { openDatabase } from "../src/db";
import { HcgEcosystemAuthority } from "../src/entitlements";
import { HcgConnectClient } from "../src/hcg-connect";
import { loadRegistry } from "../src/registry";
import { MockHcgConnect } from "./mock-hcg-connect";
import { buildTestDeb } from "./tiny-deb";

const PAY = resolve(process.env.HCG_PAYMENTS_CHECKOUT ?? join(import.meta.dirname, "../../../../hcg-payments"));
const available = existsSync(join(PAY, "testenv/licensing.ts")) && existsSync(join(PAY, "src/main.ts")) && existsSync(join(PAY, "node_modules/jose"));

const PKG = "com.hakmicapitalgroup.animationcenter";
const CENTRAL = "hcg.animation.center";
const ALICE = { sub: "3b1d6c0e-2a4f-4b8e-9c1d-5e6f7a8b9c0d", email: "alice@example.test", name: "Alice (TEST)" };
const BOB = { sub: "8c2e4a6b-1d3f-4e5a-8b7c-9d0e1f2a3b4c", email: "bob@example.test", name: "Bob (TEST)" };

const freePort = () => new Promise<number>((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });

let idp: MockHcgConnect;
let app: StoreApp;
let store: Server;
let origin: string;
let paymentsUrl: string;
let services: any;
let paymentsServer: Server;
let stripe: any;
let licensingServer: Server;
let consoleToken: string;
let deb: Buffer;
let repoUrl: string;

describe.skipIf(!available)("Sileo × HCG Store × HCG Payments sandbox lifecycle (simulated Stripe)", () => {
  beforeAll(async () => {
    const imp = (p: string) => import(pathToFileURL(join(PAY, p)).href);
    const { createLicensing } = await imp("testenv/licensing.ts");
    const { startSimulatedStripe } = await imp("testenv/simulated-stripe.ts");
    const { parseConfig } = await imp("src/config.ts");
    const { buildServices } = await imp("src/main.ts");
    const dir = mkdtempSync(join(tmpdir(), "hcg-sileo-journey-"));
    const sec = { storeClient: randomBytes(32).toString("hex"), grant: randomBytes(32).toString("hex") };
    consoleToken = randomBytes(24).toString("base64url");

    idp = await new MockHcgConnect().start();
    const [storePort, payPort, licPort, stripePort] = await Promise.all([freePort(), freePort(), freePort(), freePort()]);
    origin = `http://127.0.0.1:${storePort}`;
    paymentsUrl = `http://127.0.0.1:${payPort}`;
    const licensingUrl = `http://127.0.0.1:${licPort}`;
    repoUrl = "https://repo.hcg-test.invalid/repo/";

    // 1. HCG's licensing (HCG Payments' stand-in, verifying the person's token from the mock HCG Connect).
    const licensing = createLicensing({ dbPath: join(dir, "licensing.sqlite"), grantSecret: sec.grant, issuer: idp.issuer, jwksUrl: `${idp.issuer}/.well-known/jwks.json`, products: { [CENTRAL]: "HCG Animation Center" } });
    licensingServer = await licensing.listen(licPort);
    // 2. Simulated Stripe, delivering signed events to HCG Payments.
    stripe = await startSimulatedStripe({ port: stripePort, webhookUrl: `${paymentsUrl}/v1/webhooks/stripe` });
    // 3. HCG Payments, with HCG Store as its commerce client.
    const clientsFile = join(dir, "clients.json");
    writeFileSync(clientsFile, JSON.stringify({ clients: [{ id: "hcg-store", name: "HCG Store (TEST)", kind: "commerce", org_id: "org_hcg", secret_env: "TEST_STORE_CLIENT_SECRET", return_origins: [origin] }] }));
    const pcfg = parseConfig({
      HCG_PAYMENTS_MODE: "test", HCG_PAYMENTS_DB: join(dir, "payments.sqlite"), HCG_PAYMENTS_CATALOG_FILE: join(PAY, "data/catalog.json"), HCG_PAYMENTS_CLIENTS_FILE: clientsFile,
      TEST_STORE_CLIENT_SECRET: sec.storeClient, HCG_PAYMENTS_GRANT_API_URL: `${licensingUrl}/api/public/ecosystem/v1/store/grants`, HCG_PAYMENTS_GRANT_SECRET: sec.grant,
      HCG_CONNECT_ISSUER: idp.issuer, HCG_CONNECT_JWKS_URL: `${idp.issuer}/.well-known/jwks.json`,
      HCG_PAYMENTS_STRIPE_SECRET_KEY: stripe.mock.secretKey, HCG_PAYMENTS_STRIPE_WEBHOOK_SECRET: stripe.mock.webhookSecret, HCG_PAYMENTS_STRIPE_API_BASE: stripe.base,
    });
    services = buildServices(pcfg, Date.now, fetch, { testConsole: { token: consoleToken, licensingUrl } });
    paymentsServer = await services.app.listen(payPort);

    // 4. HCG Store: a TEST catalogue with HCG Animation Center (central product, one approved release with a TEST .deb)
    //    and the offer HCG Payments prices (USD 1.99, price_hcg_animation_center_intro_usd).
    deb = buildTestDeb({ pkg: PKG, version: "0.1.0", name: "HCG Animation Center (TEST)" });
    const debSha = createHash("sha256").update(deb).digest("hex");
    const cat = join(dir, "catalogue");
    const storage = join(dir, "storage");
    mkdirSync(cat);
    mkdirSync(join(storage, "ac"), { recursive: true });
    writeFileSync(join(storage, "ac/test.deb"), deb);
    writeFileSync(join(cat, "products.json"), JSON.stringify({ schemaVersion: 1, products: [{
      id: "hcg-animation-center", slug: "hcg-animation-center", name: "HCG Animation Center", monogram: "AC",
      summary: "TEST ENVIRONMENT ONLY: animated backgrounds tweak used to test package-manager purchases.", description: ["TEST ENVIRONMENT ONLY."],
      category: "unclassified", developmentStatus: "testing", platforms: [{ platform: "ios", support: "in-development" }], currentReleaseId: "ac-0-1-0-test",
      registry: { status: "provisional", centralId: CENTRAL, references: [] }, catalogueNotes: ["Test environment only."],
    }] }));
    writeFileSync(join(cat, "releases.json"), JSON.stringify({ schemaVersion: 1, releases: [{
      id: "ac-0-1-0-test", productId: "hcg-animation-center", version: "0.1.0", build: null, channel: "beta", status: "approved", releaseDate: "2026-11-28",
      releaseNotes: ["TEST package."], artifacts: [{ id: "ac-deb", platform: "ios", architectures: ["iphoneos-arm64"], fileName: `${PKG}_0.1.0_iphoneos-arm64.deb`, format: "deb", sizeBytes: deb.length, sha256: debSha }],
    }] }));
    writeFileSync(join(dir, "offers.json"), JSON.stringify({ offers: [{
      id: "ac-intro-test", productId: "hcg-animation-center", centralProductId: CENTRAL, editionId: null, title: "HCG Animation Center (TEST)", kind: "one-time", interval: null,
      currency: "USD", unitAmount: 199, grants: [{ edition: "default" }], status: "approved-for-sale", payments: { productId: "hcg-animation-center", priceId: "price_hcg_animation_center_intro_usd" }, testOnly: true,
    }] }));
    writeFileSync(join(dir, "artifacts.json"), JSON.stringify({ artifacts: [{
      id: "ac-deb-0-1-0", productId: "hcg-animation-center", releaseId: "ac-0-1-0-test", catalogueArtifactId: "ac-deb", editionId: null, fileName: `${PKG}_0.1.0_iphoneos-arm64.deb`,
      contentType: "application/vnd.debian.binary-package", sha256: debSha, storageKey: "ac/test.deb", deliveryApproved: true, testOnly: true,
    }] }));
    const cfg = parseStoreConfig({
      HCG_STORE_MODE: "test", HCG_STORE_PUBLIC_ORIGIN: origin,
      HCG_CONNECT_ISSUER: idp.issuer, HCG_CONNECT_AUTHORIZATION_ENDPOINT: `${idp.issuer}/oauth/authorize`, HCG_CONNECT_TOKEN_ENDPOINT: `${idp.issuer}/oauth/token`,
      HCG_CONNECT_JWKS_URI: `${idp.issuer}/.well-known/jwks.json`, HCG_CONNECT_CLIENT_ID: idp.clientId, HCG_CONNECT_REDIRECT_URI: `${origin}/auth/callback`,
      HCG_ECOSYSTEM_API_URL: `${licensingUrl}/api/public/ecosystem/v1`, HCG_STORE_ENTITLEMENT_AUTHORITY: "hcg-ecosystem",
      HCG_STORE_PAYMENT_PROVIDER: "hcg-payments", HCG_STORE_PAYMENTS_URL: paymentsUrl, HCG_STORE_PAYMENTS_CLIENT_ID: "hcg-store", HCG_STORE_PAYMENTS_CLIENT_SECRET: sec.storeClient,
      HCG_STORE_PROTECTED_DOWNLOADS: "enabled", HCG_STORE_ARTIFACT_STORAGE_DIR: storage, HCG_STORE_STATIC_DIR: "",
      HCG_CATALOGUE_DIR: cat, HCG_STORE_OFFERS_FILE: join(dir, "offers.json"), HCG_STORE_ARTIFACTS_FILE: join(dir, "artifacts.json"),
      HCG_STORE_DATA_DIR: ":memory:", HCG_STORE_SESSION_RECHECK_SECONDS: "0", HCG_STORE_SILEO_PUBLIC_APPROVED: "founder-approved",
    });
    const registry = loadRegistry({ catalogueDir: cfg.catalogueDir, offersFile: cfg.offersFile, artifactsFile: cfg.artifactsFile, testMode: true });
    const db = openDatabase(":memory:");
    app = createStoreApp({ cfg, db, registry, connect: new HcgConnectClient(cfg.hcgConnect!), authority: new HcgEcosystemAuthority(cfg.ecosystem!.baseUrl), now: Date.now });
    store = createServer((req, res) => void app.handle(req, res));
    await new Promise<void>((ok) => store.listen(storePort, "127.0.0.1", ok));
    // The Payment Provider Studio's set-up (as an operator would): public TEST provider, sandbox payments, the channel.
    const p = app.commerce.profile();
    app.commerce.updateProfile("journey-operator", { ...p.value, availability: "public", paymentMode: "test", repositories: [repoUrl] }, p.revision);
    app.commerce.upsertChannel("journey-operator", PKG, { productId: "hcg-animation-center", editionId: null, status: "active", access: "paid", architectures: ["iphoneos-arm64"], minIos: null, maxIos: null, updatePolicy: "all-updates", repository: repoUrl });
  }, 60_000);

  afterAll(async () => {
    await new Promise((r) => store?.close(() => r(null)));
    await new Promise((r) => paymentsServer?.close(() => r(null)));
    await new Promise((r) => licensingServer?.close(() => r(null)));
    await stripe?.stop();
    await idp?.stop();
  });

  class Sileo {
    token: string | null = null;
    secret: string | null = null;
    constructor(public udid: string, public device = "iPhone12,5") {}
    async signIn(user: typeof ALICE) {
      idp.nextUser = user;
      const s = await fetch(`${origin}/api/sileo/v1/authenticate?udid=${this.udid}&model=${this.device}`, { redirect: "manual" });
      const a = await fetch(s.headers.get("location")!, { redirect: "manual" });
      const cb = new URL((await fetch(a.headers.get("location")!, { redirect: "manual" })).headers.get("location")!);
      expect(`${cb.protocol}//${cb.host}`).toBe("sileo://authentication_success");
      this.token = cb.searchParams.get("token");
      this.secret = cb.searchParams.get("payment_secret");
    }
    async post(path: string, extra: Record<string, unknown> = {}) {
      const r = await fetch(`${origin}/api/sileo/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "Sileo/2.5.1" }, body: JSON.stringify({ udid: this.udid, device: this.device, ...(this.token ? { token: this.token } : {}), ...extra }) });
      return (await r.json()) as Record<string, any>;
    }
    authorize(extra: Record<string, unknown> = {}) {
      return this.post(`package/${PKG}/authorize_download`, { version: "0.1.0", repo: repoUrl, architecture: "iphoneos-arm64", ...extra });
    }
  }
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const consoleState = async () => (await (await fetch(`${paymentsUrl}/testenv/api/state`, { headers: { cookie: `hcgp_testenv=${consoleToken}` } })).json()) as any;

  it("1-10: discovery, HCG Connect sign-in, price, sandbox payment, verified grant, download, denial, re-download, refund", async () => {
    // 1. Discovery and the official profile.
    const info = (await (await fetch(`${origin}/api/sileo/v1/info`)).json()) as Record<string, any>;
    expect(info).toMatchObject({ name: "HCG Store", authentication_banner: { button: "Sign in with HCG Connect" } });
    // 4 (signed out). The price HCG Store's offer sets and HCG Payments charges.
    const anon = new Sileo("00008101-000A1111AAAA1111");
    expect(await anon.post(`package/${PKG}/info`)).toEqual({ price: "$1.99", purchased: 0, available: 1 });
    // 2. Sign-in through HCG Connect (PKCE; the mock stands in for the person).
    const alice = new Sileo("00008101-000A2222BBBB2222");
    await alice.signIn(ALICE);
    // 3. Package information for the signed-in account.
    expect(await alice.post(`package/${PKG}/info`)).toEqual({ price: "$1.99", purchased: 0, available: 1 });
    expect((await alice.post("user_info")).items).toEqual([]);
    expect((await alice.authorize()).success).toBe(false); // not entitled yet
    // 5. Sandbox payment: Sileo opens HCG Store's page, which goes on to HCG Payments' hosted (simulated Stripe) checkout.
    const p = await alice.post(`package/${PKG}/purchase`, { payment_secret: alice.secret });
    expect(p.status).toBe(1);
    const toProvider = await fetch(p.url, { redirect: "manual" });
    expect(toProvider.status).toBe(302);
    const hosted = toProvider.headers.get("location")!;
    expect(hosted.startsWith(stripe.base)).toBe(true);
    // Coming back before paying shows "not completed" and grants nothing.
    expect(await (await fetch(`${p.url}?from=provider`)).text()).toContain("Payment not completed");
    // The person pays on the hosted page; Stripe's signed event reaches HCG Payments; then back to HCG Store's page.
    const back = await fetch(hosted, { method: "POST", body: new URLSearchParams({ outcome: "pay" }), redirect: "manual" });
    expect(back.status).toBe(303);
    expect(back.headers.get("location")).toBe(`${p.url}?from=provider`);
    // 6. Verified confirmation grants the entitlement: Stripe's signed event → HCG Payments → HCG's licensing. (Before the
    //    event, the purchase request, the hosted page and the return page granted nothing: checked above.)
    await services.outbox.deliver();
    const confirmed = await (await fetch(back.headers.get("location")!)).text();
    expect(confirmed).toContain("Purchase confirmed");
    expect(confirmed).toContain('href="sileo://payment_completed"');
    expect(await alice.post(`package/${PKG}/info`)).toEqual({ price: "Owned", purchased: 1, available: 1 });
    expect((await alice.post("user_info")).items).toEqual([PKG]);
    const state = await consoleState();
    expect(state.licensing.licences.find((l: any) => l.user_id === ALICE.sub)).toMatchObject({ status: "active", product_id: CENTRAL });
    // 7. The entitled package downloads: exact bytes (SHA-256 as HCG Repo would index it).
    const g = await alice.authorize();
    const dl = await fetch(g.url);
    expect(dl.status).toBe(200);
    expect(sha(Buffer.from(await dl.arrayBuffer()))).toBe(sha(deb));
    // Retry after an interruption: a new grant resumes with a byte range.
    const g2 = await alice.authorize();
    const part = await fetch(g2.url, { headers: { range: "bytes=0-99" } });
    const rest = await fetch(g2.url, { headers: { range: "bytes=100-" } });
    expect(sha(Buffer.concat([Buffer.from(await part.arrayBuffer()), Buffer.from(await rest.arrayBuffer())]))).toBe(sha(deb));
    // 8. Unauthorised downloads are denied: another account, a replayed spent grant, an expired-looking forged one.
    const bob = new Sileo("00008101-000A3333CCCC3333");
    await bob.signIn(BOB);
    expect(await bob.authorize()).toMatchObject({ success: false, error: "Your HCG account does not include this package." });
    expect((await fetch(g.url)).status).toBe(403);
    expect((await fetch(`${origin}/api/sileo/v1/download/${"x".repeat(43)}`)).status).toBe(403);
    // 9. Previously purchased: a second device, new sign-in, downloads without paying again; one account history.
    const ipad = new Sileo("00008103-000A4444DDDD4444", "iPad13,4");
    await ipad.signIn(ALICE);
    expect((await ipad.post("user_info")).items).toEqual([PKG]);
    expect((await fetch((await ipad.authorize()).url)).status).toBe(200);
    const web = await webSignIn(ALICE);
    const lib = (await (await web("/api/v1/library")).json()) as { purchases: { receiptNumber: string; channel: string; testOnly: boolean; amount: number; currency: string }[] };
    expect(lib.purchases).toEqual([expect.objectContaining({ channel: "package-manager", amount: 199, currency: "USD", testOnly: true })]);
    // 10. Refund (dual-control refund in HCG Payments' test console) revokes centrally; HCG Store enforces it at once.
    const pending = (await alice.authorize()).url as string;
    const order = state.orders.find((o: any) => o.customer.sub === ALICE.sub && o.status === "paid");
    const r = await fetch(`${paymentsUrl}/testenv/api/orders/${order.id}/refund`, { method: "POST", headers: { cookie: `hcgp_testenv=${consoleToken}`, origin: paymentsUrl, "content-type": "application/json" }, body: JSON.stringify({ reason: "TEST refund" }) });
    expect(r.status).toBe(200);
    await services.outbox.deliver();
    expect((await consoleState()).licensing.licences.find((l: any) => l.user_id === ALICE.sub)).toMatchObject({ status: "revoked" });
    expect(await alice.authorize()).toMatchObject({ success: false, error: "Your HCG account does not include this package." });
    expect((await fetch(pending)).status).toBe(403);
    expect((await alice.post("user_info")).items).toEqual([]);
    // Revocation of the device session from the account page.
    const pms = (await (await web("/api/v1/account/package-managers")).json()) as { packageManagers: { ref: string; deviceModel: string; status: string }[] };
    const ref = pms.packageManagers.find((d) => d.status === "active" && d.deviceModel === "iPad13,4")!.ref;
    expect((await web(`/api/v1/account/package-managers/${ref}/revoke`, { method: "POST", body: "{}" })).status).toBe(200);
    expect(await ipad.post("user_info")).toMatchObject({ success: false, invalidate: true });
  });

  it("a cancelled or declined sandbox payment grants nothing", async () => {
    const carol = new Sileo("00008101-000A5555EEEE5555");
    await carol.signIn({ sub: "5d6e7f80-1a2b-4c3d-8e9f-0a1b2c3d4e5f", email: "carol@example.test", name: "Carol (TEST)" });
    const p = await carol.post(`package/${PKG}/purchase`, { payment_secret: carol.secret });
    const hosted = (await fetch(p.url, { redirect: "manual" })).headers.get("location")!;
    await fetch(hosted, { method: "POST", body: new URLSearchParams({ outcome: "decline" }), redirect: "manual" });
    const cancel = await fetch(hosted, { method: "POST", body: new URLSearchParams({ outcome: "cancel" }), redirect: "manual" });
    await services.outbox.deliver();
    const page = await (await fetch(cancel.headers.get("location")!)).text();
    expect(page).toMatch(/Purchase cancelled|Payment not completed|Payment failed/);
    expect(await carol.post(`package/${PKG}/info`)).toMatchObject({ purchased: 0 });
    expect((await carol.authorize()).success).toBe(false);
  });
});

/** A minimal browser session on the Store (cookie jar, same-origin POSTs). */
async function webSignIn(user: typeof ALICE) {
  const jar = new Map<string, string>();
  const absorb = (r: Response) => { for (const c of r.headers.getSetCookie()) { const [pair] = c.split(";"); const i = pair!.indexOf("="); jar.set(pair!.slice(0, i), pair!.slice(i + 1)); } };
  const go = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    if (init.method && init.method !== "GET") { headers.set("origin", origin); headers.set("content-type", "application/json"); }
    const r = await fetch(path.startsWith("http") ? path : origin + path, { ...init, headers, redirect: "manual" });
    absorb(r);
    return r;
  };
  idp.nextUser = user;
  const start = await go("/auth/login?return_to=/library");
  const authz = await fetch(start.headers.get("location")!, { redirect: "manual" });
  await go(authz.headers.get("location")!.replace(origin, ""));
  return go;
}
