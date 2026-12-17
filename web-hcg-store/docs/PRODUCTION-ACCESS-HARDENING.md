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
| Third-party action | `superfly/flyctl-actions/setup-flyctl@master` on `main`, unpinned, runs with the token in its environment. Pinned on this branch (§3, H6); not active until merged | Observed |
| GitHub-owned actions | `actions/checkout@v4`, `setup-node@v4`, `download-artifact@v4`, `upload-artifact@v4`, `upload-pages-artifact@v3`, `deploy-pages@v4` on `main`: tags, not SHAs. Pinned on this branch (H6); not active until merged | Observed |
| flyctl binary | `setup-flyctl` downloads the **latest** flyctl from `api.fly.io` at each run, without a checksum, unless a `version` is given | Observed (action source at `ed8efb3`) |
| Jobs that can read `FLY_API_TOKEN` | Only `deploy` (`deploy-fly.yml`) and `verify` (`verify-macos-signing.yml`), both `environment: production`, on `main` and on this branch. No other job references it | Observed (all six workflow files) |
| Other workflows with secrets | `release-import.yml` (push to `main` and `claude/stoic-meitner-gqcok1`) and `hcg-mail-macos-evidence.yml` (push to `claude/hcg-mail-macos`) read `HCG_IMPORT_TOKEN` outside any environment, by design | Observed |
| Workflow token permissions | Least privilege in every workflow: `contents: read`, plus `actions: read` where artifacts are read, plus `pages: write` and `id-token: write` for the Pages deploy job only | Observed |
| Fly organisation `personal` | 1 member (the founder) | Reported by LifeOS, not verified |
| Fly tokens | 5 app deploy tokens "flyctl deploy token", expiring 26 Dec 2026; organisation token "hcg-store github actions", valid until 17 Nov 2027 | Reported by LifeOS, not verified |
| Collaborators, environment rules, secret names, deploy keys, webhooks, 2FA | **Unknown**: this session's GitHub access refuses these paths | — |

## 2. Credential inventory and dependencies

| Credential | Where it is | Used by | What it can do | Owner | Plan |
| --- | --- | --- | --- | --- | --- |
| `FLY_API_TOKEN`, probably the organisation token "hcg-store github actions" | GitHub `production` environment secret and/or a repository secret (unknown) | `deploy-fly.yml` (all modes), `verify-macos-signing.yml` | Everything in the organisation, including SSH and secrets, until Nov 2027 | Founder | Replace with an app deploy token (H9), then revoke (H10) |
| 5 × "flyctl deploy token" (app `hcg-store`) | Unknown. flyctl creates tokens with this name, for example for remote builds | Unknown; probably none in use after their run | Deploy and SSH to `hcg-store` until 26 Dec 2026 | Founder | Identify (H8); revoke the ones nothing uses (H10) |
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

**H3. GitHub Actions settings,** in two steps. Step 3b needs H6 on `main` first, or every workflow on `main` stops.
- **Do now (3a):** Settings → Actions → General:
  - **Actions permissions:** "Allow f1r3srp3nt, and select non-f1r3srp3nt, actions and reusable workflows". Tick
    "Allow actions created by GitHub". In "Allow specified actions and reusable workflows", enter only
    `superfly/flyctl-actions/setup-flyctl@*` for now (the workflows on `main` still use `@master`).
  - **Workflow permissions:** "Read repository contents and packages permissions". Untick "Allow GitHub Actions to
    create and approve pull requests".
  - **Fork pull request workflows:** require approval for all outside collaborators.
- **Do after H6 is merged to `main` (3b):**
  - Replace the allowed entry with exactly
    `superfly/flyctl-actions/setup-flyctl@ed8efb33836e8b2096c7fd3ba1c8afe303ebbff1`.
  - Tick **"Require actions to be pinned to a full-length commit SHA"**. Then a reference by tag or branch is refused,
    for GitHub's own actions too.
- **Verify:** on the Mac, `gh api repos/f1r3srp3nt/store/actions/permissions` shows `"allowed_actions": "selected"`
  and, after 3b, `"sha_pinning_required": true`. Then `gh api repos/f1r3srp3nt/store/actions/permissions/selected-actions`
  shows `github_owned_allowed: true` and the one pattern above. `gh api repos/f1r3srp3nt/store/actions/permissions/workflow`
  shows `"default_workflow_permissions": "read"` and `"can_approve_pull_request_reviews": false`. After 3b, run
  `mode=status` from `main` (H4 approval): it must pass, which proves the allowlist entry matches.
