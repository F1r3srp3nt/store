#!/usr/bin/env bash
# Installs one pinned flyctl release and refuses it unless its SHA-256 matches the value reviewed into this file.
# Replaces superfly/flyctl-actions/setup-flyctl, which downloads the latest flyctl without a checksum.
#
#   bash web-hcg-store/scripts/install-flyctl.sh            install into $RUNNER_TEMP (GitHub Actions) or ./.flyctl
#   bash web-hcg-store/scripts/install-flyctl.sh --verify   download and verify only; install nothing
#
# Source: the official release on github.com/superfly/flyctl. The checksums below were copied from that release's
# flyctl_<version>_checksums.txt and confirmed against the downloaded archives (17 Dec 2026). The release publishes no
# signature under the usual names; the reviewed hash in this file is the integrity check. A later change to the asset
# at the same URL is refused. To move to a newer flyctl, update FLYCTL_VERSION and all three hashes in one reviewed
# commit (production access hardening H6b, web-hcg-store/docs/PRODUCTION-ACCESS-HARDENING.md).
set -euo pipefail

FLYCTL_VERSION="0.5.24" # released 2 Dec 2026; tag v0.5.24 = commit f096696bfa04616588b37c7d96be62da52c3b8a9
sha_for() {
  case "$1" in
    Linux_x86_64) echo "1a5947c0d06f1dec7cec9034c4b9d773b67edcb02b98ca0585dbf4cb611cfc7b" ;;
    macOS_arm64) echo "72bca72f0149e2de01dad15d2b4ff654a92e86ee32a023647251068308fb01ef" ;;
    macOS_x86_64) echo "51333feba6133ebfb9c940f380df2d96f7bc23c77f969631f1fcea244806040a" ;;
    *) return 1 ;;
  esac
}

case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) platform=Linux_x86_64 ;;
  Darwin/arm64) platform=macOS_arm64 ;;
  Darwin/x86_64) platform=macOS_x86_64 ;;
  *) echo "::error::No reviewed flyctl checksum for $(uname -s)/$(uname -m)." >&2; exit 1 ;;
esac
expected=$(sha_for "$platform")
asset="flyctl_${FLYCTL_VERSION}_${platform}.tar.gz"
url="https://github.com/superfly/flyctl/releases/download/v${FLYCTL_VERSION}/${asset}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 --retry 3 -o "$work/$asset" "$url"
if command -v sha256sum >/dev/null; then actual=$(sha256sum "$work/$asset" | awk '{print $1}')
else actual=$(shasum -a 256 "$work/$asset" | awk '{print $1}'); fi
if [ "$actual" != "$expected" ]; then
  echo "::error::flyctl ${FLYCTL_VERSION} (${platform}) failed its checksum: expected ${expected}, got ${actual}. Nothing was installed." >&2
  exit 1
fi
echo "flyctl ${FLYCTL_VERSION} (${platform}): SHA-256 verified (${expected})."
[ "${1:-}" = "--verify" ] && exit 0

dest="${RUNNER_TEMP:-$PWD/.flyctl}/flyctl-${FLYCTL_VERSION}/bin"
mkdir -p "$dest"
tar -xzf "$work/$asset" -C "$dest" flyctl
ln -sf flyctl "$dest/fly"
"$dest/flyctl" version | grep -q "v${FLYCTL_VERSION} " || { echo "::error::Installed flyctl does not report v${FLYCTL_VERSION}." >&2; exit 1; }
if [ -n "${GITHUB_PATH:-}" ]; then echo "$dest" >> "$GITHUB_PATH"; else echo "Installed in $dest (add it to PATH)."; fi
