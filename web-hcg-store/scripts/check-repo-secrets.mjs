#!/usr/bin/env node
/**
 * Fails (exit 1) if any file tracked by git, or staged for the next commit, holds private key material:
 * - a PEM private key block with a body (PKCS#8, encrypted PKCS#8, OpenSSH, RSA/EC);
 * - a JWK with a private part ("d"), such as an exported Ed25519 licence key;
 * - a file whose name says it holds a key or secret (*.pem, *.key, *.p8, *.p12, secret.env, …).
 *
 *   node scripts/check-repo-secrets.mjs            the whole repository (run by `npm run check`)
 *   node scripts/check-repo-secrets.mjs <file>...  only these files (for a pre-commit hook)
 *
 * The licence key ceremony (docs/LICENCE-KEY-CEREMONY.md) writes keys only to removable storage outside any checkout;
 * this check is the backstop that a key copied into a repository by mistake is never committed. It prints the file
 * name and the kind of finding, never the matching text.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const PEM_PRIVATE = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s*[A-Za-z0-9+/=\r\n:-]{40,}/;
const JWK_PRIVATE = /"d"\s*:\s*"[A-Za-z0-9_-]{40,}"/;
const SECRET_NAME = /(?:^|\/)(?:[^/]*\.(?:pem|key|p8|p12|pfx|jks|keystore)|secret\.env|secrets?\.json|[^/]*-private-key[^/]*)$/i;
/** Public material that legitimately carries these names. */
const ALLOWED_NAMES = [/(?:^|\/)[^/]*public[^/]*\.pem$/i];

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

export function scanText(text) {
  const kinds = [];
  if (PEM_PRIVATE.test(text)) kinds.push("PEM private key block");
  if (JWK_PRIVATE.test(text) && /"kty"\s*:\s*"(?:OKP|EC|RSA)"/.test(text)) kinds.push("JWK with a private part (\"d\")");
  return kinds;
}

export function scanFiles(root, files) {
  const findings = [];
  for (const f of files) {
    if (SECRET_NAME.test(f) && !ALLOWED_NAMES.some((r) => r.test(f))) findings.push({ file: f, kind: "file name of a key or secret" });
    const p = join(root, f);
    if (!existsSync(p) || !statSync(p).isFile() || statSync(p).size > 5_000_000) continue;
    const buf = readFileSync(p);
    if (buf.includes(0)) continue; // binary
    for (const kind of scanText(buf.toString("utf8"))) findings.push({ file: f, kind });
  }
  return findings;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  let root = process.cwd();
  let files = process.argv.slice(2);
  if (!files.length) {
    try {
      root = git(["rev-parse", "--show-toplevel"], process.cwd()).trim();
      files = [...new Set([...git(["ls-files", "-z"], root).split("\0"), ...git(["diff", "--cached", "--name-only", "-z"], root).split("\0")])].filter(Boolean);
    } catch {
      console.error("✖ Not a git checkout: name the files to scan.");
      process.exit(1);
    }
  }
  const findings = scanFiles(root, files);
  if (findings.length) {
    console.error(`✖ Private key material in ${findings.length} place(s) (the matching text is not printed):`);
    for (const f of findings) console.error(`  ${f.file}: ${f.kind}`);
    console.error("Remove the file from the index (git rm --cached <file>), keep keys on the ceremony's removable storage, and rotate any key that was committed or pushed.");
    process.exit(1);
  }
  console.log(`✓ No private key material in ${files.length} tracked file(s).`);
}
