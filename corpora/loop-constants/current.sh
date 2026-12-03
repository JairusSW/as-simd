#!/bin/sh
set -eu
# Run under the host timing lock with the current build staged at the repo root.
engine=$1
payload=$2
out=$3
host=${4:-hub}
case "$host" in hub) target=current-x64 ;; arm64) target=current-arm64 ;; *) exit 2 ;; esac
suffix=
if [ "${5:-}" = jsc ]; then test "$engine" = bun; suffix=-jsc; fi
mkdir -p "$out"
for profile in "current-portable$suffix" "$target$suffix"; do
  for base in native hand; do
    for order in forward reverse; do
      a=$base
      b=$profile
      if test "$order" = reverse; then a=$profile; b=$base; fi
      "$engine" corpora/loop-constants/individual.mjs run "$a" "$b" "$payload" \
        > "$out/$host-$profile-$engine-$base-$order.jsonl"
    done
  done
done
