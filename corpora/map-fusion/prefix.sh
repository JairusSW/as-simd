#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build, qualify, runner or measure}
out=${AS_SIMD_MAP_PREFIX_DIR:-build/map-prefix/$arch}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    input=${3:?input fixture}
    mkdir -p "$out"
    cp "$input" "$out/input.bin"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain hand control ordered grouped; do
        mode=0
        source=corpora/map-fusion/prefix.ts
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) source=corpora/map-fusion/prefix-hand.ts; set -- ;;
          ordered|grouped) mode=$profile ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MAP_COMMON_PREFIX="$mode" \
          node_modules/.bin/asc "$source" --config none --enable simd -O3 --exportRuntime "$@" \
            -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      node corpora/map-fusion/prefix.mjs check "$dir"
    done
    git rev-parse HEAD > "$out/source-revision"
    node_modules/.bin/asc --version > "$out/compiler-version"
    ;;
  qualify)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      expected=ordered
      if [ "$engine" = wago ] || { [ "$arch" = x64 ] && [ "$engine" = jsc ]; }; then
        expected=grouped
      fi
      (
        unset AS_SIMD_MAP_COMMON_PREFIX
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          corpora/map-fusion/prefix.ts --config none --enable simd -O3 --exportRuntime --transform ./transform \
          -o "$dir/default.wasm"
      )
      cmp "$dir/$expected.wasm" "$dir/default.wasm"
    done
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision" ;;
  measure)
    export AS_SIMD_MAP_PREFIX_TAIL="${3:-17}"
    AS_SIMD_PAIRED_BASELINES="plain hand control" \
      sh corpora/measure-paired-streams.sh "$out" map-prefix "$revision" ordered grouped
    node corpora/map-fusion/prefix.mjs report "$out" "$out/results" "$AS_SIMD_MAP_PREFIX_TAIL" > "$out/summary.md"
    ;;
  *) exit 2 ;;
esac
