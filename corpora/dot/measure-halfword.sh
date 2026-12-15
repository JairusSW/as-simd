#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
mkdir -p "$out"
suite=constant-halfword-dots
case "${AS_SIMD_HALFWORD_SUITE:-0}" in
  bias) suite=biased-halfword-dots ;;
  narrow) suite=narrow-words ;;
  narrow-shifts) suite=shifted-narrow-words ;;
  q15) suite=q15-words ;;
  q15-stereo) suite=q15-stereo ;;
  widened-arithmetic) suite=widened-arithmetic ;;
  widened-paired-products) suite=widened-paired-products ;;
  weighted-average) suite=weighted-average ;;
  flac-pack12) suite=flac-pack12 ;;
  flac-pack-even) suite=flac-pack-even ;;
  flac-pack-all) suite=flac-pack-all ;;
  flac-pack-words) suite=flac-pack-words ;;
  flac-pack-crc) suite=flac-pack-crc ;;
  flac-pack-crc-mixed) suite=flac-pack-crc-mixed ;;
  flac-pack-crc-copy) suite=flac-pack-crc-copy ;;
  flac-pack-crc-copy-schedule) suite=flac-pack-crc-copy-schedule ;;
  flac-pack-crc-copy-split) suite=flac-pack-crc-copy-split ;;
  flac-word-reduce) suite=flac-word-reduce ;;
  widened-words) suite=widened-words ;;
  signed-uniform-saturation) suite=signed-uniform-saturation ;;
  uniform-clamp-levels) suite=uniform-clamp-levels ;;
  word-predicate-counters) suite=word-predicate-counters ;;
  adler-pairwise) suite=adler-pairwise ;;
  adler-pair-weights) suite=adler-pair-weights ;;
  adler-scan) suite=adler-scan ;;
  adler-word-locals) suite=adler-word-locals ;;
  adler-bounded-dot) suite=adler-bounded-dot ;;
  adler-word-group) suite=adler-word-group ;;
  adler-word-batch) suite=adler-word-batch ;;
  adler-word-wide) suite=adler-word-wide ;;
  adler-bulk-copy) suite=adler-bulk-copy ;;
  adler-indexed-copy) suite=adler-indexed-copy ;;
  adler-narrow-reductions) suite=adler-narrow-reductions ;;
  adler-factor-weights) suite=adler-factor-weights ;;
  reverse-bulk) suite=reverse-bulk ;;
  reverse-word-bulk) suite=reverse-word-bulk ;;
  pattern-fill) suite=pattern-fill ;;
  word-pattern-fill) suite=word-pattern-fill ;;
esac
root="build/$suite/$arch"
wagoSuite=$suite
if [ "$suite" = shifted-narrow-words ]; then wagoSuite=narrow-words; fi
profiles="plain hand auto"
prefix=
spans=1
case "$suite" in
  flac-pack12) spans=2 ;;
  flac-pack-even) profiles="plain auto"; spans=2 ;;
  flac-pack-all) profiles="auto mixed words"; spans=2 ;;
  flac-pack-words) profiles="simd auto"; spans=2 ;;
  flac-pack-crc) profiles="plain auto hand words"; spans=2 ;;
  flac-pack-crc-mixed) profiles="gp extract words"; spans=2 ;;
  flac-pack-crc-copy) profiles=hand; spans=2 ;;
  flac-pack-crc-copy-schedule) profiles="simd words late"; spans=2 ;;
  flac-pack-crc-copy-split) profiles="words split"; spans=2 ;;
  flac-word-reduce) profiles="simd auto crc"; spans=2 ;;
  signed-uniform-saturation|uniform-clamp-levels) profiles="plain auto" ;;
  word-predicate-counters) profiles="auto-plain auto" ;;
  adler-pairwise|adler-pair-weights) profiles="plain auto"; prefix=app-; spans=2 ;;
  adler-word-locals|adler-bounded-dot|adler-scan|adler-word-batch) prefix=app-; spans=2 ;;
  adler-word-group) profiles="plain hand auto deferred mix-control mixed"; prefix=app-; spans=2 ;;
  adler-word-wide) profiles="plain native hand auto auto-plain auto-hand"; prefix=app-; spans=2 ;;
  adler-bulk-copy) profiles="plain native previous auto paired"; prefix=app-; spans=2 ;;
  adler-indexed-copy) profiles="plain native auto paired bulk"; prefix=app-; spans=2 ;;
  adler-narrow-reductions) profiles="mix-control vector-control mixed vector crossover mixed-plain mixed-hand"; prefix=app-; spans=2 ;;
  adler-factor-weights) profiles="factor-vector factor-mixed factor-crossover factor-plain factor-hand"; prefix=app-; spans=2 ;;
esac
if [ "$suite/$arch" = adler-factor-weights/x64 ]; then
  profiles="$profiles factor-vector-default factor-mixed-default"
fi
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir="$root/$engine"
      for profile in $profiles; do
        base=control
        candidate=$profile
        if [ "$suite" = flac-pack-crc ]; then
          case "$profile" in
            plain|hand) base=$profile; candidate=auto ;;
            words) base=words-control ;;
          esac
        fi
        if [ "$suite/$profile" = adler-word-group/mixed ]; then base=mix-control; fi
        if [ "$suite" = adler-word-wide ]; then
          case "$profile" in auto-plain|auto-hand) base=${profile#auto-}; candidate=auto ;; esac
        fi
        if [ "$suite" = adler-narrow-reductions ]; then
          case "$profile" in
            mixed) base=mix-control ;;
            vector) base=vector-control ;;
            crossover) base=vector; candidate=mixed ;;
            mixed-plain|mixed-hand) base=${profile#mixed-}; candidate=mixed ;;
          esac
        fi
        if [ "$suite" = adler-factor-weights ]; then
          case "$profile" in
            factor-vector|factor-mixed) base=${profile#factor-} ;;
            factor-vector-default|factor-mixed-default) candidate=${profile%-default} ;;
            factor-crossover) base=factor-vector; candidate=factor-mixed ;;
            factor-plain|factor-hand)
              base=${profile#factor-}; candidate=factor-vector
              if [ "$engine" = jsc ]; then candidate=factor-mixed; fi ;;
          esac
        fi
        if [ "$suite/$profile" = word-predicate-counters/auto-plain ]; then base=plain; candidate=auto; fi
        set -- "$dir/$prefix$base.wasm" "$dir/$prefix$candidate.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 "$spans" \
          > "$out/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$wagoSuite" \
      > "$out/$arch-$suite-wago-$order-$size.jsonl"
  done
done
