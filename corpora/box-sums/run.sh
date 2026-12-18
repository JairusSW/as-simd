#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, measure, verify, or a build/measure variant for wide, weighted, separable, or grouped filters}
arch=${2:?arm64 or x64}
out=build/box-sums/$arch
source=corpora/box-sums/index.ts
if [ "$action" = build-wide ] || [ "$action" = measure-wide ]; then
  out=build/wide-box-sums/$arch
  if [ "${AS_SIMD_BOX_PORTABLE:-0}" = 1 ]; then out=build/portable-native-box-sums/$arch; fi
  source=corpora/box-sums/wide.ts
fi
if [ "$action" = build-weighted ] || [ "$action" = measure-weighted ]; then
  out=build/weighted-box-sums/$arch
  source=corpora/box-sums/weighted.ts
fi
if [ "$action" = build-separable ] || [ "$action" = measure-separable ]; then
  out=build/separable-box-sums/$arch
  source=corpora/box-sums/separable.ts
fi
if [ "$action" = build-grouped ] || [ "$action" = measure-grouped ]; then
  out=build/grouped-box-sums/$arch
  source=corpora/box-sums/grouped.ts
fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build|build-wide|build-weighted|build-separable|build-grouped)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      profiles="plain hand 1 2 4 4-index"
      if [ "$action" = build-wide ]; then profiles="plain hand auto 1 2 4 4-index"; fi
      case "$action" in build-weighted|build-separable|build-grouped) profiles="plain hand auto";; esac
      for profile in $profiles; do
        set -- --transform ./transform
        hand=0
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
        esac
        (
          export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
          if [ "$action" = build-wide ] && [ "${AS_SIMD_BOX_PORTABLE:-0}" = 1 ] && [ "$profile" = auto ]; then
            unset AS_SIMD_TARGET AS_SIMD_ENGINE
          fi
          if [ "$profile" = auto ]; then unset AS_SIMD_NATIVE_BOX_SUM; else export AS_SIMD_NATIVE_BOX_SUM="$profile"; fi
          node_modules/.bin/asc "$source" --config none --enable simd --exportRuntime --use "HAND=$hand" \
            -O3 "$@" -o "$dir/$profile.wasm"
        )
        wasm-tools validate "$dir/$profile.wasm"
      done
      if [ "$action" = build-grouped ]; then
        grouped=${AS_SIMD_NATIVE_GROUPED_BOX:-}
        expect=1
        if [ "$grouped" = 0 ] || { [ "$arch-$engine" = x64-jsc ] && [ "$grouped" != 1 ]; }; then expect=0; fi
        AS_SIMD_BOX_EXPECT_GROUPED="$expect" node corpora/box-sums/check.mjs --grouped "$dir/"*.wasm
      elif [ "$action" = build-separable ]; then
        node corpora/box-sums/check.mjs --separable "$dir/"*.wasm
      elif [ "$action" = build-weighted ]; then
        node corpora/box-sums/check.mjs --weighted "$dir/"*.wasm
      elif [ "$action" = build-wide ]; then
        node corpora/box-sums/check.mjs --wide "$dir/"*.wasm
      else
        node corpora/box-sums/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/1.wasm" "$dir/2.wasm" "$dir/4.wasm" "$dir/4-index.wasm"
      fi
    done
    if [ "$action" = build-wide ] && [ "${AS_SIMD_BOX_PORTABLE:-0}" = 1 ]; then
      cmp "$out/v8/auto.wasm" "$out/jsc/auto.wasm"
      cmp "$out/v8/auto.wasm" "$out/wago/auto.wasm"
    fi
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let state = 0x7513a4e9;
const input = Uint8Array.from({ length: 65536 }, () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state >>> 24;
});
writeFileSync(process.argv[2], input);
JS
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    export AS_SIMD_INPUT_SPANS=4 AS_SIMD_PAIRED_BASELINES="plain hand"
    sh corpora/measure-paired-streams.sh "$out" box-sums "$revision" 1 2 4 4-index
    ;;
  measure-wide)
    export AS_SIMD_INPUT_SPANS=4 AS_SIMD_INPUT_HALO=64 AS_SIMD_PAIRED_BASELINES="plain hand"
    sh corpora/measure-paired-streams.sh "$out" wide-box-sums "$revision" auto 1 2
    ;;
  measure-weighted)
    export AS_SIMD_INPUT_SPANS=4 AS_SIMD_INPUT_HALO=32 AS_SIMD_PAIRED_BASELINES="plain hand"
    sh corpora/measure-paired-streams.sh "$out" weighted-box-sums "$revision" auto
    ;;
  measure-separable)
    export AS_SIMD_INPUT_SPANS=4 AS_SIMD_INPUT_HALO=32 AS_SIMD_PAIRED_BASELINES="plain hand"
    sh corpora/measure-paired-streams.sh "$out" separable-box-sums "$revision" auto
    ;;
  measure-grouped)
    export AS_SIMD_INPUT_SPANS=4 AS_SIMD_INPUT_HALO=32 AS_SIMD_PAIRED_BASELINES="plain hand"
    sh corpora/measure-paired-streams.sh "$out" grouped-box-sums "$revision" auto
    ;;
  verify)
    unset AS_SIMD_NATIVE_BOX_SUM AS_SIMD_NATIVE_WINDOWS
    result=0
    for engine in v8 jsc wago; do
      case "$arch-$engine" in
        arm64-*) selected=4-index ;;
        x64-jsc) selected=2 ;;
        x64-v8|x64-wago) selected=4 ;;
        *) exit 2 ;;
      esac
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/box-sums/index.ts --config none --enable simd --exportRuntime --use HAND=0 \
        -O3 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/$selected.wasm" "$dir/default.wasm" || result=1
      node corpora/box-sums/check.mjs "$dir/plain.wasm" "$dir/default.wasm"
    done
    exit "$result"
    ;;
  *) exit 2 ;;
esac
