#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target}
action=${2:?build, verify-default, check or measure}
root=build/rectangular-swar
fixture=corpora/byte-windows
asc=node_modules/.bin/asc
round=4194304
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  check|measure) input=${3:?payload}; wago=${4:?Wago runner} ;;
esac
for engine in v8 jsc wago; do
  dir="$root/$arch-$engine"
  profiles="plain fallback control hand chain"
  if [ "$engine" != wago ]; then profiles="$profiles balanced"; fi
  case "$action" in
    build)
      mkdir -p "$dir"
      for profile in $profiles; do
        source="$fixture/rectangular-words.ts"
        set -- --disable simd --transform ./transform
        optimize=1 row=0
        case "$profile" in
          plain) set -- --enable simd ;;
          fallback) optimize=0 ;;
          hand)
            source="$fixture/rectangular-words-hand.ts"
            row=balanced
            if [ "$engine" = wago ]; then row=chain; set -- "$@" --use OUTLINE_COLUMN=1; fi
            ;;
          chain|balanced) row=$profile ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_WORD_ROW_WINDOWS="$row" \
          "$asc" "$source" --config none -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      cases=chain
      if [ "$engine" != wago ]; then cases="$cases balanced"; fi
      set -- "$dir/plain.wasm" "$dir/hand.wasm"
      for row in $cases; do
        awk '/^ \(func / {
          kernel = /\/rectangular-words\/(signedPeak|erode|dilate)5x5 /
          if (kernel) kernels++
        }
        kernel && /[[:space:]]call[[:space:]]/ { calls++ }
        kernel && /^[[:space:]]+loop / { loops++ }
        END { exit !(kernels == 3 && loops >= 6 && calls == 0) }' "$dir/$row.wat"
        set -- "$@" "$dir/$row.wasm"
      done
      node "$fixture/check-native.mjs" --rows-wide "$@"
      ;;
    verify-default)
      test "$arch" = arm64
      reference=balanced
      if [ "$engine" = wago ]; then reference=chain; fi
      env -u AS_SIMD_WORD_ROW_WINDOWS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$fixture/rectangular-words.ts" --config none --disable simd -O3 --exportRuntime \
          --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/$reference.wasm" "$dir/default.wasm"
      ;;
    check)
      if [ "$engine" = wago ]; then
        AS_SIMD_WINDOW_SUITE=rows-wide "$wago" "$dir" "$input" check "$revision" $profiles
      fi
      ;;
    measure)
      out="$root/results"
      mkdir -p "$out"
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
        > "$out/$arch-$engine-host.json"
      case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
      for size in 65536 1048576; do
        for order in forward reverse; do
          if [ "$engine" = wago ]; then
            AS_SIMD_WINDOW_SUITE=rows-wide AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round" \
              "$wago" "$dir" "$input" "$order" "$revision" $profiles > "$out/$arch-$engine-$order-$size.jsonl"
            continue
          fi
          for pair in plain:balanced fallback:balanced control:balanced hand:balanced balanced:chain; do
            base=${pair%:*} candidate=${pair#*:}
            if [ "$order" = forward ]; then set -- "$base" "$candidate"; else set -- "$candidate" "$base"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" "$round" \
              > "$out/$arch-$engine-$base-to-$candidate-$order-$size.jsonl"
          done
        done
      done
      ;;
    *) exit 2 ;;
  esac
done
