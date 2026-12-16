#!/usr/bin/env bash
# Pins every GitHub Action reference in .github/workflows to an immutable commit SHA, keeping the tag as a comment:
#   uses: actions/checkout@v4   →   uses: actions/checkout@<40-hex sha> # v4
#
#   bash web-hcg-store/scripts/pin-github-actions.sh --check   list unpinned references; exit 1 if any (changes nothing)
#   bash web-hcg-store/scripts/pin-github-actions.sh           resolve and rewrite; then review `git diff` and commit
#
# Run it on the founder's Mac from the repository checkout (it reads the public action repositories with
# `git ls-remote`, needs no token, and pushes nothing). Production access hardening, step H6
# (web-hcg-store/docs/PRODUCTION-ACCESS-HARDENING.md). Re-run it to move to a newer release deliberately.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
mode="${1:-pin}"
refs=$(grep -hoE 'uses:[[:space:]]*[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(/[A-Za-z0-9_./-]+)?@[^[:space:]#]+' .github/workflows/*.yml \
  | sed -E 's/uses:[[:space:]]*//' | sort -u)
unpinned=$(printf '%s\n' "$refs" | grep -vE '@[0-9a-f]{40}$' || true)
if [ "$mode" = "--check" ]; then
  if [ -n "$unpinned" ]; then echo "Unpinned action references:"; printf '  %s\n' $unpinned; exit 1; fi
  echo "All action references are pinned to commit SHAs."; exit 0
fi
[ -z "$unpinned" ] && { echo "Nothing to pin."; exit 0; }
for ref in $unpinned; do
  action="${ref%@*}"; tag="${ref#*@}"
  repo=$(printf '%s' "$action" | cut -d/ -f1-2)
  # Prefer the peeled tag (the commit a tag points to), then the tag itself, then a branch.
  sha=$(git ls-remote "https://github.com/$repo" "refs/tags/$tag^{}" | awk '{print $1}' | head -1)
  [ -z "$sha" ] && sha=$(git ls-remote "https://github.com/$repo" "refs/tags/$tag" | awk '{print $1}' | head -1)
  [ -z "$sha" ] && sha=$(git ls-remote "https://github.com/$repo" "refs/heads/$tag" | awk '{print $1}' | head -1)
  if ! printf '%s' "$sha" | grep -qE '^[0-9a-f]{40}$'; then echo "Could not resolve $ref; nothing changed for it." >&2; continue; fi
  echo "$ref -> $sha"
  for f in .github/workflows/*.yml; do
    # Escape the dots in the action path for sed; keep the old ref as a comment.
    pat=$(printf '%s' "$ref" | sed 's/[.[\*^$/]/\\&/g')
    sed -i.bak -E "s/(uses:[[:space:]]*)$pat([[:space:]]|$)/\1$(printf '%s' "$action" | sed 's/[\/&]/\\&/g')@$sha # $tag\2/" "$f" && rm -f "$f.bak"
  done
done
echo "Review with: git diff .github/workflows   (a branch name such as @master is now frozen at today's commit)"
