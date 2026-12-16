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
| Third-party action | `superfly/flyctl-actions/setup-flyctl@master`, unpinned, runs with the token in its environment | Observed |
| GitHub-owned actions | `actions/checkout@v4`, `setup-node@v4`, `download-artifact@v4`, `upload-artifact@v4`, `upload-pages-artifact@v3`, `deploy-pages@v4`: tags, not SHAs | Observed |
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
   - It was tested here against a stand-in `git` with fake SHAs. The real SHAs must be resolved on the founder's Mac
     (H6), because this session may not read those repositories.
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

**H3. GitHub Actions settings.**
- **Do:** Settings → Actions → General:
  - **Actions permissions:** "Allow f1r3srp3nt, and select non-f1r3srp3nt, actions and reusable workflows". Allow
    actions created by GitHub, plus `superfly/flyctl-actions/*`.
  - **Workflow permissions:** "Read repository contents and packages permissions". Untick "Allow GitHub Actions to
    create and approve pull requests".
  - **Fork pull request workflows:** require approval for all outside collaborators.
- **Consequence:** any other action is refused. All workflows here already declare least-privilege permissions, so
  nothing breaks.
- **Undo:** the same page.

**H4. The `production` environment** (the most important GitHub control).
- **Do:** Settings → Environments → `production`:
  - **Deployment branches and tags:** "Selected branches and tags", rule `main`.
  - **Required reviewers:** the founder. Leave "Prevent self-review" off, so the founder can approve their own run.
  - **Environment secrets:** `FLY_API_TOKEN` is here (H9 replaces its value).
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

**H6. Pin actions to commit SHAs.**
- **Do:** on the Mac, in a checkout of this branch: `bash web-hcg-store/scripts/pin-github-actions.sh`, then
  `git diff .github/workflows`.
  - Check that each SHA is the commit of that tag on github.com (the action's Releases page).
  - Commit and push to the branch.
  - Then `bash web-hcg-store/scripts/pin-github-actions.sh --check` must say all are pinned.
- **Consequence:** an action changes only when its SHA is deliberately updated. `@master` is frozen at today's commit.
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
