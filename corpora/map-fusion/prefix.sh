#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture or portable}
action=${2:?build, qualify, runner or measure}
suite=map-prefix
fixture=prefix
if [ "${AS_SIMD_MAP_PREFIX_CHAIN:-0}" = 1 ]; then
  suite=map-prefix-chain
  fixture=prefix-chain
fi
out=${AS_SIMD_MAP_PREFIX_DIR:-build/$suite/$arch}
baselines="plain hand control"
candidates="ordered grouped"
if [ "${AS_SIMD_MAP_PREFIX_LAYOUTS:-0}" = 1 ]; then
  baselines="$baselines grouped"
  candidates="indexed staged staged-carry"
elif [ "${AS_SIMD_MAP_PREFIX_LAYOUTS:-0}" = suffix ]; then
  test "$fixture" = prefix-chain
  baselines="plain hand hand-suffix staged"
  candidates=suffix
fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
compile() (
  if [ "$arch" = portable ]; then
    unset AS_SIMD_TARGET AS_SIMD_ENGINE
  else
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
  fi
  node_modules/.bin/asc "$@"
)
case "$action" in
  build)
    input=${3:?input fixture}
    mkdir -p "$out"
    cp "$input" "$out/input.bin"
    engines="v8 jsc wago"
    if [ "$arch" = portable ]; then engines=modules; fi
    for engine in $engines; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $baselines $candidates; do
        mode=0
        suffix=0
        source=corpora/map-fusion/$fixture.ts
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) source=corpora/map-fusion/$fixture-hand.ts; set -- ;;
          hand-suffix) source=corpora/map-fusion/prefix-chain-suffix-hand.ts; set -- ;;
          control) ;;
          suffix) mode=staged; suffix=1 ;;
          *) mode=$profile ;;
        esac
        AS_SIMD_MAP_COMMON_PREFIX="$mode" AS_SIMD_MAP_PREFIX_SUFFIX="$suffix" \
          compile "$source" --config none --enable simd -O3 --exportRuntime "$@" \
            -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      node corpora/map-fusion/prefix.mjs check "$dir"
    done
    if [ "$arch" = portable ]; then
      for engine in v8 jsc wago; do
        if [ ! -L "$out/$engine" ]; then ln -s modules "$out/$engine"; fi
      done
    fi
    git rev-parse HEAD > "$out/source-revision"
    node_modules/.bin/asc --version > "$out/compiler-version"
    ;;
  qualify)
    engines="v8 jsc wago"
    if [ "$arch" = portable ]; then engines=modules; fi
    for engine in $engines; do
      dir="$out/$engine"
      expected=ordered
      if [ "$arch" = portable ] || [ "$engine" = wago ] || { [ "$arch" = x64 ] && [ "$engine" = jsc ]; }; then
        expected=grouped
      fi
      if [ "$arch" = portable ] && [ "$fixture" = prefix-chain ]; then
        expected=suffix
        if [ ! -f "$dir/$expected.wasm" ]; then
          AS_SIMD_MAP_COMMON_PREFIX=staged AS_SIMD_MAP_PREFIX_SUFFIX=1 compile \
            "corpora/map-fusion/$fixture.ts" --config none --enable simd -O3 --exportRuntime --transform ./transform \
            -o "$dir/$expected.wasm"
        fi
      fi
      (
        unset AS_SIMD_MAP_COMMON_PREFIX AS_SIMD_MAP_PREFIX_SUFFIX
        compile \
          "corpora/map-fusion/$fixture.ts" --config none --enable simd -O3 --exportRuntime --transform ./transform \
          -o "$dir/default.wasm"
      )
      cmp "$dir/$expected.wasm" "$dir/default.wasm"
      if [ "$arch" = portable ]; then
        (
          unset AS_SIMD_ENGINE AS_SIMD_MAP_COMMON_PREFIX AS_SIMD_MAP_PREFIX_SUFFIX
          AS_SIMD_TARGET=portable node_modules/.bin/asc \
            "corpora/map-fusion/$fixture.ts" --config none --enable simd -O3 --exportRuntime --transform ./transform \
            -o "$dir/explicit-portable.wasm"
        )
        cmp "$dir/$expected.wasm" "$dir/explicit-portable.wasm"
      fi
    done
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision" ;;
  measure)
    export AS_SIMD_MAP_PREFIX_TAIL="${3:-17}"
    results=${AS_SIMD_PAIRED_RESULTS:-"$out/results"}
    sizes=${AS_SIMD_PAIRED_SIZES:-65536 1048576}
    AS_SIMD_PAIRED_BASELINES="$baselines" AS_SIMD_STREAM_SWEEP_BYTES="${sizes%% *}" \
      sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" $candidates
    # The size list is space separated so each size reaches the reporter as its own argument.
    node corpora/map-fusion/prefix.mjs report "$out" "$results" "$AS_SIMD_MAP_PREFIX_TAIL" \
      "${AS_SIMD_PAIRED_PHASE:-0}" $sizes > "$results/summary.md"
    ;;
  *) exit 2 ;;
esac
