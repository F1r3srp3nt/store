# Production access hardening (before any production signing key exists)

Status: **prepared 16 Dec 2026 for the founder.** Nothing here has been done to live settings. No credential was
revoked, created or read, and no GitHub or Fly setting was changed. The branch-level changes in §3 are on
`claude/store-legal-readiness` and take effect only when merged to `main`.

**Why this comes first.** The licence signing key will live in a Fly secret. Anyone who can deploy to the app, open
an SSH session on its Machine, or run a production workflow can read it
([LICENCE-KEY-CEREMONY.md §1.1](LICENCE-KEY-CEREMONY.md)). Hardening access therefore **is** hardening the key. The
key ceremony (founder checklist, stage 6) waits until H1–H13 below are done and recorded.

## 1. Current state

| Item | State | Source |
| --- | --- | --- |
| Branch protection on `main` | **None**; no rulesets | Observed (GitHub API, read-only) |
| Workflows holding `FLY_API_TOKEN` | `deploy-fly.yml` (deploy plus SSH operator modes) and `verify-macos-signing.yml`, both in the `production` environment, both started by hand | Observed (repository files) |
| Branch a production run deploys | **The branch it was started from**: the deploy job checks out the dispatched ref | Observed (`deploy-fly.yml`); fixed on the branch, §3 |
| Third-party action | `superfly/flyctl-actions/setup-flyctl@master` on `main`, unpinned, runs with the token in its environment. On this branch it is replaced by a checksum-verified installer (H6b), so no third-party action remains; not active until merged | Observed |
| GitHub-owned actions | `actions/checkout@v4`, `setup-node@v4`, `download-artifact@v4`, `upload-artifact@v4`, `upload-pages-artifact@v3`, `deploy-pages@v4` on `main`: tags, not SHAs. Pinned on this branch (H6); not active until merged | Observed |
| flyctl binary | On `main`, `setup-flyctl` downloads the **latest** flyctl from `api.fly.io` at each run, without a checksum (Fly's own `install.sh` checks none either). On this branch: flyctl 0.5.24, SHA-256 verified (H6b) | Observed (action source at `ed8efb3`, `fly.io/install.sh`) |
| Repository-level `FLY_API_TOKEN` | **Probably exists.** `PRODUCTION-DEPLOY.md` and the HCG Mail release runbook told the founder to save it as a repository secret, and the first workflows (16–26 Nov) said so. No workflow in any commit on any branch on GitHub has ever read it outside `environment: production` (checked 17 Dec 2026), so no exposure is known. It is still readable by any workflow a pushed branch adds | Repository history; secret names not readable here |
| Reusable workflows | None: no job-level `uses:` and no `workflow_call` | Observed |
| Jobs that can read `FLY_API_TOKEN` | Only `deploy` (`deploy-fly.yml`) and `verify` (`verify-macos-signing.yml`), both `environment: production`, on `main` and on this branch. No other job references it | Observed (all six workflow files) |
| Other workflows with secrets | `release-import.yml` (push to `main` and `claude/stoic-meitner-gqcok1`) and `hcg-mail-macos-evidence.yml` (push to `claude/hcg-mail-macos`) read `HCG_IMPORT_TOKEN` outside any environment, by design | Observed |
| Workflow token permissions | Least privilege in every workflow: `contents: read`, plus `actions: read` where artifacts are read, plus `pages: write` and `id-token: write` for the Pages deploy job only | Observed |
| Fly organisation `personal` | 1 member (the founder) | Reported by LifeOS, not verified |
| Fly tokens | 5 app deploy tokens "flyctl deploy token", expiring 26 Dec 2026; organisation token "hcg-store github actions", valid until 17 Nov 2027 | Reported by LifeOS, not verified |
| Collaborators, environment rules, secret names, deploy keys, webhooks, 2FA | **Unknown**: this session's GitHub access refuses these paths | — |

## 2. Credential inventory and dependencies

| Credential | Where it is | Used by | What it can do | Owner | Plan |
| --- | --- | --- | --- | --- | --- |
| `FLY_API_TOKEN`, probably the organisation token "hcg-store github actions" | GitHub `production` environment secret and probably also a repository secret (H5) | `deploy-fly.yml` (all modes), `verify-macos-signing.yml` | Everything in the organisation, including SSH and secrets, until Nov 2027 | Founder | Replace with an app deploy token (H9), remove the repository copy (H10), then revoke (H11) |
| 5 × "flyctl deploy token" (app `hcg-store`) | Unknown. flyctl creates tokens with this name, for example for remote builds | Unknown; probably none in use after their run | Deploy and SSH to `hcg-store` until 26 Dec 2026 | Founder | Identify (H8); revoke the ones nothing uses (H11) |
| Founder's own flyctl login | `~/.fly/config.yml` on the Mac | The founder's `fly` commands, the key ceremony | Everything the founder can do | Founder | Keep; protect the Mac; 2FA on the Fly account (H1) |
| `HCG_IMPORT_TOKEN` (optional) | GitHub secret | `release-import.yml` and `deploy-fly.yml` `import-release`: read Actions artifacts of other HCG repositories | Whatever its scopes allow | Founder | Check it is fine-grained, read-only (Actions: read) on only the needed repositories, with an expiry (H12) |
| `GITHUB_TOKEN` | Issued per run by GitHub | All workflows | Only the `permissions` each workflow declares | GitHub | No change |
| Claude GitHub App | Installed on this repository | Claude sessions push `claude/*` branches | Push branches | Founder | Keep. After H4 and H7 a pushed branch can no longer deploy or reach `FLY_API_TOKEN` |
| Fly app secrets (`HCG_STORE_SECRET_KEY` and others) | Fly vault, injected into the Machine | The server | Session keys and configuration | Founder | List names only (`fly secrets list --app hcg-store`); no change |

## 3. Branch-level changes prepared (take effect only after merge)

1. **Production workflows run only from `main`.**
   - `deploy-fly.yml` and `verify-macos-signing.yml` start their production job only when the run was started from
     `main`.
   - From any other branch, a `refuse-non-main` job fails with an explanation. The production job never enters the
     `production` environment, so it never receives `FLY_API_TOKEN`.
   - This is defence in depth next to H4, which GitHub enforces even for a changed workflow file.
2. **Action pinning tool:** `web-hcg-store/scripts/pin-github-actions.sh`.
   - `--check` lists every reference not pinned to a commit SHA.
   - Without arguments it resolves each tag with `git ls-remote` (public, no token) and rewrites the workflows as
     `owner/action@<sha> # <tag>`.
   - The reviewed SHAs are listed in H6 (resolved 17 Dec 2026 with `git ls-remote` against the public action
     repositories; each is the commit of an exact release tag).
3. **Key-file guards:** `npm run check:repo-secrets` (part of `npm run check`) and `.gitignore` rules for key files,
   from D1.

## 4. Founder actions, in order

Each action lists what to do, what it changes, and how to undo it. Do them in this order: replacing credentials
(H9–H11) only after the GitHub controls (H1–H7) are in place.

**H1. Two-factor authentication.** No production change.
- **Do:**
  - GitHub → Settings → Password and authentication: two-factor on, preferably with a security key or passkey.
  - Store the recovery codes offline, apart from the ceremony media.
  - Fly.io → Account → Settings → Two-factor authentication: on, recovery codes stored the same way.
  - Apple Account: two-factor is required for Developer ID; confirm the trusted devices.
- **Consequence:** sign-in needs the second factor.
- **Undo:** not recommended. Losing the factor means using the recovery codes.

**H2. Repository collaborators.**
- **Do:** GitHub → `f1r3srp3nt/store` → Settings → Collaborators. Remove anyone without a current need. Note each
  remaining person and their role.
- **Consequence:** removed people lose access at once.
- **Undo:** invite again.

**H3. GitHub Actions settings,** in two steps. Step 3b needs H6 and H6b on `main` first, or workflows on `main` stop.
- **Do now (3a):** Settings → Actions → General:
  - **Actions permissions:** "Allow f1r3srp3nt, and select non-f1r3srp3nt, actions and reusable workflows". Tick
    "Allow actions created by GitHub". In "Allow specified actions and reusable workflows", enter only
    `superfly/flyctl-actions/setup-flyctl@*` for now (the workflows on `main` still use `@master`).
  - **Workflow permissions:** "Read repository contents and packages permissions". Untick "Allow GitHub Actions to
    create and approve pull requests".
  - **Fork pull request workflows:** require approval for all outside collaborators.
  - Do **not** tick "Require actions to be pinned to a full-length commit SHA" yet.
- **Do after H6 and H6b are merged to `main` (3b):**
  1. On the Mac, in a checkout of `main`: `bash web-hcg-store/scripts/pin-github-actions.sh --check` says all are
     pinned, and `grep -rn "superfly" .github/workflows` finds nothing. There are no reusable workflows to check (§1);
     check again if one is ever added.
  2. Empty the "Allow specified actions" box: no third-party action is needed any more. (If only H6 was merged, use
     exactly `superfly/flyctl-actions/setup-flyctl@ed8efb33836e8b2096c7fd3ba1c8afe303ebbff1` instead.)
  3. Tick **"Require actions to be pinned to a full-length commit SHA"**. Then a reference by tag or branch is
     refused, for GitHub's own actions too.
- **Verify:** on the Mac, `gh api repos/f1r3srp3nt/store/actions/permissions` shows `"allowed_actions": "selected"`
  and, after 3b, `"sha_pinning_required": true`. `gh api repos/f1r3srp3nt/store/actions/permissions/selected-actions`
  shows `github_owned_allowed: true` and, after 3b, no patterns. `gh api repos/f1r3srp3nt/store/actions/permissions/workflow`
  shows `"default_workflow_permissions": "read"` and `"can_approve_pull_request_reviews": false`. After 3b, run
  `mode=status` from `main` (H4 approval): it must pass.
- **Consequence:** any third-party action, or any action not pinned to a full SHA, is refused.
- **Undo:** the same page.

**H4. The `production` environment** (the most important GitHub control).
- **Do:** Settings → Environments → `production`:
  - **Deployment branches and tags:** "Selected branches and tags", rule `main`.
  - **Required reviewers:** the founder. Leave "Prevent self-review" off, so the founder can approve their own run.
  - **Environment secrets:** `FLY_API_TOKEN` is here (H9 replaces its value).
- **Verify (all on the Mac):**
  - `gh api repos/f1r3srp3nt/store/environments/production` shows a `required_reviewers` rule naming the founder,
    and `deployment_branch_policy.custom_branch_policies: true`.
  - `gh api repos/f1r3srp3nt/store/environments/production/deployment-branch-policies` lists only `main`.
  - `gh api repos/f1r3srp3nt/store/environments/production/secrets` lists `FLY_API_TOKEN`.
  - **No broader copy:** `gh api repos/f1r3srp3nt/store/actions/secrets` must **not** list `FLY_API_TOKEN` (H5,
    H10). A repository secret is readable by any workflow on any pushed branch, which bypasses this environment.
    Check the other environments the same way (`gh api repos/f1r3srp3nt/store/environments`: expected `production`
    and `github-pages` only); none may hold a Fly token. H5 gives the exact commands.
  - **Workflows use the environment:** only `deploy-fly.yml` (job `deploy`) and `verify-macos-signing.yml` (job
    `verify`) reference `FLY_API_TOKEN`, and both declare `environment: production`, on `main` too. Re-check after
    any workflow change: `grep -n "FLY_API_TOKEN\|environment:" .github/workflows/*.yml`.
  - **Other deployment paths** (outside GitHub; H8 lists them): the founder's own flyctl login, and any Fly token
    nothing in GitHub uses. Every Fly token except the environment's is revoked in H11.
- **Consequence:**
  - Every production run waits for the founder's approval in the Actions page.
  - A run from any branch other than `main` is refused before it gets the secret, even if the workflow file was
    changed.
- **Undo:** the same page.

**H5. Find every copy of the Fly token (names only).** Read-only. On the Mac, signed in with `gh auth login`:
- **Do:**
  - `gh secret list --repo f1r3srp3nt/store` (repository secrets);
  - `gh secret list --repo f1r3srp3nt/store --env production` (the environment's secrets);
  - `gh api repos/f1r3srp3nt/store/environments --jq '.environments[].name'`, then
    `gh secret list --repo f1r3srp3nt/store --env <name>` for each other environment;
  - `gh secret list --repo f1r3srp3nt/store --app dependabot` and `--app codespaces` (other secret stores).
  - GitHub never shows a secret's value, and these commands print names and dates only. Never print or paste a
    value.
- **Expected:** `FLY_API_TOKEN` in `production`. Anywhere else, note where and its "Updated" date (H10 removes it).
- **If a copy may be compromised** (it was ever pasted into chat, a log, a file or a commit, or a run you did not
  start used it): go to H11 at once and revoke the token at Fly first. Deploys stop until H9 is done; none is
  authorised now, so nothing is lost.

**H6. Pin actions to commit SHAs.** Prepared on the branch; takes effect only once merged to `main`.
- **Reviewed pins** (17 Dec 2026). Each SHA is the commit of an exact release tag, and the same commit that the
  major tag in use pointed to that day, so behaviour does not change:

  | Reference on `main` | Pinned to | Release |
  | --- | --- | --- |
  | `actions/checkout@v4` | `11d5960a326750d5838078e36cf38b85af677262` | v4.4.0 |
  | `actions/setup-node@v4` | `49933ea5288caeca8642d1e84afbd3f7d6820020` | v4.4.0 |
  | `actions/upload-artifact@v4` | `ea165f8d65b6e75b540449e92b4886f43607fa02` | v4.6.2 |
  | `actions/download-artifact@v4` | `d3f86a106a0bac45b974a628896c90dbdf5c8093` | v4.3.0 |
  | `actions/upload-pages-artifact@v3` | `56afc609e74202658d3ffba0e8f6dda462b719fa` | v3.0.1 |
  | `actions/deploy-pages@v4` | `d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e` | v4.0.5 |
  | `superfly/flyctl-actions/setup-flyctl@master` | `ed8efb33836e8b2096c7fd3ba1c8afe303ebbff1` | 1.6 (also `v1`). `master` (`bbcd1a5`) differs from it only in `.github/` files, so the action code is the same |

- **Check (founder):** for each row, the action's Releases page on github.com shows that release at that commit. Or
  run `git ls-remote https://github.com/<owner>/<repo> refs/tags/<release>`: the SHA printed must match (all
  seven are lightweight tags, so the tag points straight at the commit). Then
  `bash web-hcg-store/scripts/pin-github-actions.sh --check` must say all are pinned.
- **Consequence:** an action changes only when its SHA is deliberately updated. Pinning protects production only once
  it is on `main`; until then `main` runs the tags above. Pinning an action does not pin what the action downloads:
  that is H6b.

**H6b. Pin and verify the flyctl binary.** Prepared on the branch; takes effect only once merged to `main`.
- **What changed:** both production jobs install flyctl with `web-hcg-store/scripts/install-flyctl.sh` instead of
  `setup-flyctl`:
  - one release, **0.5.24** (2 Dec 2026; tag `v0.5.24` = commit `f096696bfa04616588b37c7d96be62da52c3b8a9`), chosen
    as the newest release at least two weeks old;
  - downloaded from the official GitHub release over HTTPS;
  - refused unless its SHA-256 matches the hash reviewed into the script (Linux x86-64 and both macOS
    architectures, copied from the release's `flyctl_0.5.24_checksums.txt` and checked against the downloads);
  - the step runs with `FLY_API_TOKEN` emptied.
  The release publishes no signature under the usual names, so the reviewed hash is the integrity check: a later
  change to the file at the same address is refused. A wrong hash was tested and refused, with nothing installed.
- **Check (founder):** `bash web-hcg-store/scripts/install-flyctl.sh --verify` on the Mac prints "SHA-256 verified".
  Optionally compare the hashes in the script with `flyctl_0.5.24_checksums.txt` on the v0.5.24 release page, and
  run `gh attestation verify flyctl_0.5.24_macOS_arm64.tar.gz --repo superfly/flyctl` (if Fly publishes
  attestations, this checks the build provenance; if it reports none, the hash check stands alone).
- **Update deliberately:** change `FLYCTL_VERSION` and all three hashes in one reviewed commit, following §6.
- **Security review of 0.5.24** and the procedure for later versions: §6.
- **Undo:** revert the commit (back to `setup-flyctl`, pinned by H6).

**H7. Branch protection for `main`,** after the branch is merged, so the merge itself is not blocked.
- **Do:** Settings → Rules → Rulesets → New branch ruleset, target the default branch:
  - require a pull request before merging, with 0 required approvals (GitHub does not let an author approve their
    own pull request);
  - block force pushes;
  - restrict deletions;
  - optionally require the `build` check from `deploy-pages.yml`.
  - Bypass list: none, or only the founder.
- **Consequence:** nobody, including Claude sessions and the founder's own scripts, can push to `main` directly or
  rewrite it. Every change arrives through a reviewed pull request.
- **Undo:** disable the ruleset.

**H8. Inventory the Fly tokens.** Read-only. On the Mac:
- `fly orgs show personal`: members and roles. Expected: only the founder, as admin.
- `fly tokens list --org personal`: organisation tokens.
- `fly tokens list --app hcg-store`: app tokens. Check the flags with `fly tokens list --help`; flyctl's options
  change between versions.
- For each token, write down its id, name, scope, expiry, and **what uses it**. Usage known here: the GitHub
  `FLY_API_TOKEN` and nothing else. Any token nothing uses is revoked in H11.
- **Consequence:** none.

**H9. Replace the GitHub token with an app-scoped one.** After H4 (the environment must be protected first).
- **Do,** on the Mac:
  1. Create a token for the one app, with an expiry (the default is 20 years), and pipe it straight into the
     `production` environment. It is never shown, copied or saved anywhere else:

     ```bash
     ( set -euo pipefail; t="$(fly tokens create deploy --app hcg-store --name github-actions-production --expiry 2160h)"; case "$t" in FlyV1\ *) printf '%s' "$t" | gh secret set FLY_API_TOKEN --repo f1r3srp3nt/store --env production ;; *) echo 'No token created; secret unchanged' >&2; exit 1 ;; esac )
     ```

     (`2160h` is 90 days. The token stays in a variable of a subshell that ends with the command; it is never printed.
     The whole string, including its "FlyV1 " prefix, is the token. If creation fails, nothing is sent and the current
     secret stays as it is.)
  2. `fly tokens list --app hcg-store`: `github-actions-production` is listed with its expiry.
  3. Run Actions → Deploy Store server to Fly.io → `mode=status` from `main`, and approve it (H4).
     - "Fly.io accepted the token for app hcg-store (app deploy token)" means it works.
     - The run changes nothing.
- **Consequence:**
  - The workflow can reach only `hcg-store`, not the whole organisation. Creating a new app (the first-run path) is
    no longer possible with it, and is no longer needed.
  - An app deploy token can still deploy and open SSH, so it remains key access. H4 is what limits who can use it.
  - Set a reminder to renew before 90 days.
- **Undo:** run step 1 again. The old token still works until H11.

**H10. Remove the repository-level fallback,** only after H9's status run passed.
- **Do:** `gh secret delete FLY_API_TOKEN --repo f1r3srp3nt/store` (no `--env`: this deletes only the repository
  copy). Remove any copy H5 found in another store the same way (`--app dependabot`, `--app codespaces`, or
  `--env <name>` for an environment other than `production`).
- **Verify:** `gh secret list --repo f1r3srp3nt/store` no longer lists `FLY_API_TOKEN`; `gh secret list --repo
  f1r3srp3nt/store --env production` still does. Run `mode=status` from `main` again: it must pass, which proves
  the environment's token is the one in use.
- **Consequence:** only the protected `production` environment can supply a Fly token. A workflow on any other branch
  gets an empty value.
- **Undo:** not recommended.

**H11. Revoke the superseded tokens,** after H10's status run passed (or at once, if H5 found a compromise).
- **Do:**
  1. `fly tokens list --org personal` and `fly tokens list --app hcg-store`: find the organisation token "hcg-store
     github actions" and every "flyctl deploy token" that H8 found unused. Note their ids.
  2. `fly tokens revoke <id> <id> …`
  3. Run `mode=status` from `main` again: it must pass.
- **Verify:** the lists show only `github-actions-production` and the tokens H8 recorded as in use.
- **Consequence:** anything still using a revoked token fails at once. H8 identified the users.
- **Undo:** none. A revoked token cannot be restored; create a new one (H9).

**H12. Review `HCG_IMPORT_TOKEN`.**
- **Do:** in GitHub → Settings → Developer settings → Fine-grained tokens, find the token behind this secret. It
  should be:
  - fine-grained, read-only "Actions";
  - limited to the HCG repositories whose release artifacts are imported;
  - set to expire.
  Replace it if it is a classic token.
- **Consequence:** release imports keep working with less power.
- **Undo:** update the secret.

**H13. Record.** In the paper ceremony record, write:
- the date;
- each step done, and by whom;
- the token ids that remain and their expiry;
- the collaborator list.
This record is the gate for the key ceremony.

## 5. Recovery and rollback

| Situation | Action |
| --- | --- |
| A production run waits forever | The founder approves it under Actions → the run → Review deployments; or cancel it. Nothing has run against production before approval |
| The new Fly token fails (H9) | Run H9 step 1 again (the old tokens stay valid until H11) and re-run `mode=status`; investigate with `fly tokens list` |
| A pinned action SHA breaks a run | Revert the pin commit, or re-run the pin script for that action; production keeps running the previous deploy |
| The ruleset blocks a needed change | Make the change through a pull request; in an emergency, the founder disables the ruleset, makes the change, and re-enables it, and notes it in the record |
| Lost GitHub or Fly second factor | Use the recovery codes (H1); then rotate the Fly token (H9) and review collaborators (H2) |
| A token leaks (seen in a log, a chat or a commit) | Revoke it at once (`fly tokens revoke`), create a replacement (H9), check `fly releases --app hcg-store` and `fly logs` for unexpected deploys or SSH sessions. If a licence key exists, treat it as compromised (ceremony §4) |
| Production must be rolled back | Unchanged: `fly deploy --image <recorded image>` (PRODUCTION-RECONCILIATION U6). Hardening does not change rollback |

## 6. flyctl security review and version updates

Age is not evidence of security. A release at least two weeks old has had time for a bad build to be noticed and
withdrawn, but it can still carry known vulnerabilities. Each version is therefore checked for known issues as well
as age and compatibility.

### 6.1 Review of 0.5.24 (17 Dec 2026)

| Check | Result |
| --- | --- |
| Integrity | SHA-256 of all three platform archives matches `flyctl_0.5.24_checksums.txt`; the binary reports v0.5.24 at commit `f096696bfa04616588b37c7d96be62da52c3b8a9` |
| Build | Go `go1.27.3`, 274 modules (`go version -m flyctl`) |
| Known vulnerabilities, symbol level | `govulncheck v1.1.4 -mode binary` against the Go vulnerability database (OSV `Go/all.zip` mirror, modified 16 Dec 2026 22:30 UTC; `vuln.go.dev` itself is not reachable from the session that ran it). **10 reachable:** 7 in the standard library (fixed in Go 1.27.4/1.27.5), `golang.org/x/net` (2, fixed in 0.64.0), `mark3labs/mcp-go` (GO-2026-6911), `andybalholm/brotli` (GO-2026-6888), `chrismellard/docker-credential-acr-env` (GO-2026-6225, no fix). 8 more are in modules flyctl includes but does not call |
| GitHub security advisories for `superfly/flyctl` | None found (web search, 17 Dec 2026). The repository's Security tab should be checked by the founder (§6.2 step 1) |
| Newer releases | 0.5.25, 0.5.30, 0.5.33 and 0.5.36 (16 Dec) are all built with Go 1.27.3. 0.5.36 removes the mcp-go and brotli findings; the other **8 reachable findings are in every release so far**. No release yet fixes them |
| Compatibility | All 20 flyctl subcommands the workflows call exist in 0.5.24 (`--help`) |

**Relevance to how the workflows use flyctl** (deploy, status, secrets, SSH to `hcg-store`, on a GitHub-hosted
runner, talking over TLS to Fly's API):

- The standard-library and `x/net` findings are CPU or memory exhaustion from crafted HTTP input, an HTTP server
  crash (flyctl runs no server in these jobs), and GO-2026-7049, HTTP/2 connections pooled under the wrong authority
  **only when an HTTPS proxy is configured** (GitHub-hosted runners set none). Exploiting the exhaustion findings
  needs a malicious server on the other end of flyctl's TLS connections. Worst case: a job hangs or fails.
- mcp-go is used only by `fly mcp`, which no workflow calls.
- docker-credential-acr-env is used only for Azure Container Registry credentials, which no workflow uses.

**Decision proposed: keep 0.5.24.** No newer release fixes the findings that could apply; 0.5.36 removes two that do
not apply, and is one day old. **Upgrade trigger:** the first flyctl release built with Go ≥ 1.27.5 and
`golang.org/x/net` ≥ 0.64.0, under the security-fix rule in §6.2.

### 6.2 Procedure for every flyctl review

**When:**
- monthly, in the first week;
- at once on a GitHub security advisory for `superfly/flyctl`, a Go security release that govulncheck reports as
  reachable, or a Fly notice that requires a newer flyctl;
- when a workflow starts failing because Fly's API rejects the pinned version.

**Steps** (on the Mac; each needs only public data):

1. **Advisories:** github.com/superfly/flyctl → Security → Advisories. Note any that affect the pinned version.
2. **Candidates:** the Releases page. Prefer the newest release **at least 14 days old** that is not marked
   pre-release and has not been withdrawn or followed by a fix-up release for the same problem. **Exception:** a release
   that fixes a vulnerability affecting how the workflows use flyctl may be adopted sooner, after steps 3–6.
3. **Integrity:** download `flyctl_<v>_checksums.txt` and the Linux_x86_64, macOS_arm64 and macOS_x86_64 archives
   from the release; `shasum -a 256` each and compare. Then `tar -xzf` the archive and `./flyctl version` must report
   `v<v>` at the tag's commit (`git ls-remote https://github.com/superfly/flyctl refs/tags/v<v>`).
4. **Known vulnerabilities:** `go version -m ./flyctl` (Go toolchain and modules), then
   `go run golang.org/x/vuln/cmd/govulncheck@v1.1.4 -mode binary ./flyctl`. Compare with the pinned version: the
   candidate must not add a reachable finding that applies to the workflows' use (§6.1).
5. **Release notes:** read every release between the pinned version and the candidate for changes to `deploy`,
   `ssh`, `secrets`, `tokens`, `certs`, `machines`, `volumes`, authentication or the API endpoint.
6. **Compatibility:** for each subcommand in `grep -ho "flyctl [a-z]\+\( [a-z]\+\)\?" .github/workflows/*.yml | sort -u`
   (20 today),
   `./flyctl <subcommand> --help` must succeed, and the flags the workflow passes must be listed.
7. **Change:** one commit that updates `FLYCTL_VERSION` and all three hashes in `scripts/install-flyctl.sh` and records
   the review (date, version, govulncheck summary) in §6.1. Run `bash web-hcg-store/scripts/install-flyctl.sh --verify`
   on the Mac.
8. **Activate:** merge through a pull request (H7), then run `mode=status` from `main` (approved under H4). A failure
   is rolled back by reverting the commit; nothing deployed changes.

The two-week rule applies to GitHub Actions pins as well (H6). Their review is the same, without steps 4 and 6.

## 7. Consolidated founder checklist: H1, H3, H4, H5, H8–H11

Order: **H1 → H5 → H4 → H3a → H8 → H9 → H10 → H11**, then **H3b** once H6 and H6b are on `main`. If H5 or H8 shows
that a token may be compromised, do **H11 first** for that token. All commands run on the founder's Mac with
`gh auth login` and `fly auth login` done. **Every command prints names, ids, dates or settings, never a credential
value**, except H9 step 1, which pipes the new token straight into GitHub without displaying it. Never paste a token
into a chat, a file, a ticket or a commit.

| Step | Do | Expected result | Verify |
| --- | --- | --- | --- |
| **H1** two-factor | GitHub → Settings → Password and authentication; Fly.io → Account → Settings; Apple Account. Turn on two-factor (security key or passkey preferred); store recovery codes offline | Each account asks for the second factor at sign-in | `gh api user --jq .two_factor_authentication` → `true`. Sign out and in at fly.io: it asks for the code |
| **H5** find copies (read-only) | `gh secret list --repo f1r3srp3nt/store`<br>`gh secret list --repo f1r3srp3nt/store --env production`<br>`gh api repos/f1r3srp3nt/store/environments --jq '.environments[].name'` then `gh secret list --repo f1r3srp3nt/store --env <name>` for each<br>`gh secret list --repo f1r3srp3nt/store --app dependabot`<br>`gh secret list --repo f1r3srp3nt/store --app codespaces` | `FLY_API_TOKEN` in `production`. A copy at repository level is likely (old instructions); note its "Updated" date. Environments: `production`, `github-pages` | Write down every place `FLY_API_TOKEN` appears. Anything besides `production` is removed in H10 |
| **H4** protect `production` | Settings → Environments → `production`: deployment branches "Selected branches and tags", rule `main`; required reviewer: the founder; "Prevent self-review" off | Only `main` can use the environment, and every run waits for approval | `gh api repos/f1r3srp3nt/store/environments/production --jq '.protection_rules, .deployment_branch_policy'` shows `required_reviewers` with the founder and `custom_branch_policies: true`<br>`gh api repos/f1r3srp3nt/store/environments/production/deployment-branch-policies --jq '.branch_policies[].name'` → `main` only<br>`grep -n "FLY_API_TOKEN\|environment:" .github/workflows/*.yml` on `main`: only the `deploy` and `verify` jobs, both `environment: production` |
| **H3a** Actions settings now | Settings → Actions → General: "Allow f1r3srp3nt, and select non-f1r3srp3nt…"; tick "Allow actions created by GitHub"; allowed list `superfly/flyctl-actions/setup-flyctl@*` only; workflow permissions "Read repository contents…"; untick "Allow GitHub Actions to create and approve pull requests"; fork PRs: require approval for all outside collaborators. **Do not** tick SHA pinning yet | Workflows on `main` keep working; no other third-party action can run | `gh api repos/f1r3srp3nt/store/actions/permissions` → `"allowed_actions": "selected"`<br>`gh api repos/f1r3srp3nt/store/actions/permissions/selected-actions` → `github_owned_allowed: true`, `patterns_allowed: ["superfly/flyctl-actions/setup-flyctl@*"]`<br>`gh api repos/f1r3srp3nt/store/actions/permissions/workflow` → `"default_workflow_permissions": "read"`, `"can_approve_pull_request_reviews": false` |
| **H8** inventory Fly tokens (read-only) | `fly orgs show personal`<br>`fly tokens list --org personal`<br>`fly tokens list --app hcg-store` | One member (the founder, admin). Reported, not verified: organisation token "hcg-store github actions" (to 17 Nov 2027) and 5 app tokens "flyctl deploy token" (to 26 Dec 2026) | For each token: id, name, scope, expiry, what uses it. Known user: the GitHub `FLY_API_TOKEN` only |
| **H9** app-scoped replacement (after H4) | the guarded command in H9 step 1 (§4): it creates a 90-day app deploy token and sends it straight to the `production` environment, or changes nothing if creation fails | `gh` confirms that the secret `FLY_API_TOKEN` was set; the token itself is never displayed. | `fly tokens list --app hcg-store` lists `github-actions-production`, 90-day expiry<br>`gh secret list --repo f1r3srp3nt/store --env production` shows `FLY_API_TOKEN` updated today<br>Actions → "Deploy Store server to Fly.io" → Run workflow on `main`, `mode=status` → approve → log says "Fly.io accepted the token for app hcg-store (app deploy token)" |
| **H10** remove repository fallback (after H9 passes) | `gh secret delete FLY_API_TOKEN --repo f1r3srp3nt/store`, and the same for any other copy H5 found (`--app dependabot`, `--app codespaces`, `--env <other>`) | Only `production` holds the token | `gh secret list --repo f1r3srp3nt/store` has no `FLY_API_TOKEN`; `--env production` still has it. `mode=status` from `main` passes again |
| **H11** revoke superseded tokens (after H10 passes) | `fly tokens list --org personal` and `fly tokens list --app hcg-store`; note the ids of "hcg-store github actions" and each unused "flyctl deploy token"; `fly tokens revoke <id> <id> …` | Old tokens stop working at once | Both lists show only `github-actions-production` and tokens H8 recorded as in use. `mode=status` from `main` passes. `fly releases --app hcg-store` shows no deploy you did not make |
| **H3b** final allowlist (after H6 and H6b are on `main`) | In a `main` checkout: `bash web-hcg-store/scripts/pin-github-actions.sh --check` (all pinned) and `grep -rn "superfly" .github/workflows` (nothing). Then empty "Allow specified actions" and tick "Require actions to be pinned to a full-length commit SHA" | Only GitHub-owned actions pinned to a full SHA can run; no third-party action is allowed | `gh api repos/f1r3srp3nt/store/actions/permissions` → `"sha_pinning_required": true`<br>`gh api repos/f1r3srp3nt/store/actions/permissions/selected-actions` → `github_owned_allowed: true`, `patterns_allowed: []`<br>`mode=status` from `main` passes |

**Final allowlist requirements** (after H3b): GitHub-owned actions only, each pinned to a reviewed full commit SHA;
no third-party action and no reusable workflow; `sha_pinning_required: true`; default workflow token read-only;
Actions cannot approve pull requests. On this branch the workflows use 33 references to six GitHub-owned actions,
all pinned (`setup-flyctl` was replaced by the H6b installer).

**Record** each step's date, result and remaining token ids in the paper ceremony record (H13).
