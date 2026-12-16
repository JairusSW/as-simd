#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
action=${1:?build, modules, or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_INDENT_SPLATS_DIR:-"build/json-constant-splats/$arch"}
json_revision=4bbe5d86a339419289c652954e5c192b98e537f6
wago_revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  build|modules)
    mkdir -p "$out"
    git -C ../json-as show "$json_revision:assembly/util/prettyWhitespaceSimd.ts" > "$out/upstream.ts"
    cp corpora/json-as/space-exit/constant-splats.ts "$out/index.ts"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain swar-control union-control swar; do
        if [ "$profile" = plain ]; then set -- --enable simd
        else set -- --disable simd --transform ./transform; fi
        optimize=1
        if [ "$profile" = swar-control ]; then optimize=0; fi
        union=1
        if [ "$profile" = union-control ]; then union=0; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_GLOBAL_SPLATS="$optimize" \
          AS_SIMD_WORD_INTERVAL_UNION="$union" \
          node_modules/.bin/asc "$out/index.ts" --config none -O3 --exportRuntime "$@" -o "$dir/$profile.wasm"
      done
      node corpora/json-as/space-exit/check-constant-splats.mjs "$dir"
      for profile in swar-control union-control swar; do
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
      done
    done
    cp "$out/v8/input.bin" "$out/input.bin"
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$wago_revision"
    fi
    ;;
  measure|measure-union)
    suite=json-indent-splats
    baselines='plain swar-control'
    if [ "$action" = measure-union ]; then
      suite=json-indent-union
      baselines='plain union-control'
    fi
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" AS_SIMD_PAIRED_BASELINES="$baselines" \
        sh corpora/measure-paired-streams.sh "$out" "$suite" "$wago_revision" swar
    done
    ;;
  *) exit 2 ;;
esac
