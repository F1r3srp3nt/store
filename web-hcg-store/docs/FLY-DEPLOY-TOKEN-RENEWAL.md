# Fly.io deploy-token renewal (before 26 Dec 2026)

Founder-run, on the founder's Mac. Claude sessions never see, create or revoke a token. Nothing here deploys, and no
step changes the running app. Background: `docs/PRODUCTION-ACCESS-HARDENING.md` H8 to H11.

## What is known

- **The deploy workflow uses an organisation or user token, not one of the expiring ones.** The last production run
  of "Deploy Store server to Fly.io" (17 Dec 2026, from `main`) logged "Fly.io accepted the token (organisation or
  user token)". An app deploy token would have logged "(app deploy token)". Its value is never logged.
- **Expiring on 26 Dec 2026:** five app tokens named "flyctl deploy token". This was reported by LifeOS and is not
  verified. That name is flyctl's default for `fly tokens create deploy`. Nothing known uses them.
- **The organisation token** "hcg-store github actions" is reported valid until 17 Nov 2027. It is probably the GitHub
  `FLY_API_TOKEN`.

So, on what is known, **nothing breaks on 26 Dec**. Step 1 confirms that. Steps 2 to 4 are the recommended renewal, which
also narrows the GitHub token to the one app (H9).

## Step 1: inventory (read-only, about 5 minutes)

```bash
fly tokens list --app hcg-store
```

```bash
fly tokens list --scope org --org personal
```

For each token, note its id, name, expiry and what uses it. Expected use: the GitHub `FLY_API_TOKEN`, nothing else. If a
script or another machine uses one of the tokens expiring on 26 Dec, renew that use in step 2 before then.

## Step 2: create the replacement (before 26 Dec)

```bash
fly tokens create deploy --app hcg-store --name github-actions-production --expiry 2160h
```

- 2160h is 90 days. Set a reminder about two weeks before it ends.
- The token is printed once. Paste it straight into GitHub → Settings → Environments → `production` → secret
  `FLY_API_TOKEN` → Update. Do not save it anywhere else, and clear the clipboard.
- If a repository-level `FLY_API_TOKEN` also exists (Settings → Secrets and variables → Actions → Repository secrets),
  leave it for now. The environment secret takes precedence. Delete the repository one in step 4.

## Step 3: prove it works (changes nothing)

Run Actions → "Deploy Store server to Fly.io" → Run workflow from `main`, with `mode=status`, and approve the
`production` environment.

- **Pass:** the "Fly access" step says "Fly.io accepted the token for app hcg-store (app deploy token)".
- **Fail:** put the previous value back into the secret. The old token is still valid until step 4, so nothing is lost.

## Step 4: revoke what is no longer used (only after step 3 passed)

```bash
fly tokens revoke <id>
```

Revoke, by the ids from step 1:
- the five "flyctl deploy token" entries, unless step 1 found a use; they expire on 26 Dec anyway;
- the organisation token "hcg-store github actions", once nothing uses it.

Then run `mode=status` once more, and delete any repository-level `FLY_API_TOKEN`.

A revoked token cannot be restored. If something breaks, create a new one (step 2).

## Record

In the founder's paper record (not in this repository), note:
- the date;
- the new token's id and expiry;
- which ids were revoked;
- the `mode=status` run that passed.

## Not covered here

- No deploy, merge or secret change by Claude.
- An app deploy token can still deploy and open SSH to `hcg-store`. Who may use it is limited by the `production`
  environment's approval rule (H4), not by the token.
