#!/bin/sh
set -eu
arch=$1
dir=$2
input=$3
out=$4
wago=$5
mode=${6:-hand}
case "$mode" in
  hand) suite=buffer-addressing; profiles="plain cursor index end aligned";;
  auto) suite=buffer-addressing-auto; profiles="plain end auto4 auto8";;
  pairs) suite=buffer-addressing-pairs; profiles="plain hand-pair hand-reverse pairs4 pairs4r end4p end4pr end8p end8pr";;
  *) exit 2;;
esac
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
if [ "$mode" != pairs ]; then
  for engine in wago v8 jsc; do
    for profile in plain cursor index end aligned; do
      cp "$dir/$profile.wasm" "$dir/$arch/$engine/$profile.wasm"
    done
  done
fi
for size in 65536 1048576; do
  for order in forward reverse; do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/$arch/wago" "$input" "$order" \
      "$revision" "$suite" > "$out/$arch-$suite-wago-$order-$size.jsonl"
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      for profile in $profiles; do
        control="$dir/$arch/$engine/control.wasm"
        candidate="$dir/$arch/$engine/$profile.wasm"
        if [ "$order" = forward ]; then set -- "$control" "$candidate"
        else set -- "$candidate" "$control"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" \
          > "$out/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
      done
    done
  done
done
