#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, measure or verify}
arch=${2:?arm64 or x64}
out=build/integer-fir/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
dot_capture=${AS_SIMD_FIR_DOT_CAPTURE:-0}
sparse_capture=${AS_SIMD_FIR_SPARSE_CAPTURE:-0}
portable_capture=${AS_SIMD_FIR_PORTABLE_CAPTURE:-0}
in_place_capture=${AS_SIMD_FIR_IN_PLACE_CAPTURE:-0}
weights_capture=${AS_SIMD_FIR_WEIGHTS_CAPTURE:-0}
if [ "$in_place_capture" = 1 ] || [ "$weights_capture" = 1 ]; then portable_capture=1; fi
profiles="plain hand control auto roll2 roll4"
source=corpora/integer-fir/index.ts
if [ "$dot_capture" = 1 ]; then
  out=build/integer-fir-dot/$arch
  profiles="plain hand control zip2 zip4 split2 split4"
fi
if [ "$sparse_capture" = 1 ]; then
  test "$dot_capture" = 0
  out=build/integer-fir-sparse/$arch
  profiles="plain hand control roll2 roll4"
  source=corpora/integer-fir/sparse.ts
fi
if [ "$portable_capture" = 1 ]; then
  test "$dot_capture:$sparse_capture" = 0:0
  out=build/integer-fir-portable/$arch
  profiles="plain hand control roll2 roll4"
  source=corpora/integer-fir/portable.ts
fi
if [ "$in_place_capture" = 1 ]; then
  test "$weights_capture" = 0
  out=build/integer-fir-in-place/$arch
  source=corpora/integer-fir/in-place.ts
