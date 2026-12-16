#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-swar, measure, build-packed, verify-packed, verify-default-packed or measure-packed}
arch=${2:?arm64 or x64}
out=build/morphology-stages/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
suite=morphology-stages
candidates=auto
case "$action" in
  *-packed) out=build/morphology-packed/$arch; suite=morphology-stages-swar; candidates="direct auto" ;;
esac
prepare() {
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let state = 0x1330ac7f;
const pixels = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(process.argv[2], pixels);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
}
if [ "$action" = verify-default-packed ]; then
  unset AS_SIMD_WORD_MORPHOLOGY_STAGES
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/morphology-stages/index.ts --config none --disable simd \
      --runtime incremental --exportRuntime --transform ./transform -O3 -o "$dir/default.wasm"
    if [ "$arch" = x64 ] && [ "$engine" = wago ]; then
      node corpora/morphology-stages/check-selection.mjs "$dir"
    else
      cmp "$dir/default.wasm" "$dir/direct.wasm"
    fi
  done
  exit
fi
if [ "$action" = build-packed ] || [ "$action" = verify-packed ]; then
  runtime=incremental
  if [ "$action" = verify-packed ]; then runtime=stub; fi
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    if [ "$action" = verify-packed ]; then dir="$out/oracle/$engine"; fi
    mkdir -p "$dir"
    for profile in plain control hand direct auto; do
      source=index
      fusion=0
      simd=--disable
      set -- --transform ./transform
      case "$profile" in
        plain) simd=--enable; set -- ;;
        hand) source=hand-swar; set -- ;;
        direct) fusion=direct ;;
        auto) fusion=rolling ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_MORPHOLOGY_STAGES="$fusion" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/morphology-stages/$source.ts" --config none "$simd" simd \
        --runtime "$runtime" --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
      if [ "$simd" = --disable ]; then
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
      fi
    done
    if cmp -s "$dir/control.wasm" "$dir/direct.wasm" || cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
      printf '%s\n' "Missing packed morphology rewrite for $arch $engine" >&2
      exit 1
    fi
    if [ "$action" = verify-packed ]; then
      AS_SIMD_MORPHOLOGY_VERIFY_SWAR=1 node corpora/morphology-stages/check.mjs "$dir" plain control hand direct auto
    fi
  done
  if [ "$action" = build-packed ]; then
    sh corpora/morphology-stages/run.sh verify-packed "$arch"
    prepare
  fi
  exit
fi
if [ "$action" = verify-swar ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in polyfill swar; do
      optimize=1
      if [ "$profile" = polyfill ]; then optimize=0; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/morphology-stages/index.ts --config none --disable simd \
        --runtime stub --exportRuntime --transform ./transform -O3 -o "$dir/$profile.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    done
    node corpora/morphology-stages/check.mjs "$dir" polyfill swar
  done
  exit
fi
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand auto; do
      source=index
      fusion=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        auto) fusion=1 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MORPHOLOGY_STAGES="$fusion" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/morphology-stages/$source.ts" --config none --enable simd \
        --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    node corpora/morphology-stages/check.mjs "$dir"
    (
      unset AS_SIMD_MORPHOLOGY_STAGES
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/morphology-stages/index.ts --config none --enable simd \
        -O3 --exportRuntime --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/auto.wasm" "$dir/default.wasm"
    )
  done
  if [ "$action" = verify ]; then exit; fi
  prepare
  exit
fi
test "$action" = measure || test "$action" = measure-packed
export AS_SIMD_BUFFER_PHASE=0
mkdir -p "$out/results"
"$out/runner/wago" "$out/wago" "$out/input.bin" check "$revision" "$suite"
for length in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      for candidate in $candidates; do
        for baseline in plain control hand; do
          if [ "$order" = forward ]; then set -- "$baseline" "$candidate"; else set -- "$candidate" "$baseline"; fi
          "$runtime" corpora/applications/run.mjs "$out/$engine/$1.wasm" "$out/$engine/$2.wasm" \
            "$out/input.bin" "$length" 4194304 > "$out/results/$engine-$length-$baseline-$candidate-$order.jsonl"
        done
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$length" "$out/runner/wago" "$out/wago" "$out/input.bin" "$order" "$revision" \
      "$suite" > "$out/results/wago-$length-$order.jsonl"
  done
done
