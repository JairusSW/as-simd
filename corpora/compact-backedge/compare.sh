#!/bin/sh
# Run under the host timing lock from the project root.
set -eu
if [ "$#" -lt 4 ] || [ "$#" -gt 6 ]; then
  echo "usage: sh compare.sh ENGINE INPUT BASE CANDIDATE [LENGTH [BYTES_PER_ROUND]]" >&2
  exit 2
fi
engine=$1
input=$2
dir=build/corpora/compact-backedge
base=$dir/$3.wasm
candidate=$dir/$4.wasm
length=${5:-65536}
bytes=${6:-134217728}
for order in forward reverse; do
  set -- "$base" "$candidate"
  if [ "$order" = reverse ]; then set -- "$candidate" "$base"; fi
  "$engine" corpora/applications/run.mjs "$@" "$input" "$length" "$bytes" > "$dir/compare-$(basename "$engine")-$(basename "$base" .wasm)-$(basename "$candidate" .wasm)-$length-$order.jsonl"
done
