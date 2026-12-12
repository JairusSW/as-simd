#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
out=build/json-short-prefix
payload="$out/upstream/assembly/__benches__/payloads/twitter.min.json"
mkdir -p "$out/results" "$out/three-modes" "$out/packed-swar"
for runtime in node bun; do
  for profile in 1 2 3 4 0 swar swar-packed; do
    case "$profile" in
      swar-packed) base=swar; receipts=packed-swar ;;
      0|swar) base=plain; receipts=three-modes ;;
      *) base=0; receipts=results ;;
    esac
    for order in forward reverse; do
      set -- "$out/twitter-$base.wasm" "$out/twitter-$profile.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runtime" corpora/json-as/models.mjs "$@" "$payload" "--schema=$out/models/twitter.schema.json" \
        > "$out/$receipts/$runtime-$profile-$order.jsonl"
    done
  done
done
