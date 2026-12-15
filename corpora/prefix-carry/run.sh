#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target}
action=${2:?build or measure}
root=build/prefix-carry
asc=node_modules/.bin/asc
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    mkdir -p "$root"
    for mode in 0 1; do
      AS_SIMD_PREFIX_CARRY="$mode" "$asc" transform/__tests__/prefix-carry-guards.ts --config none \
        --enable simd -O3 --transform ./transform -o "$root/guard-$mode.wasm"
    done
    cmp "$root/guard-0.wasm" "$root/guard-1.wasm"
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto default; do
        hand=0
        set -- --transform ./transform
        case "$profile" in plain) set -- ;; hand) hand=1 ;; esac
        set -- "AS_SIMD_TARGET=$arch" "AS_SIMD_ENGINE=$engine" "$asc" corpora/prefix-carry/index.ts \
          --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        case "$profile" in
          control|hand) env AS_SIMD_PREFIX_CARRY=0 "$@" ;;
          auto) env AS_SIMD_PREFIX_CARRY=1 "$@" ;;
          *) env -u AS_SIMD_PREFIX_CARRY "$@" ;;
        esac
      done
      if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
        echo "Expected the carry schedule to change $arch/$engine" >&2
        exit 1
      fi
      cmp "$dir/auto.wasm" "$dir/hand.wasm"
      if [ "$arch" = arm64 ]; then cmp "$dir/auto.wasm" "$dir/default.wasm"; fi
      node corpora/prefix-carry/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm" "$dir/default.wasm"
      node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/auto.wasm"
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago runner}
    results="$root/results/$arch"
    mkdir -p "$results"
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
      > "$results/host.json"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          dir="$root/$arch/$engine"
          for profile in plain control hand; do
            set -- "$dir/$profile.wasm" "$dir/auto.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 \
              > "$results/$arch-prefix-carry-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          "$revision" prefix-carry > "$results/$arch-prefix-carry-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
