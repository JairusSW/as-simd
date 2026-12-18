#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

root=build/portable-native-indexed
source=corpora/word-indexed/native-locals.ts
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="cursor grouped"
action=${1:?build, runner, measure, or report}
case "$action" in
  build)
    asc=node_modules/.bin/asc
    mkdir -p "$root"
    cp "${2:?input fixture}" "$root/input.bin"
    unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_NATIVE_INDEXED_STREAMS AS_SIMD_PORTABLE_STREAMS
    AS_SIMD_NATIVE_INDEXED_STREAMS=0 "$asc" "$source" --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$root/control.wasm" -t "$root/control.wat"
    "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$root/plain.wasm"
    "$asc" corpora/word-indexed/native-hand.ts --config none --enable simd -O3 --exportRuntime -o "$root/hand.wasm"
    for profile in $profiles; do
      out="$root/$profile"
      mkdir -p "$out"
      for name in control plain hand; do
        ln -sf "../$name.wasm" "$out/$name.wasm"
      done
      ln -sf ../control.wat "$out/control.wat"
      grouped=0
      if [ "$profile" = grouped ]; then grouped=1; fi
      AS_SIMD_NATIVE_INDEXED_STREAMS=1 AS_SIMD_PORTABLE_STREAMS="$grouped" \
        "$asc" "$source" --config none --enable simd -O3 --exportRuntime --transform ./transform \
        -o "$out/auto.wasm" -t "$out/auto.wat"
      ln -sf auto.wasm "$out/default.wasm"
      ln -sf auto.wat "$out/default.wat"
      for arch in arm64 x64; do
        mkdir -p "$out/$arch"
        for engine in v8 jsc wago; do ln -sfn .. "$out/$arch/$engine"; done
      done
      node corpora/word-indexed/check.mjs "$out" native portable portable native-locals
    done
    for fixture in native-ranges native-bytes; do
      input=corpora/word-indexed/native-range-kernels.ts
      if [ "$fixture" = native-bytes ]; then input=corpora/word-indexed/native-byte-kernels.ts; fi
      "$asc" "$input" --config none --enable simd --runtime stub --initialMemory 8 --maximumMemory 8 \
        -O3 -o "$root/$fixture-plain.wasm"
      AS_SIMD_NATIVE_INDEXED_STREAMS=1 AS_SIMD_NATIVE_BYTE_STRIDE=1 \
        "$asc" "$input" --config none --enable simd --runtime stub --initialMemory 8 --maximumMemory 8 \
        --transform ./transform -O3 -o "$root/$fixture-auto.wasm" -t "$root/$fixture-auto.wat"
      node corpora/word-indexed/check-ranges.mjs "$root/$fixture-plain.wasm" "$root/$fixture-auto.wasm" "$fixture"
    done
    awk '
      /^ \(func / { guarded = $2 ~ /\/rangeGuardedDifference$/; shadowed = $2 ~ /\/rangeShadowedMagnitude$/ }
      guarded && /loop .*while-/ { rewrote = 1 }
      shadowed && /loop .*for-loop/ { retained = 1 }
      END { exit !(rewrote && retained) }
    ' "$root/native-ranges-auto.wat"
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go "$revision"
    GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/json-as/digit-runs/build-wago.sh \
      "$root/runner-amd64" corpora/stream-order/wago.go "$revision"
    ;;
  measure|report)
    host=${2:?architecture}
    if [ "$action" = measure ]; then runner=${3:?Wago runner path}; fi
    if [ "$action" = report ]; then
      case "${3:-}" in
        cursor|grouped) profiles=$3 ;;
        *) echo "choose cursor or grouped for the report" >&2; exit 2 ;;
      esac
    fi
    export AS_SIMD_INDEXED_NATIVE=1 AS_SIMD_COHORT_ROUND_BYTES=4194304
    for phase in 0 1; do
      export AS_SIMD_BUFFER_PHASE="$phase"
      for candidate in $profiles; do
        out="$root/$candidate"
        results="$out/$host-phase-$phase"
        if [ "$action" = report ]; then
          AS_SIMD_UNARY_MODULES="$out" node corpora/stream-cursors/report-tiles.mjs "$root/input.bin" "$results"
          continue
        fi
        mkdir -p "$results"
        for size in 65536 1048576; do
          for order in forward reverse; do
            for runtime in node bun; do
              for base in control plain hand; do
                profile=auto
                if [ "$base" != control ]; then profile="auto-$base"; fi
                if [ "$order" = forward ]; then set -- "$base" auto; else set -- auto "$base"; fi
                "$runtime" corpora/applications/run.mjs "$out/$1.wasm" "$out/$2.wasm" "$root/input.bin" "$size" \
                  "$AS_SIMD_COHORT_ROUND_BYTES" > "$results/$host-word-indexed-stream-$profile-$runtime-$order-$size.jsonl"
              done
            done
            AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$out" "$root/input.bin" "$order" "$revision" word-indexed-stream \
              > "$results/$host-word-indexed-stream-wago-$order-$size.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
