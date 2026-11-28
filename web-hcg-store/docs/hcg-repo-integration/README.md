# HCG Repo companion change

`0001-commercial-test-provider-provisioning.patch` is a `git format-patch` export of one commit for the HCG Repo
repository. It is kept here because this Store session had no push access to HCG Repo. It is meant for HCG Repo's owner
to review and apply. It changes HCG Repo's commercial TEST environment only, and does not touch the public repository index.

What it does:
- `tools/commercial-test/store-test-server.mts` provisions HCG Store's Sileo payment provider through the Store's
  `server/test/provider-provisioning.ts` helper. The provider stays internal and in test payment mode.
- Tests 04 and 25 accept the Store's package-manager checkout page URL.
- `docs/STORE_PROVIDER.md` and `docs/COMMERCIAL_TEST.md` describe the change.

Apply on HCG Repo main:

```bash
git am /path/to/store/web-hcg-store/docs/hcg-repo-integration/0001-commercial-test-provider-provisioning.patch
HCG_STORE_CHECKOUT=/path/to/store/web-hcg-store PYTHONPATH=tools:tests python3 -m unittest discover -s tests
```

Verified on HCG Repo main 93f5c92: it applies cleanly; 278/278 tests pass, including the commercial acceptance suite.
