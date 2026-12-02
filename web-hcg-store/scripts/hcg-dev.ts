/**
 * Starts the HCG Store server locally against the REAL HCG Connect, with the development client
 * (server/dev/hcg-connect.development.env). `npm run hcg:dev`
 * With `--staging` (`npm run hcg:staging`): a local TEST Store against HCG's synthetic STAGING backend
 * (server/dev/hcg-connect.staging.env, data in .hcg-staging/). See docs/STAGING.md.
 *
 * - Creates `.hcg-dev/secret.key` (or `.hcg-staging/secret.key`) on first run (32 random bytes, mode 0600, git-ignored), so sealed
 *   sessions survive a restart. It is never printed.
 * - Refuses to start without a built storefront in `dist/` (run `npm run build` first).
 * Tokens stay in the server; the browser gets only an HttpOnly cookie. Nothing here logs a token.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadEnvFile } from "./hcg-dev-env";

const root = resolve(import.meta.dirname, "..");
process.chdir(root);

// `--staging`: a local TEST Store against HCG's synthetic staging backend (docs/STAGING.md); otherwise the development
// client against production HCG Connect. Each profile keeps its own data and key directory.
const staging = process.argv.includes("--staging");
const envFile = staging ? "server/dev/hcg-connect.staging.env" : "server/dev/hcg-connect.development.env";
const dir = staging ? ".hcg-staging" : ".hcg-dev";
const env = loadEnvFile(join(root, envFile));
if (!existsSync(join(root, "dist/index.html"))) {
  console.error(`No built storefront in dist/. Run \`npm run build\` first, then \`npm run ${staging ? "hcg:staging" : "hcg:dev"}\`.`);
  process.exit(1);
}
for (const sub of ["data", "artifacts"]) mkdirSync(join(root, dir, sub), { recursive: true, mode: 0o700 });
const keyFile = join(root, dir, "secret.key");
if (!existsSync(keyFile)) {
  writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });
  chmodSync(keyFile, 0o600);
}
for (const [k, v] of Object.entries(env)) if (process.env[k] === undefined) process.env[k] = v;
process.env.HCG_STORE_SECRET_KEY = readFileSync(keyFile, "utf8").trim();

if (staging) {
  console.log("HCG Store: local TEST Store against HCG's STAGING backend (synthetic accounts)");
  console.log(`  Store:        ${env.HCG_STORE_PUBLIC_ORIGIN}   (HCG Store Manager: use this as the test Store URL)`);
  console.log(`  Issuer:       ${env.HCG_CONNECT_ISSUER}`);
  console.log(`  Web client:   ${env.HCG_CONNECT_CLIENT_ID}, callback ${env.HCG_CONNECT_REDIRECT_URI}`);
  console.log(`  Central API:  ${env.HCG_ECOSYSTEM_API_URL}`);
  console.log(`  Desktop:      ${env.HCG_STORE_PUBLISHING_CLIENT_APPS}`);
  console.log("  Publishing in uploads mode: approval and publication are OFF. Payments and downloads are off.");
  console.log(`  Open ${env.HCG_STORE_PUBLIC_ORIGIN}/account and choose "Sign in with HCG Connect". Stop with Ctrl-C.`);
} else {
  console.log("HCG Store (local development, real HCG Connect, development client)");
  console.log(`  Open ${env.HCG_STORE_PUBLIC_ORIGIN}/account and choose "Sign in with HCG Connect".`);
  console.log("  Purchases and protected downloads are disabled. Stop with Ctrl-C.");
}
await import("../server/src/main");
