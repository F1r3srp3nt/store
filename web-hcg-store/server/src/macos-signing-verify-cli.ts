/**
 * Runs on a GitHub-hosted macOS runner in HCG Store's verify-macos-signing workflow, on the bytes the workflow fetched
 * from HCG Store's server: Apple's own tools decide the signature and notarization, and the result is written as an
 * hcg.store.signing-verification/1 record for signing-verification-cli.ts to record on the server.
 *
 *   node macos-signing-verify.mjs --describe describe.json --file <fetched file> > result.json
 *
 * Nothing is inferred from the file name or the presence of a signature: a tool that cannot answer gives "undetermined".
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyMacosChecks, SigningVerification, type ToolRun } from "./signing-verification";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const run = (cmd: string, args: string[]): ToolRun => {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 5 * 60_000 });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(0, 4000);
  return { command: [cmd, ...args.map((a) => (a.includes(" ") ? `"${a}"` : a))].join(" ").slice(0, 400), exitCode: r.status ?? -1, output };
};

const d = JSON.parse(readFileSync(arg("--describe") ?? "", "utf8")) as { artifactId: string; fileName: string; sizeBytes: number; sha256: string; format: string };
const file = arg("--file") ?? "";
const fetchedSha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
if (statSync(file).size !== d.sizeBytes || fetchedSha256 !== d.sha256) {
  process.stderr.write(`The fetched bytes are not the stored file (size ${statSync(file).size}, SHA-256 ${fetchedSha256}).\n`);
  process.exit(2);
}

let target = file;
let work: string | null = null;
const runs: { verify: ToolRun; display: ToolRun | null; assess: ToolRun; staple: ToolRun | null } & { extra: ToolRun[] } = { verify: { command: "", exitCode: -1, output: "" }, display: null, assess: { command: "", exitCode: -1, output: "" }, staple: null, extra: [] };
try {
  if (d.format === "zip") {
    work = mkdtempSync(join(tmpdir(), "hcg-verify-"));
    const unzip = run("/usr/bin/ditto", ["-x", "-k", file, work]);
    runs.extra.push(unzip);
    const app = readdirSync(work).find((n) => n.endsWith(".app"));
    if (unzip.exitCode !== 0 || !app) {
      process.stderr.write("The ZIP does not contain a .app at its top level.\n");
      process.exit(3);
    }
    target = join(work, app);
  }
  if (d.format === "pkg") {
    runs.verify = run("/usr/sbin/pkgutil", ["--check-signature", target]);
    runs.assess = run("/usr/sbin/spctl", ["--assess", "--type", "install", "--verbose=4", target]);
  } else {
    runs.verify = run("/usr/bin/codesign", ["--verify", "--deep", "--strict", "--verbose=2", target]);
    runs.display = run("/usr/bin/codesign", ["-d", "--verbose=4", target]);
    runs.assess = d.format === "dmg"
      ? run("/usr/sbin/spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "--verbose=4", target])
      : run("/usr/sbin/spctl", ["--assess", "--type", "execute", "--verbose=4", target]);
  }
  runs.staple = run("/usr/bin/xcrun", ["stapler", "validate", target]);
  const c = classifyMacosChecks(runs);
  const env = process.env;
  const os = run("/usr/bin/sw_vers", ["-productVersion"]).output;
  const record = SigningVerification.parse({
    format: "hcg.store.signing-verification", formatVersion: 1,
    artifact: { id: d.artifactId, fileName: d.fileName, sizeBytes: d.sizeBytes, sha256: d.sha256 },
    verifier: {
      kind: "hcg-store-ci-macos", repository: env.GITHUB_REPOSITORY ?? "", workflow: env.GITHUB_WORKFLOW ?? "", runId: env.GITHUB_RUN_ID ?? "",
      runAttempt: env.GITHUB_RUN_ATTEMPT ?? "1", runUrl: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`, os: `macOS ${os}`,
    },
    checkedAt: new Date().toISOString(),
    fetchedSha256,
    signature: c.signature,
    notarization: c.notarization,
    checks: [
      { name: d.format === "pkg" ? "pkgutil --check-signature" : "codesign --verify --deep --strict", ...runs.verify },
      ...(runs.display ? [{ name: "codesign --display", ...runs.display }] : []),
      { name: "spctl --assess (Gatekeeper)", ...runs.assess },
      ...(runs.staple ? [{ name: "stapler validate", ...runs.staple }] : []),
    ],
  });
  process.stdout.write(JSON.stringify(record) + "\n");
} finally {
  if (work) rmSync(work, { recursive: true, force: true });
}
