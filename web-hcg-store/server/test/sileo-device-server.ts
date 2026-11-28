/**
 * TEST ONLY. A private candidate repository and TEST HCG Store for qualifying Sileo (and Zebra) on a real jailbroken
 * iPhone, without production, real accounts or money (docs/SILEO-PAYMENT-PROVIDER.md §8, stage A).
 *
 *   DEVICE_ORIGIN=https://<your-tunnel-host> npm run sileo:device-test                         # Store TEST provider
 *   DEVICE_ORIGIN=https://<your-tunnel-host> DEVICE_PAYMENTS=hcg-payments \
 *     HCG_PAYMENTS_CHECKOUT=../hcg-payments npm run sileo:device-test                         # HCG Payments + simulated Stripe
 *
 * One public port (PORT, default 4180) behind an HTTPS tunnel serves:
 * - /candidate/: a PRIVATE candidate APT source (Release, Packages, payment_endpoint). It lists a paid TEST package
 *   (tagged cydia::commercial, Filename never served: delivered only by HCG Store after a verified purchase) and a free
 *   TEST package (an ordinary public download, no account), so both paths run on the phone;
 * - the TEST HCG Store (sign-in, provider, checkout, delivery, /library);
 * - /auth/v1/: the mock HCG Connect provider: sign-in is a TEST identity, never a real HCG account;
 * - /__stripe/: SIMULATED Stripe's hosted checkout page (HCG Payments mode only).
 * Both TEST packages install a single text file and run no scripts (tiny-deb.ts).
 *
 * Local controls on 127.0.0.1 only (CONTROL_PORT, default 4181, never tunnelled): POST /refund, GET /state.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createStoreApp } from "../src/app";
import { parseStoreConfig } from "../src/config";
import { openDatabase } from "../src/db";
import { HcgEcosystemAuthority, TestLedgerAuthority } from "../src/entitlements";
import { HcgConnectClient } from "../src/hcg-connect";
import { signTestEvent } from "../src/payments";
import { loadRegistry } from "../src/registry";
import { ROOT } from "./harness";
import { MockHcgConnect } from "./mock-hcg-connect";
import { buildTestDeb } from "./tiny-deb";

const ORIGIN = (process.env.DEVICE_ORIGIN ?? "").replace(/\/+$/, "");
if (!/^https:\/\/[a-z0-9.-]+$/i.test(ORIGIN)) {
  console.error("Set DEVICE_ORIGIN to the https origin of your tunnel, e.g. DEVICE_ORIGIN=https://example.trycloudflare.com");
  process.exit(1);
}
const PORT = Number(process.env.PORT ?? 4180);
const CONTROL_PORT = Number(process.env.CONTROL_PORT ?? 4181);
const MODE = process.env.DEVICE_PAYMENTS === "hcg-payments" ? "hcg-payments" : "test";
const PAY = resolve(process.env.HCG_PAYMENTS_CHECKOUT ?? join(ROOT, "../../hcg-payments"));
if (MODE === "hcg-payments" && !existsSync(join(PAY, "node_modules/jose"))) {
  console.error(`DEVICE_PAYMENTS=hcg-payments needs an HCG Payments checkout with dependencies (npm ci) at ${PAY} (HCG_PAYMENTS_CHECKOUT).`);
  process.exit(1);
}
const PAID = "com.hakmicapitalgroup.test.animationcenter";
const FREE = "com.hakmicapitalgroup.test.free";
const CENTRAL = "hcg.animation.center";
const TESTER = { sub: "4f1e2d3c-5b6a-4798-8a9b-0c1d2e3f4a5b", email: "device-tester@example.test", name: "TEST device tester" };
const SOURCE = `${ORIGIN}/candidate/`;
const freePort = () => new Promise<number>((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// ---------------------------------------------------------------- identity (mock HCG Connect, through the tunnel)
const idp = new MockHcgConnect();
await idp.start(0);
const idpPort = Number(new URL(idp.origin).port);
idp.origin = ORIGIN; // tokens are issued for the tunnel's origin
idp.nextUser = TESTER;
const localIdp = `http://127.0.0.1:${idpPort}/auth/v1`;

// ---------------------------------------------------------------- TEST packages and catalogue
const dir = mkdtempSync(join(tmpdir(), "hcg-device-"));
const paidDeb = buildTestDeb({ pkg: PAID, version: "0.1.0", name: "HCG Animation Center (TEST)" });
const freeDeb = buildTestDeb({ pkg: FREE, version: "1.0.0", name: "HCG Free Package (TEST)" });
const storage = join(dir, "storage");
mkdirSync(join(storage, "ac"), { recursive: true });
writeFileSync(join(storage, "ac/paid.deb"), paidDeb);
const cat = join(dir, "catalogue");
mkdirSync(cat);
writeFileSync(join(cat, "products.json"), JSON.stringify({ schemaVersion: 1, products: [{
  id: "hcg-animation-center", slug: "hcg-animation-center", name: "HCG Animation Center (TEST)", monogram: "AC",
  summary: "TEST ENVIRONMENT ONLY: a paid package used to qualify Sileo purchases. Installs one text file.", description: ["TEST ENVIRONMENT ONLY."],
  category: "unclassified", developmentStatus: "testing", platforms: [{ platform: "ios", support: "in-development" }], currentReleaseId: "ac-0-1-0-test",
  registry: { status: "provisional", centralId: CENTRAL, references: [] }, catalogueNotes: ["Test environment only."],
}] }));
writeFileSync(join(cat, "releases.json"), JSON.stringify({ schemaVersion: 1, releases: [{
  id: "ac-0-1-0-test", productId: "hcg-animation-center", version: "0.1.0", build: null, channel: "beta", status: "approved", releaseDate: "2026-11-28",
  releaseNotes: ["TEST package."], artifacts: [{ id: "ac-deb", platform: "ios", architectures: ["iphoneos-arm64"], fileName: `${PAID}_0.1.0_iphoneos-arm64.deb`, format: "deb", sizeBytes: paidDeb.length, sha256: sha(paidDeb) }],
}] }));
writeFileSync(join(dir, "offers.json"), JSON.stringify({ offers: [{
  id: "ac-intro-test", productId: "hcg-animation-center", centralProductId: CENTRAL, editionId: null, title: "HCG Animation Center (TEST)", kind: "one-time", interval: null,
  currency: "USD", unitAmount: 199, grants: [{ edition: "default" }], status: "approved-for-sale", payments: { productId: "hcg-animation-center", priceId: "price_hcg_animation_center_intro_usd" }, testOnly: true,
}] }));
writeFileSync(join(dir, "artifacts.json"), JSON.stringify({ artifacts: [{
  id: "ac-deb-0-1-0", productId: "hcg-animation-center", releaseId: "ac-0-1-0-test", catalogueArtifactId: "ac-deb", editionId: null, fileName: `${PAID}_0.1.0_iphoneos-arm64.deb`,
  contentType: "application/vnd.debian.binary-package", sha256: sha(paidDeb), storageKey: "ac/paid.deb", deliveryApproved: true, testOnly: true,
}] }));

// ---------------------------------------------------------------- payments
let stripePort = 0;
let refund: () => Promise<string>;
let paymentsEnv: Record<string, string> = { HCG_STORE_PAYMENT_PROVIDER: "test" };
let entitlement: "test-ledger" | "hcg-ecosystem" = "test-ledger";
let ecosystemUrl = "";
let services: any = null;
if (MODE === "hcg-payments") {
  const imp = (p: string) => import(pathToFileURL(join(PAY, p)).href);
  const { createLicensing } = await imp("testenv/licensing.ts");
  const { startSimulatedStripe } = await imp("testenv/simulated-stripe.ts");
  const { parseConfig } = await imp("src/config.ts");
  const { buildServices } = await imp("src/main.ts");
  const [payPort, licPort, sPort] = await Promise.all([freePort(), freePort(), freePort()]);
  stripePort = sPort;
  const sec = { client: randomBytes(32).toString("hex"), grant: randomBytes(32).toString("hex"), console: randomBytes(24).toString("base64url") };
  const licensing = createLicensing({ dbPath: join(dir, "licensing.sqlite"), grantSecret: sec.grant, issuer: `${ORIGIN}/auth/v1`, jwksUrl: `${localIdp}/.well-known/jwks.json`, products: { [CENTRAL]: "HCG Animation Center (TEST)" } });
  await licensing.listen(licPort);
  const stripe = await startSimulatedStripe({ port: sPort, webhookUrl: `http://127.0.0.1:${payPort}/v1/webhooks/stripe` });
  stripe.mock.checkoutBase = `${ORIGIN}/__stripe`; // the phone reaches the hosted page through the tunnel
  const clients = join(dir, "clients.json");
  writeFileSync(clients, JSON.stringify({ clients: [{ id: "hcg-store", name: "HCG Store (device TEST)", kind: "commerce", org_id: "org_hcg", secret_env: "DEVICE_STORE_CLIENT_SECRET", return_origins: [ORIGIN] }] }));
  const pcfg = parseConfig({
    HCG_PAYMENTS_MODE: "test", HCG_PAYMENTS_DB: join(dir, "payments.sqlite"), HCG_PAYMENTS_CATALOG_FILE: join(PAY, "data/catalog.json"), HCG_PAYMENTS_CLIENTS_FILE: clients,
    DEVICE_STORE_CLIENT_SECRET: sec.client, HCG_PAYMENTS_GRANT_API_URL: `http://127.0.0.1:${licPort}/api/public/ecosystem/v1/store/grants`, HCG_PAYMENTS_GRANT_SECRET: sec.grant,
    HCG_CONNECT_ISSUER: `${ORIGIN}/auth/v1`, HCG_CONNECT_JWKS_URL: `${localIdp}/.well-known/jwks.json`,
    HCG_PAYMENTS_STRIPE_SECRET_KEY: stripe.mock.secretKey, HCG_PAYMENTS_STRIPE_WEBHOOK_SECRET: stripe.mock.webhookSecret, HCG_PAYMENTS_STRIPE_API_BASE: stripe.base,
  });
  services = buildServices(pcfg, Date.now, fetch, { testConsole: { token: sec.console } });
  await services.app.listen(payPort);
  setInterval(() => void services.outbox.deliver().catch(() => undefined), 3_000);
  paymentsEnv = { HCG_STORE_PAYMENT_PROVIDER: "hcg-payments", HCG_STORE_PAYMENTS_URL: `http://127.0.0.1:${payPort}`, HCG_STORE_PAYMENTS_CLIENT_ID: "hcg-store", HCG_STORE_PAYMENTS_CLIENT_SECRET: sec.client };
  entitlement = "hcg-ecosystem";
  ecosystemUrl = `http://127.0.0.1:${licPort}/api/public/ecosystem/v1`;
  refund = async () => {
    const st = (await (await fetch(`http://127.0.0.1:${payPort}/testenv/api/state`, { headers: { cookie: `hcgp_testenv=${sec.console}` } })).json()) as { orders: { id: string; status: string }[] };
    const o = st.orders.find((x) => x.status === "paid");
    if (!o) return "No paid TEST order.";
    const r = await fetch(`http://127.0.0.1:${payPort}/testenv/api/orders/${o.id}/refund`, { method: "POST", headers: { cookie: `hcgp_testenv=${sec.console}`, origin: `http://127.0.0.1:${payPort}`, "content-type": "application/json" }, body: JSON.stringify({ reason: "TEST refund on the device" }) });
    await services.outbox.deliver();
    return `Refund through HCG Payments: ${r.status} ${await r.text()}`;
  };
}

// ---------------------------------------------------------------- HCG Store (TEST)
const cfg = parseStoreConfig({
  HCG_STORE_MODE: "test", HCG_STORE_PUBLIC_ORIGIN: ORIGIN,
  HCG_CONNECT_ISSUER: `${ORIGIN}/auth/v1`, HCG_CONNECT_AUTHORIZATION_ENDPOINT: `${ORIGIN}/auth/v1/oauth/authorize`,
  // Server-to-server calls stay on this machine.
  HCG_CONNECT_TOKEN_ENDPOINT: `${localIdp}/oauth/token`, HCG_CONNECT_JWKS_URI: `${localIdp}/.well-known/jwks.json`,
  HCG_CONNECT_CLIENT_ID: idp.clientId, HCG_CONNECT_REDIRECT_URI: `${ORIGIN}/auth/callback`,
  HCG_STORE_ENTITLEMENT_AUTHORITY: entitlement, ...(ecosystemUrl ? { HCG_ECOSYSTEM_API_URL: ecosystemUrl } : {}),
  ...paymentsEnv,
  HCG_STORE_PROTECTED_DOWNLOADS: "enabled", HCG_STORE_ARTIFACT_STORAGE_DIR: storage,
  HCG_STORE_STATIC_DIR: existsSync(join(ROOT, "dist-fixture")) ? join(ROOT, "dist-fixture") : "",
  HCG_CATALOGUE_DIR: cat, HCG_STORE_OFFERS_FILE: join(dir, "offers.json"), HCG_STORE_ARTIFACTS_FILE: join(dir, "artifacts.json"),
  HCG_STORE_SILEO_PUBLIC_APPROVED: "founder-approved",
});
const registry = loadRegistry({ catalogueDir: cfg.catalogueDir, offersFile: cfg.offersFile, artifactsFile: cfg.artifactsFile, testMode: true });
const db = openDatabase(":memory:");
const ledger = new TestLedgerAuthority(db, Date.now);
const authority = entitlement === "hcg-ecosystem" ? new HcgEcosystemAuthority(cfg.ecosystem!.baseUrl) : ledger;
const app = createStoreApp({ cfg, db, registry, connect: new HcgConnectClient(cfg.hcgConnect!), authority, now: Date.now });
// The Studio's set-up, as the operator would make it: provider public to this TEST server, sandbox payments, the
// private candidate source associated, the paid TEST package's channel active.
const profile = app.commerce.profile();
app.commerce.updateProfile("device-test-operator", { ...profile.value, availability: "public", paymentMode: "test", repositories: [SOURCE] }, profile.revision);
app.commerce.upsertChannel("device-test-operator", PAID, { productId: "hcg-animation-center", editionId: null, status: "active", access: "paid", architectures: ["iphoneos-arm64"], minIos: "15.0", maxIos: null, updatePolicy: "all-updates", repository: SOURCE });
if (MODE === "test") {
  refund = async () => {
    const p = app.ledger.purchasesFor(TESTER.sub).find((x) => x.status === "paid");
    if (!p) return "No paid TEST purchase.";
    const raw = JSON.stringify({ id: `evt_refund_${Date.now()}`, type: "payment.refunded", checkoutId: p.checkout_id, paymentId: p.provider_payment_id, amount: p.amount, currency: p.currency });
    const r = await fetch(`http://127.0.0.1:${PORT}/api/v1/payments/webhook/test`, { method: "POST", headers: { "hcg-test-signature": signTestEvent(cfg.testPaymentWebhookSecret!, raw, Date.now()) }, body: raw });
    return `Refund event: ${r.status} ${await r.text()}`;
  };
}

// ---------------------------------------------------------------- the private candidate source
function stanza(f: Record<string, string | number>) {
  return Object.entries(f).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n";
}
const packages = [
  stanza({ Package: PAID, Version: "0.1.0", Architecture: "iphoneos-arm64", Name: "HCG Animation Center (TEST)", Description: "TEST paid package: installs one text file. Bought through HCG Store (sandbox, no money).", Section: "Tweaks", Maintainer: "Hakmi Capital Group", Author: "Hakmi Capital Group", Tag: "cydia::commercial", Filename: `protected/${PAID}_0.1.0_iphoneos-arm64.deb`, Size: paidDeb.length, SHA256: sha(paidDeb), Depends: "firmware (>= 15.0)" }),
  stanza({ Package: FREE, Version: "1.0.0", Architecture: "iphoneos-arm64", Name: "HCG Free Package (TEST)", Description: "TEST free package: installs one text file, no account and no payment.", Section: "Tweaks", Maintainer: "Hakmi Capital Group", Author: "Hakmi Capital Group", Filename: `debs/${FREE}_1.0.0_iphoneos-arm64.deb`, Size: freeDeb.length, SHA256: sha(freeDeb) }),
].join("\n");
const release = ["Origin: HCG Repo (private candidate, TEST)", "Label: HCG Repo Candidate (TEST)", "Suite: candidate", "Version: 1.0", "Codename: hcg-candidate-test", "Architectures: iphoneos-arm64", "Components: main",
  "Description: PRIVATE TEST SOURCE for qualifying HCG Store as the payment provider. Not HCG Repo.", "SHA256:", ` ${sha(Buffer.from(packages))} ${Buffer.byteLength(packages)} Packages`, ""].join("\n");

function candidate(req: IncomingMessage, res: ServerResponse, path: string) {
  const text = (body: string | Buffer, type = "text/plain; charset=utf-8") => { res.writeHead(200, { "content-type": type, "cache-control": "no-store", "x-robots-tag": "noindex" }); res.end(req.method === "HEAD" ? undefined : body); };
  if (path === "Release") return text(release);
  if (path === "Packages") return text(packages);
  if (path === "payment_endpoint") return text(`${ORIGIN}/api/sileo/v1/`); // the URL alone (HCG Repo writes it without a newline)
  if (path === `debs/${FREE}_1.0.0_iphoneos-arm64.deb`) return text(freeDeb, "application/vnd.debian.binary-package"); // free: a plain public file
  res.writeHead(404).end(); // includes protected/…: paid bytes are never served from the source
}

function proxy(req: IncomingMessage, res: ServerResponse, port: number, path: string) {
  const up = httpRequest({ host: "127.0.0.1", port, path, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on("error", () => res.writeHead(502).end());
  req.pipe(up);
}

createServer((req, res) => {
  const url = req.url ?? "/";
  if (url.startsWith("/candidate/")) return candidate(req, res, url.slice("/candidate/".length).split("?")[0]!);
  if (url.startsWith("/auth/v1/")) return proxy(req, res, idpPort, url);
  if (stripePort && url.startsWith("/__stripe/")) return proxy(req, res, stripePort, url.slice("/__stripe".length));
  void app.handle(req, res);
}).listen(PORT, "127.0.0.1");

createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/refund") return void res.writeHead(200).end(`${await refund()}\n`);
  if (req.method === "GET" && req.url === "/state") {
    const state = {
      mode: MODE,
      packageManagers: db.prepare("SELECT ref, client, device_model, revoked_at FROM repo_tokens").all(),
      downloadGrants: db.prepare("SELECT artifact_id, version, architecture, fetches, completed_at IS NOT NULL AS completed, expires_at FROM repo_download_grants ORDER BY created_at DESC LIMIT 10").all(),
      storePurchases: app.ledger.purchasesFor(TESTER.sub).map((p) => ({ id: p.id, status: p.status, channel: p.channel })),
    };
    res.writeHead(200, { "content-type": "application/json" });
    return void res.end(JSON.stringify(state, null, 2) + "\n");
  }
  res.writeHead(404).end();
}).listen(CONTROL_PORT, "127.0.0.1");

console.log(`TEST HCG Store and private candidate source for ${ORIGIN} (payments: ${MODE === "hcg-payments" ? "HCG Payments + SIMULATED Stripe" : "HCG Store TEST provider"})`);
console.log(`  Add this source in Sileo:  ${SOURCE}`);
console.log(`  Paid TEST package:         ${PAID} 0.1.0, USD 1.99 (TEST), SHA-256 ${sha(paidDeb)}`);
console.log(`  Free TEST package:         ${FREE} 1.0.0, SHA-256 ${sha(freeDeb)}`);
console.log(`  Library (TEST sign-in):    ${ORIGIN}/library`);
console.log(`  Local controls:            curl -X POST http://127.0.0.1:${CONTROL_PORT}/refund   ·   curl http://127.0.0.1:${CONTROL_PORT}/state`);
console.log(`  Listening on http://127.0.0.1:${PORT} (point your tunnel here). No money moves; sign-in is a TEST identity.`);
