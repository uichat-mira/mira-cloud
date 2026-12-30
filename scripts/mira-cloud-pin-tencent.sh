#!/usr/bin/env bash
# Both manual prod workflows must verify this identity before using SSH credentials.
set -Eeuo pipefail
umask 077
known="${1:?known_hosts destination required}"
expected='SHA256:dts8drN74WDQjcE4OsKJ5zozv1oTQ7aLOSeeXLI16HE'
if ! ssh-keyscan -T 12 -p 22 -t ed25519 "${TX_DEPLOY_HOST:?}" 2>/dev/null |
  awk 'NF && $1 !~ /^#/ {print}' > "$known"; then
  echo '::error::Tencent SSH host key lookup failed before authentication' >&2
  exit 1
fi
if ! awk 'NF != 3 || $2 != "ssh-ed25519" {bad=1} END {exit (bad || NR != 1)}' "$known"; then
  echo '::error::Expected exactly one Tencent ED25519 host key' >&2
  exit 1
fi
actual="$(ssh-keygen -lf "$known" -E sha256 | awk '{print $2}')" || {
  echo '::error::Invalid Tencent SSH host key' >&2
  exit 1
}
test "$actual" = "$expected" || {
  echo '::error::Tencent SSH host identity mismatch, refusing connection' >&2
  exit 1
}
chmod 600 "$known"