- **Consequence:** any other third-party action, or any action not pinned to a full SHA, is refused.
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
    H11). A repository secret is readable by any workflow on any pushed branch, which bypasses this environment.
    Check the other environments the same way (`gh api repos/f1r3srp3nt/store/environments`: expected `production`
    and `github-pages` only); none may hold a Fly token.
  - **Workflows use the environment:** only `deploy-fly.yml` (job `deploy`) and `verify-macos-signing.yml` (job
    `verify`) reference `FLY_API_TOKEN`, and both declare `environment: production`, on `main` too. Re-check after
    any workflow change: `grep -n "FLY_API_TOKEN\|environment:" .github/workflows/*.yml`.
  - **Other deployment paths** (outside GitHub; H8 lists them): the founder's own flyctl login, and any Fly token
    nothing in GitHub uses. Every Fly token except the environment's is revoked in H10.
- **Consequence:**
  - Every production run waits for the founder's approval in the Actions page.
  - A run from any branch other than `main` is refused before it gets the secret, even if the workflow file was
    changed.
- **Undo:** the same page.

**H5. Repository-level secrets.**
- **Do:** Settings → Secrets and variables → Actions → Repository secrets. If `FLY_API_TOKEN` is listed **there**,
  note it, and delete it only after H9 succeeds.
- **Consequence:** only the `production` environment can supply the Fly token.
- **Undo:** add it again (not recommended).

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
- **Not yet pinned:** the flyctl binary itself (see §1). Optional, separate approval: add `with: version: <x.y.z>` to
  both `setup-flyctl` steps, and update it deliberately.
- **Consequence:** an action changes only when its SHA is deliberately updated. Pinning protects production only once
  it is on `main`; until then `main` runs the tags above.
- **Undo:** revert the commit.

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
  `FLY_API_TOKEN` and nothing else. Any token nothing uses is revoked in H10.
- **Consequence:** none.

**H9. Replace the GitHub token with an app-scoped one.**
- **Do:**
  1. On the Mac: `fly tokens create deploy --app hcg-store --name github-actions-production --expiry 2160h` (90
     days).
  2. Copy the printed token straight into GitHub → Environments → `production` → `FLY_API_TOKEN` → Update. Do not
     save it anywhere else; clear the clipboard.
  3. Run Actions → Deploy Store server to Fly.io → `mode=status` from `main`, and approve it (H4).
     - "Fly.io accepted the token for app hcg-store (app deploy token)" means it works.
     - The run changes nothing.
- **Consequence:**
  - The workflow can reach only `hcg-store`, not the whole organisation. Creating a new app (the first-run path) is
    no longer possible with it, and is no longer needed.
  - An app deploy token can still deploy and open SSH, so it remains key access. H4 is what limits who can use it.
  - Set a reminder to renew before 90 days.
- **Undo:** put the previous value back. Until H10 the old token still works, so keep it until the status run passes.

**H10. Revoke the old tokens,** only after H9's status run passed.
- **Do:** `fly tokens revoke <id>` for:
  - the organisation token "hcg-store github actions";
  - every "flyctl deploy token" H8 found unused.
  Then run `mode=status` again.
- **Consequence:** anything still using a revoked token fails at once. H8 identified the users.
- **Undo:** none. A revoked token cannot be restored; create a new one (H9).

**H11. Delete the repository-level `FLY_API_TOKEN`,** if H5 found one. Do it after H10, with a final `mode=status`
run.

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
| The new Fly token fails (H9) | Restore the previous secret value (still valid until H10) and re-run `mode=status`; investigate with `fly tokens list` |
| A pinned action SHA breaks a run | Revert the pin commit, or re-run the pin script for that action; production keeps running the previous deploy |
| The ruleset blocks a needed change | Make the change through a pull request; in an emergency, the founder disables the ruleset, makes the change, and re-enables it, and notes it in the record |
| Lost GitHub or Fly second factor | Use the recovery codes (H1); then rotate the Fly token (H9) and review collaborators (H2) |
| A token leaks (seen in a log, a chat or a commit) | Revoke it at once (`fly tokens revoke`), create a replacement (H9), check `fly releases --app hcg-store` and `fly logs` for unexpected deploys or SSH sessions. If a licence key exists, treat it as compromised (ceremony §4) |
| Production must be rolled back | Unchanged: `fly deploy --image <recorded image>` (PRODUCTION-RECONCILIATION U6). Hardening does not change rollback |