fi
if [ "$weights_capture" = 1 ]; then out=build/integer-fir-weights/$arch; fi
compile() (
  engine=$1
  shift
  if [ "$portable_capture" = 1 ]; then
    unset AS_SIMD_TARGET AS_SIMD_ENGINE
  else
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
  fi
  node_modules/.bin/asc "$source" --config none --enable simd --exportRuntime -O3 "$@"
)
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        set -- --transform ./transform
        hand=0 factor=0 roll=0 dot=0
        if [ "$dot_capture" = 1 ] && [ "$profile" != plain ] && [ "$profile" != hand ]; then
          factor=1
          case "$arch-$engine" in arm64-v8|arm64-wago) roll=4 ;; *) roll=2 ;; esac
        fi
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          auto) factor=1 ;;
          roll2|roll4) factor=1; roll=${profile#roll} ;;
          zip2|zip4|split2|split4) dot=$profile ;;
        esac
        if [ "$sparse_capture" = 1 ] && [ "$profile" = control ]; then factor=1; roll=2; fi
        if [ "$portable_capture" = 1 ]; then factor=0; fi
        forward=${AS_SIMD_FIR_FORWARD_OVERLAP:-1}
        if [ "$in_place_capture" = 1 ] && [ "$profile" = control ]; then roll=2; forward=0; fi
        sparse=1
        if [ "$profile" = control ] && [ "$in_place_capture" != 1 ]; then sparse=0; fi
        weights=${AS_SIMD_FIR_ROLLING_WEIGHTS:-0}
        if [ "$weights_capture" = 1 ]; then
          weights=${AS_SIMD_FIR_WEIGHT_POLICY:-lanes}
          if [ "$profile" = control ]; then weights=0; roll=2; sparse=1; fi
        fi
        (
          export AS_SIMD_FACTOR_WEIGHTED_SUMS="$factor" AS_SIMD_ROLLING_FIR="$roll" AS_SIMD_FIR_DOT="$dot" \
            AS_SIMD_SPARSE_FIR="$sparse" AS_SIMD_FIR_FORWARD_OVERLAP="$forward" AS_SIMD_FIR_ROLLING_WEIGHTS="$weights"
          if [ "$weights_capture" = 1 ]; then unset AS_SIMD_FACTOR_WEIGHTED_SUMS; fi
          compile "$engine" --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
        wasm-tools validate "$dir/$profile.wasm"
        if [ "$portable_capture" = 1 ] || [ "$sparse_capture" = 1 ]; then
          expected=2
          if [ "$portable_capture" = 1 ] && [ "$in_place_capture" != 1 ]; then expected=5; fi
          case "$profile" in
            roll2|roll4) test "$(rg -c 'loop .*as-simd-fir-rolling$' "$dir/$profile.wat")" = "$expected" ;;
            control) if [ "$in_place_capture:$weights_capture" = 0:0 ] && rg -q 'loop .*as-simd-fir-rolling$' "$dir/$profile.wat"; then exit 1; fi ;;
          esac
        fi
        if [ "$dot" != 0 ]; then
          test "$(rg -c 'loop .*as-simd-fir-dot$' "$dir/$profile.wat")" = 2
          rg -q 'i32x4\.dot_i16x8_s' "$dir/$profile.wat"
        fi
      done
      set --
      for profile in $profiles; do set -- "$@" "$dir/$profile.wasm"; done
      node corpora/integer-fir/check.mjs "$@"
    done
    for profile in plain auto; do
      set --
      if [ "$profile" = auto ]; then set -- --transform ./transform; fi
      AS_SIMD_FACTOR_WEIGHTED_SUMS=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
        node_modules/.bin/asc corpora/integer-fir/effects.ts --config none --enable simd -O3 "$@" -o "$out/effects-$profile.wasm"
    done
    node corpora/integer-fir/check-effects.mjs "$out/effects-plain.wasm" "$out/effects-auto.wasm"
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let seed = 4879357;
const input = Uint8Array.from({ length: 65536 }, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed >>> 24;
});
writeFileSync(process.argv[2], input);
JS
    if [ "${AS_SIMD_FIR_MODULES_ONLY:-0}" != 1 ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    if [ "$in_place_capture" = 1 ]; then
      sh corpora/measure-paired-streams.sh "$out" integer-fir-in-place "$revision" roll2 roll4
    elif [ "$portable_capture" = 1 ]; then
      sh corpora/measure-paired-streams.sh "$out" integer-fir-portable "$revision" roll2 roll4
    elif [ "$sparse_capture" = 1 ]; then
      sh corpora/measure-paired-streams.sh "$out" integer-fir-sparse "$revision" roll2 roll4
    elif [ "$dot_capture" = 1 ]; then
      sh corpora/measure-paired-streams.sh "$out" integer-fir-dot "$revision" zip2 zip4 split2 split4
    else
      sh corpora/measure-paired-streams.sh "$out" integer-fir "$revision" auto roll2 roll4
    fi
    ;;
  verify)
    unset AS_SIMD_FACTOR_WEIGHTED_SUMS AS_SIMD_ROLLING_FIR AS_SIMD_FIR_DOT AS_SIMD_SPARSE_FIR
    unset AS_SIMD_FIR_FORWARD_OVERLAP AS_SIMD_FIR_ROLLING_WEIGHTS
    if [ "$dot_capture" = 0 ]; then
      export AS_SIMD_FIR_DOT=0
    fi
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      case "$arch-$engine" in
        arm64-v8|arm64-wago) selected=roll4 ;;
        arm64-jsc|x64-*) selected=roll2 ;;
        *) exit 2 ;;
      esac
      if [ "$sparse_capture" = 1 ]; then
        case "$arch-$engine" in x64-jsc|x64-wago) selected=roll4 ;; esac
      fi
      if [ "$portable_capture" = 1 ]; then selected=roll2; fi
      (
        if [ "$portable_capture" = 1 ] && [ "$weights_capture" = 0 ]; then export AS_SIMD_FIR_ROLLING_WEIGHTS=0; fi
        compile "$engine" --use HAND=0 --transform ./transform -o "$dir/default.wasm"
      )
      if [ "$dot_capture" = 1 ]; then
        for profile in default control zip2 split4; do
          wasm-tools print "$dir/$profile.wasm" > "$dir/verify-$profile.wat"
        done
        for kernel in smoothPcm slopePcm channelFir; do
          selected=control
          case "$arch-$engine-$kernel" in
            x64-wago-smoothPcm|x64-wago-slopePcm|x64-v8-slopePcm) selected=split4 ;;
            x64-jsc-slopePcm) selected=zip2 ;;
          esac
          for profile in default "$selected"; do
            awk -v kernel="$kernel" '
              $1 == "(export" && $2 == "\"" kernel "\"" { id = substr($4, 1, length($4) - 2) }
              /^  \(func / { inBody = (id != "" && $2 == "(;" id ";)") }
              inBody { print }
              inBody && /^  \)$/ { found = 1; exit }
              END { if (!found) exit 1 }
            ' "$dir/verify-$profile.wat" > "$dir/verify-$profile.body"
          done
          cmp "$dir/verify-$selected.body" "$dir/verify-default.body"
        done
      else
        cmp "$dir/$selected.wasm" "$dir/default.wasm"
      fi
      node corpora/integer-fir/check.mjs "$dir/plain.wasm" "$dir/default.wasm"
    done
    ;;
  *) exit 2 ;;
esac
