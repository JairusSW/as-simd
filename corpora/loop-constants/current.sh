#!/bin/sh
set -eu
# Run under the host timing lock with the current build staged at the repo root.
engine=$1
payload=$2
out=$3
mkdir -p "$out"
for profile in current-portable current-x64; do
  for base in native hand; do
    for order in forward reverse; do
      a=$base
      b=$profile
      if test "$order" = reverse; then a=$profile; b=$base; fi
      "$engine" corpora/loop-constants/individual.mjs run "$a" "$b" "$payload" \
        > "$out/hub-$profile-$engine-$base-$order.jsonl"
    done
  done
done
