/**
 * Licence key ceremony tooling (docs/LICENCE-KEY-CEREMONY.md). Offline: no database, no network.
 *
 *   npm run licence:keys -- generate --kid test-lic-1 --private-out <file> [--backup-out <file>] [--status current|next]
 *   npm run licence:keys -- public-entry --private <file> --kid <kid> --status next|retired
 *   npm run licence:keys -- check --kid <current kid> --private <file> --verification-keys <file>
 *
 * The private key is written only to the file named (mode 0400, never overwritten) and never printed. --backup-out
 * writes a second copy encrypted with the passphrase in HCG_LICENCE_BACKUP_PASSPHRASE (read from the environment so
 * it is not in the shell history; at least 16 characters). Output on stdout is public: kid, public JWK, fingerprint.
 *
 * Production key ids (not "test-…") are refused unless HCG_STORE_LICENCE_CEREMONY=founder-approved AND
 * --production-ceremony are both given. No production key generation is authorised yet.
 */
import { createPrivateKey } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { CeremonyError, checkKeySet, generateLicenceKey, verificationEntry } from "./licence-ceremony";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  const v = i > 0 ? process.argv[i + 1] : undefined;
  return v === undefined || v.startsWith("--") ? undefined : v;
};
const need = (name: string) => {
  const v = arg(name);
  if (!v) throw new CeremonyError(`${name} is required.`);
  return v;
};
const out = (x: unknown) => process.stdout.write(JSON.stringify(x, null, 2) + "\n");

try {
  const cmd = process.argv[2];
  if (cmd === "generate") {
    const kid = need("--kid");
    const production = process.argv.includes("--production-ceremony") && process.env.HCG_STORE_LICENCE_CEREMONY === "founder-approved";
    const status = arg("--status") ?? "current";
    if (status !== "current" && status !== "next") throw new CeremonyError("--status is current or next.");
    const privateOut = need("--private-out");
    const backupOut = arg("--backup-out");
    const passphrase = process.env.HCG_LICENCE_BACKUP_PASSPHRASE;
    if (backupOut && !passphrase) throw new CeremonyError("--backup-out needs HCG_LICENCE_BACKUP_PASSPHRASE.");
    if (backupOut && passphrase!.length < 16) throw new CeremonyError("HCG_LICENCE_BACKUP_PASSPHRASE must be at least 16 characters.");
    const key = generateLicenceKey(kid, { productionAuthorised: production });
    // "wx": fail if the file exists, so a key is never silently replaced.
    writeFileSync(privateOut, key.privatePem, { mode: 0o400, flag: "wx" });
    if (backupOut) {
      const enc = createPrivateKey(key.privatePem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: passphrase! }).toString();
      writeFileSync(backupOut, enc, { mode: 0o400, flag: "wx" });
    }
    out({
      kid, status, fingerprint: key.fingerprint, production,
      verificationEntry: status === "next" ? { ...key.publicJwk, status: "next" } : null,
      publicJwk: key.publicJwk,
      wrote: { privateKey: privateOut, encryptedBackup: backupOut ?? null },
      note: "Read the fingerprint aloud and record it. The private key was written only to the file(s) above.",
    });
  } else if (cmd === "public-entry") {
    const status = arg("--status");
    if (status !== "next" && status !== "retired") throw new CeremonyError("--status is next or retired.");
    out(verificationEntry(readFileSync(need("--private"), "utf8"), need("--kid"), status, process.env.HCG_LICENCE_BACKUP_PASSPHRASE || undefined));
  } else if (cmd === "check") {
    const r = checkKeySet({ kid: need("--kid"), privatePem: readFileSync(need("--private"), "utf8"), passphrase: process.env.HCG_LICENCE_BACKUP_PASSPHRASE || undefined }, JSON.parse(readFileSync(need("--verification-keys"), "utf8")));
    out(r);
    if (!r.ok) process.exitCode = 1;
  } else {
    throw new CeremonyError("Use: generate | public-entry | check");
  }
} catch (e) {
  process.stdout.write(JSON.stringify({ error: (e as Error).message }) + "\n");
  process.exitCode = 1;
}
