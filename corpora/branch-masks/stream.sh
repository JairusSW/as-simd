#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?target architecture}
action=${2:?build or measure}
suite=word-predicate-maps
fixture=stream
if [ "${AS_SIMD_DELTA_CORPUS:-0}" = 1 ]; then
  suite=word-positive-deltas
  fixture=delta
fi
profiles="plain polyfill control auto native-control native hand"
pairs="plain:auto polyfill:auto control:auto plain:native native-control:native hand:native"
if [ "${AS_SIMD_CHANNEL_BIAS_CORPUS:-0}" = 1 ] || [ "${AS_SIMD_CHANNEL_THRESHOLD_CORPUS:-0}" = 1 ]; then
  if [ "${AS_SIMD_CHANNEL_THRESHOLD_CORPUS:-0}" = 1 ]; then fixture=channel-threshold; else fixture=channel-bias; fi
  suite=$fixture
  profiles="plain native-control native hand"
  pairs="plain:native native-control:native hand:native"
fi
if [ "${AS_SIMD_CHANNEL_LABEL_CORPUS:-0}" = 1 ]; then
  suite=channel-label
  fixture=$suite
  profiles="plain polyfill control auto native hand"
  pairs="plain:native hand:native plain:auto polyfill:auto control:auto"
fi
if [ "${AS_SIMD_SHIPPED_COMPARE:-0}" = 1 ]; then
  suite="$suite-shipped"
  profiles="plain shipped auto"
  pairs="shipped:auto plain:auto"
fi
if [ "${AS_SIMD_CHANNEL_DEFAULT_CAPTURE:-0}" = 1 ]; then
  test "$fixture" = channel-bias
  suite=channel-bias-default
