#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target}
action=${2:?build or measure}
suite=${AS_SIMD_LANE_MEMORY_SUITE:-lane-memory}
root=build/$suite
fixture=corpora/channel-shuffle
asc=node_modules/.bin/asc
case "$suite" in
  lane-memory) profiles="plain direct control hand auto default"; comparisons="plain direct control hand" ;;
  lane-shuffle-share) profiles="plain control hand shared auto default"; comparisons="plain control hand shared" ;;
  *) exit 2 ;;
esac
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$root/$arch/$engine"
      mkdir -p "$out"
      for profile in $profiles; do
        source="$fixture/lane-memory.ts"
        optimize=1
        set -- --disable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          hand) source="$fixture/lane-memory-hand.ts"; set -- --disable simd ;;
          direct) optimize=0 ;;
        esac
        set -- "AS_SIMD_TARGET=$arch" "AS_SIMD_ENGINE=$engine" "AS_SIMD_OPTIMIZE=$optimize" \
          "$asc" "$source" --config none -O3 --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
        if [ "$suite" = lane-shuffle-share ]; then
          case "$profile" in
            control) env AS_SIMD_WORD_SHUFFLE_SHARE=0 "$@" ;;
            shared) env AS_SIMD_WORD_SHUFFLE_SHARE=share "$@" ;;
            auto) env AS_SIMD_WORD_SHUFFLE_SHARE=1 "$@" ;;
            default) env -u AS_SIMD_WORD_SHUFFLE_SHARE "$@" ;;
            *) env "$@" ;;
          esac
        else
          case "$profile" in
            control) env AS_SIMD_WORD_SHUFFLE_SHARE=0 AS_SIMD_WORD_LANE_MEMORY=0 "$@" ;;
            auto) env AS_SIMD_WORD_SHUFFLE_SHARE=0 AS_SIMD_WORD_LANE_MEMORY=1 "$@" ;;
            *) env -u AS_SIMD_WORD_LANE_MEMORY AS_SIMD_WORD_SHUFFLE_SHARE=0 "$@" ;;
          esac
        fi
        if [ "$profile" != plain ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"; fi
      done
      selected=auto
      if [ "$suite" = lane-shuffle-share ] && { [ "$arch" != arm64 ] || [ "$engine" = wago ]; }; then selected=control; fi
      cmp "$out/$selected.wasm" "$out/default.wasm"
      awk '/^ \(func / { k = /lane-memory\/(rgbxToRgb|rgbToRgbx) /; if (k) count++ }
        k && /[[:space:]]call[[:space:]]/ { calls++ }
        END { exit !(count == 2 && calls == 0) }' "$out/auto.wat"
      node corpora/byte-windows/check-native.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/auto.wasm"
      if [ "$suite" = lane-shuffle-share ]; then
        node corpora/byte-windows/check-native.mjs "$out/plain.wasm" "$out/shared.wasm" "$out/default.wasm"
      fi
    done
    test=transform/__tests__/lane-memory-fixture.ts
    "$asc" "$test" --config none -O3 --enable simd -o "$root/lanes-native.wasm"
    share=0
    if [ "$suite" = lane-shuffle-share ]; then share=1; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_SHUFFLE_SHARE="$share" "$asc" "$test" --config none -O3 --disable simd \
      --transform ./transform -o "$root/lanes-words.wasm"
    node corpora/byte-windows/check-native.mjs "$root/lanes-native.wasm" "$root/lanes-words.wasm"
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
          for profile in $comparisons; do
            set -- "$dir/$profile.wasm" "$dir/auto.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
