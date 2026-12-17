#!/bin/sh
set -eu
arch=$1
inputs=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- ascii bmp supplementary crossing canada twitter; fi
if [ "${UTF_LENGTH_SWEEP:-group}" = outlined ] && [ "${AS_SIMD_BUFFER_PHASE+x}" != x ]; then
  for phase in 0 1; do
    AS_SIMD_BUFFER_PHASE="$phase" sh "$0" "$arch" "$inputs" "$out/phase-$phase" "$wago" "$@"
  done
  exit
fi
root=build/utf-length-groups
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
baseline=control
case "${UTF_LENGTH_SWEEP:-group}" in
  group) suite=utf16-length-group; modes="plain hand1 hand2 hand3 hand4";;
  seams) suite=utf16-length-seams; modes="plain hand5 hand6";;
  auto) suite=utf16-length-auto; modes="plain hand6 auto swar"; baseline=installed-control;;
  outlined) suite=utf16-length-outlined; modes="plain resume outlined outlined-ascii";;
  *) exit 2;;
esac
mkdir -p "$out"
for mode in $modes; do
  case "$mode" in auto|swar|resume|outlined|outlined-ascii) ;; *) cp "$root/$mode.wasm" "$root/$arch/wago/";; esac
done
for fixture in "$@"; do
  input="$inputs/$fixture.utf16le"
  for order in forward reverse; do
    "$wago" "$root/$arch/wago" "$input" "$order" "$revision" "$suite" \
      > "$out/wago-$fixture-$order.jsonl"
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      for mode in $modes; do
        control="$root/$arch/$engine/$baseline.wasm"
        case "$mode" in
          auto|swar|resume|outlined|outlined-ascii) candidate="$root/$arch/$engine/$mode.wasm";;
          *) candidate="$root/$mode.wasm";;
        esac
        if [ "$order" = forward ]; then set -- "$control" "$candidate"
        else set -- "$candidate" "$control"; fi
        "$runtime" corpora/utf-length/groups/run.mjs "$input" "$@" \
          > "$out/$engine-$mode-$fixture-$order.jsonl"
      done
    done
  done
done
