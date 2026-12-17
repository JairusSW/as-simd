#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."

arch=${1:?target architecture}
action=${2:?build, runner or measure}
root=build/utf-entry
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    localdir=$PWD
    utf=$(cd "${UTF_AS_DIR:-../utf-as}" && pwd)
    test "$(git -C "$utf" rev-parse HEAD)" = ed2a0b277ac90850c644b6d5f99c4f6c139a0345
    mkdir -p "$root/node_modules"
    ln -sfn "$utf" "$root/node_modules/utf-as"
    ln -sfn "$localdir" "$root/node_modules/as-simd"
    cp corpora/utf-as/installed.ts "$root/"
    cd "$root"
    cp installed.ts observe.ts
    printf 'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n' >> observe.ts
    compile() (
      unset AS_SIMD_UTF_SUPPLEMENTARY AS_SIMD_UTF_SUPPLEMENTARY_GATE AS_SIMD_UTF_SUPPLEMENTARY_GROUP
      if [ -n "$gate" ]; then
        export AS_SIMD_UTF_SUPPLEMENTARY="$prefix" AS_SIMD_UTF_SUPPLEMENTARY_GATE="$gate" AS_SIMD_UTF_SUPPLEMENTARY_GROUP="$group"
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$localdir/node_modules/.bin/asc" \
        --config none --enable simd --exportRuntime -O3 "$@"
    )
    for engine in v8 jsc wago; do
      dir=$arch-$engine
      mkdir -p "$dir"
      for profile in plain control sampled sampled-pair fused; do
        set -- --transform as-simd
        gate= group= prefix=
        case "$profile" in
          plain) set -- ;;
          sampled) gate=sampled; group=single; prefix=dot ;;
          sampled-pair) gate=sampled; group=pair-interleave; prefix=dot ;;
          fused) gate=fused; group=single; prefix=dot ;;
        esac
        compile installed.ts "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" = sampled ] || [ "$profile" = sampled-pair ]; then
          rg -q 'call .*__asSimdUtfAsciiHeading' "$dir/$profile.wat"
          if [ "$engine" = v8 ]; then compile observe.ts "$@" -o "$dir/$profile-observe.wasm"; fi
        fi
      done
      node "$localdir/corpora/utf-as/widen-loads/check-four.mjs" "$dir/plain.wasm" "$dir/control.wasm" \
        "$dir/sampled.wasm" "$dir/sampled-pair.wasm"
      if [ "$engine" = v8 ]; then
        gate=
        compile observe.ts -o "$dir/plain-observe.wasm"
        node "$localdir/corpora/utf-as/widen-loads/check-prefix-tables.mjs" \
          "$dir/plain-observe.wasm" "$dir/sampled-observe.wasm" "$dir/sampled-pair-observe.wasm"
      fi
    done
    printf '%s\n' "$(git rev-parse HEAD)" > "$arch-source-revision"
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$root/$arch-runner" corpora/utf-as/threshold/wago.go "$revision"
    ;;
  measure)
    inputs=${3:?JSON inputs}
    wiki=${4:?HTML inputs}
    results=${5:?results directory}
    export UTF_FIXED_ROOT="$root" UTF_FIXED_BASELINE=control UTF_FIXED_LATE=1 UTF_BENCH_SURROGATES=1
    sh corpora/utf-as/fixed-width/measure-two.sh "$arch" "$inputs" "$wiki" "$results" "$root/$arch-runner/wago" \
      plain sampled sampled-pair fused
    ;;
  *) exit 2 ;;
esac
