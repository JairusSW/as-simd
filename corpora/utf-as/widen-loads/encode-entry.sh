#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."

arch=${1:?target architecture}
action=${2:?build, qualify, runner or measure}
root=${UTF_ENCODE_ROOT:-build/utf-encode-entry}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
variants="plain sampled-mixed sampled-vector"
case "$action" in
  build)
    repo=$PWD
    utf=$(cd "${UTF_AS_DIR:-../utf-as}" && pwd)
    test "$(git -C "$utf" rev-parse HEAD)" = ed2a0b277ac90850c644b6d5f99c4f6c139a0345
    mkdir -p "$root/node_modules"
    ln -sfn "$utf" "$root/node_modules/utf-as"
    cp corpora/utf-as/installed.ts "$root/"
    cd "$root"
    for engine in v8 jsc wago; do
      dir=$arch-$engine
      mkdir -p "$dir"
      for profile in control $variants; do
        set -- --transform "$repo/transform/lib/index.js"
        case "$profile" in
          plain) schedule=0; set -- ;;
          control) schedule=0 ;;
          sampled-mixed) schedule=entry-sampled ;;
          sampled-vector) schedule=entry-sampled-vector ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_ENCODE_SUPPLEMENTARY="$schedule" \
          "$repo/node_modules/.bin/asc" installed.ts --config none --enable simd --exportRuntime -O3 \
          "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
    done
    git -C "$repo" rev-parse HEAD > "$arch-source-revision"
    ;;
  qualify)
    test "$arch" = x64
    repo=$PWD
    cd "$root"
    unset AS_SIMD_UTF_ENCODE_SUPPLEMENTARY
    for engine in v8 jsc wago; do
      dir=$arch-$engine
      case "$engine" in
        v8) expected=control ;;
        jsc|wago) expected=sampled-vector ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$repo/node_modules/.bin/asc" installed.ts \
        --config none --enable simd --exportRuntime -O3 --transform "$repo/transform/lib/index.js" -o "$dir/default.wasm"
      cmp "$dir/$expected.wasm" "$dir/default.wasm"
    done
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$root/$arch-runner" corpora/utf-as/threshold/wago.go "$revision"
    ;;
  measure)
    inputs=${3:?JSON inputs}
    wiki=${4:?HTML inputs}
    results=${5:?results directory}
    export UTF_FIXED_ROOT="$root" UTF_FIXED_BASELINE=control UTF_FIXED_LATE=1
    export UTF_BENCH_SURROGATES=1 UTF_BENCH_ENCODE_ONLY=1
    unset UTF_BENCH_DECODE_ONLY
    sh corpora/utf-as/fixed-width/measure-two.sh "$arch" "$inputs" "$wiki" "$results" "$root/$arch-runner/wago" $variants
    ;;
  *) exit 2 ;;
esac
