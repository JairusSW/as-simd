#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, modules or measure}
arch=${2:?arm64 or x64}
schedule=${3:-end8pipe}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
case "$schedule" in end8pipe|pairs8m|default) ;; *) exit 2 ;; esac
engines="v8 jsc wago"
if [ "$schedule" = default ]; then
  test "$arch" = arm64
  engines=wago
  export AS_SIMD_PAIRED_JS_ENGINES=
fi
out="build/overlap-streams/$arch/$schedule"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build|modules)
    for engine in $engines; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        name=index
        overlap=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) name=hand; set -- ;;
          auto) overlap=1 ;;
        esac
        (
          export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
          export AS_SIMD_GROUPED_STORES="$schedule" AS_SIMD_GROUPED_FORWARD_OVERLAP="$overlap"
          if [ "$schedule" = default ]; then
            unset AS_SIMD_GROUPED_STORES
            if [ "$profile" = auto ]; then unset AS_SIMD_GROUPED_FORWARD_OVERLAP; fi
          fi
          node_modules/.bin/asc "corpora/overlap-streams/$name.ts" --config none --enable simd --exportRuntime \
            -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
        wasm-tools validate "$dir/$profile.wasm"
      done
      if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
        echo "$dir did not emit any new overlap checks" >&2
        exit 1
      fi
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      node corpora/overlap-streams/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$out/input.bin"
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    sh corpora/measure-paired-streams.sh "$out" overlap-streams "$revision" auto
    ;;
  *) exit 2 ;;
esac