fi
root="build/$suite/$arch"
source="corpora/branch-masks/$fixture.ts"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        entry="$source"
        feature=--disable
        optimize=1
        select=0
        average=0
        set -- --transform ./transform
        case "$profile" in
          plain) feature=--enable; set -- ;;
          polyfill) optimize=0 ;;
          auto) select=1 ;;
          native-control) feature=--enable ;;
          native) feature=--enable; average=1 ;;
          hand) feature=--enable; entry="corpora/branch-masks/$fixture-hand.ts"; set -- ;;
        esac
        delta=0
        bias=0
        thresholds=0
        if [ "$fixture" = delta ]; then
          case "$profile" in control) select=1 ;; auto|native) delta=1 ;; esac
        elif [ "$fixture" = channel-bias ] || [ "$fixture" = channel-threshold ]; then
          case "$profile" in
            native-control)
              if [ "${AS_SIMD_CHANNEL_DEFAULT_CAPTURE:-0}" != 1 ]; then bias=control; fi
              ;;
            native)
              if [ "$fixture" = channel-threshold ]; then thresholds=1
              elif [ "${AS_SIMD_CHANNEL_DEFAULT_CAPTURE:-0}" = 1 ]; then bias=measured
              else bias=1
              fi
              ;;
            hand) entry="$source"; set -- --use HAND_CHANNEL_BIAS=1 "$@" ;;
          esac
        elif [ "$fixture" = channel-label ]; then
          select=0
          case "$profile" in
            auto|native) thresholds=1 ;;
            hand) entry="$source"; set -- --use HAND_CHANNEL_LABEL=1 "$@" ;;
          esac
        fi
        if [ "$profile" = shipped ]; then
          set -- env -u AS_SIMD_OPTIMIZE -u AS_SIMD_WORD_PREDICATE_STREAM -u AS_SIMD_MASKED_AVERAGE \
            -u AS_SIMD_POSITIVE_DELTA AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc "$entry" --config none -O3 "$feature" simd --exportRuntime "$@"
        else
          set -- env AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_WORD_PREDICATE_STREAM="$select" \
            AS_SIMD_MASKED_AVERAGE="$average" AS_SIMD_POSITIVE_DELTA="$delta" AS_SIMD_CHANNEL_BIAS="$bias" \
            AS_SIMD_CHANNEL_THRESHOLDS="$thresholds" \
            node_modules/.bin/asc "$entry" --config none -O3 "$feature" simd --exportRuntime "$@"
        fi
        "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$feature" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      if [ "$fixture" = channel-bias ] || [ "$fixture" = channel-threshold ]; then
        node corpora/branch-masks/channel-bias-check.mjs "$dir" "$fixture" "$suite"
        node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/native.wasm" "$dir/hand.wasm"
        continue
      fi
      if [ "$fixture" = channel-label ]; then
        node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/native.wasm" "$dir/hand.wasm"
        continue
      fi
      if [ "${AS_SIMD_SHIPPED_COMPARE:-0}" = 1 ]; then
        node corpora/check.mjs "$dir/plain.wasm" "$dir/shipped.wasm" "$dir/auto.wasm"
        node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/shipped.wasm" "$dir/auto.wasm"
        if [ "$fixture" = delta ]; then
          node corpora/branch-masks/delta-check.mjs "$dir/plain.wasm" "$dir/shipped.wasm" "$dir/auto.wasm"
        fi
        continue
      fi
      node corpora/check.mjs "$dir/plain.wasm" "$dir/polyfill.wasm" "$dir/control.wasm" "$dir/auto.wasm" \
        "$dir/native-control.wasm" "$dir/native.wasm" "$dir/hand.wasm"
      node corpora/stream-order/traps.mjs --large-groups \
        "$dir/plain.wasm" "$dir/auto.wasm" "$dir/native.wasm"
      if ! rg -q 'MultiWordStream' "$dir/auto.wat" || cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
        echo "No packed predicate loops generated for $engine" >&2
        exit 1
      fi
      if cmp -s "$dir/native-control.wasm" "$dir/native.wasm"; then
        echo "No native fusion for $engine/$fixture" >&2
        exit 1
      fi
      if [ "$fixture" = delta ]; then
        node corpora/branch-masks/delta-check.mjs "$dir/plain.wasm" "$dir/auto.wasm" "$dir/native.wasm" "$dir/hand.wasm"
      fi
    done
    ;;
  verify-default)
    for engine in v8 jsc wago; do
      dir="$root/$engine"
      for feature in disable enable; do
        env -u AS_SIMD_WORD_PREDICATE_STREAM -u AS_SIMD_MASKED_AVERAGE -u AS_SIMD_POSITIVE_DELTA \
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$source" --config none -O3 "--$feature" simd --exportRuntime \
          --transform ./transform -o "$dir/default-$feature.wasm" -t "$dir/default-$feature.wat"
      done
      node corpora/stream-order/traps.mjs --large-groups \
        "$dir/plain.wasm" "$dir/default-disable.wasm" "$dir/default-enable.wasm"
      if [ "$fixture" = delta ] && [ "$arch" = x64 ] && [ "$engine" = jsc ]; then
        env -u AS_SIMD_WORD_PREDICATE_STREAM AS_SIMD_POSITIVE_DELTA=0 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$source" --config none -O3 --disable simd --exportRuntime \
          --transform ./transform -o "$dir/baseline-disable.wasm"
      fi
      node corpora/branch-masks/stream-default.mjs "$arch" "$engine" "$dir" "$fixture"
    done
    ;;
  measure)
    input=${3:?input path}
    wago=${4:?Wago runner}
    for phase in 0 1; do
      export AS_SIMD_BUFFER_PHASE="$phase"
      out="$root/results-$phase"
      mkdir -p "$out"
      for size in 65536 1048576; do
        for order in forward reverse; do
          for runtime in node bun; do
            case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
            dir="$root/$engine"
            for pair in $pairs; do
              baseline=${pair%:*}
              candidate=${pair#*:}
              if [ "$order" = forward ]; then set -- "$baseline" "$candidate"; else set -- "$candidate" "$baseline"; fi
              "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
                > "$out/$engine-$baseline-$candidate-$order-$size.jsonl"
            done
          done
          driver_suite=$suite
          if [ "$suite" = channel-bias-default ]; then driver_suite=channel-bias; fi
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" "$revision" "$driver_suite" \
            > "$out/wago-$order-$size.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
