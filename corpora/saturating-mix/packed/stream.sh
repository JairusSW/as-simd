#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$1
action=$2
root=build/packed-saturation-stream
asc=node_modules/.bin/asc
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
suite=packed-saturation-stream
profiles="plain predicted control pair quad carry always"
comparisons="plain predicted pair quad carry always"
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = adaptive ]; then
  root="$root-adaptive"
  suite=packed-saturation-adaptive
  profiles="plain control adaptive"
  comparisons="plain adaptive plain-adaptive"
fi
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = indexed ]; then
  root="$root-indexed"
  suite=packed-saturation-adaptive
  profiles="plain control adaptive"
  comparisons="plain adaptive plain-adaptive"
fi
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = indexed-x64 ]; then
  root="$root-indexed-x64"
  suite=packed-saturation-indexed-x64
  profiles="plain control ordered bound staged"
  comparisons="plain ordered bound staged"
  export AS_SIMD_BUFFER_PHASE="${AS_SIMD_SAT_PHASE:-0}"
fi
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = native-indexed ]; then
  root="$root-native-indexed"
  suite=packed-saturation-native-indexed
  profiles="plain control cursor compact staged pipeline default"
  comparisons="plain cursor compact staged pipeline"
  export AS_SIMD_BUFFER_PHASE="${AS_SIMD_SAT_PHASE:-0}"
fi
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = units ]; then
  root="$root-units"
  suite=packed-saturation-units
  profiles="plain control vector bound hybrid wago-adaptive"
  comparisons="plain vector bound hybrid"
fi
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = mantissa ]; then
  root="$root-mantissa"
  suite=packed-saturation-mantissa
  profiles="plain control bound hybrid mantissa"
  comparisons="plain bound hybrid mantissa"
  export AS_SIMD_BUFFER_PHASE="${AS_SIMD_SAT_PHASE:-0}"
fi
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = split ]; then
  root="$root-split"
  suite=packed-saturation-split
  comparisons="plain split-word split-staged split-pair split-wide"
  profiles="control $comparisons"
  export AS_SIMD_BUFFER_PHASE="${AS_SIMD_SAT_PHASE:-0}"
fi
if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = multiply-mask ]; then
  root="$root-multiply-mask"
  suite=packed-saturation-multiply-mask
  comparisons="plain bound multiply-mask multiply-mask-wide multiply-mask-word"
  profiles="control $comparisons"
  export AS_SIMD_BUFFER_PHASE="${AS_SIMD_SAT_PHASE:-0}"
fi

case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$root/$arch-$engine"
      mkdir -p "$out"
      for profile in $profiles; do
        set -- --disable simd --transform ./transform
        entry=plain
        packed=0
        schedule=0
        case "$profile" in
          plain) set -- --enable simd ;;
          predicted) set -- --disable simd; entry=index; packed=3 ;;
          control) if [ "$suite" != packed-saturation-stream ]; then schedule=current; fi ;;
          wago-adaptive) if [ "$engine" = wago ]; then schedule=default; else schedule=$profile; fi ;;
          *) schedule=$profile ;;
        esac
        if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = indexed ] || [ "$suite" = packed-saturation-indexed-x64 ]; then
          entry=indexed
          schedule=0
        fi
        if [ "$suite" = packed-saturation-native-indexed ]; then
          entry=indexed
          schedule=0
          set -- --enable simd --transform ./transform
          if [ "$profile" = plain ]; then set -- --enable simd; fi
        fi
        (
          if [ "$suite" = packed-saturation-native-indexed ]; then
            unset AS_SIMD_NATIVE_INDEXED_STREAMS AS_SIMD_NATIVE_INDEXED_SATURATION AS_SIMD_GROUPED_STORES AS_SIMD_ORDERED_COMPACT
            case "$profile" in
              control) export AS_SIMD_NATIVE_INDEXED_SATURATION=0 ;;
              cursor|compact|staged|pipeline) export AS_SIMD_NATIVE_INDEXED_STREAMS=saturation ;;
            esac
            case "$profile" in
              compact) export AS_SIMD_GROUPED_STORES=ordered4 AS_SIMD_ORDERED_COMPACT=1 ;;
              staged) export AS_SIMD_GROUPED_STORES=loads4r ;;
              pipeline) export AS_SIMD_GROUPED_STORES=pipeline4c ;;
            esac
          elif [ "$entry" = indexed ]; then
            unset AS_SIMD_WORD_SAT_STREAM AS_SIMD_WORD_SAT_ADAPTIVE
            export AS_SIMD_WORD_INDEXED_SATURATION=0
            if [ "$profile" = adaptive ]; then export AS_SIMD_WORD_INDEXED_SATURATION=1; fi
            case "$profile" in
              ordered|bound|staged) export AS_SIMD_WORD_INDEXED_SATURATION="$profile" ;;
            esac
          elif [ "$schedule" = current ] || [ "$schedule" = default ]; then
            unset AS_SIMD_WORD_SAT_STREAM
            if [ "$suite" = packed-saturation-adaptive ]; then export AS_SIMD_WORD_SAT_ADAPTIVE=0; fi
            if [ "$suite" = packed-saturation-multiply-mask ]; then export AS_SIMD_WORD_SAT_MULTIPLY_MASK=0; fi
            if [ "$suite" = packed-saturation-units ] && [ "$engine" = wago ]; then
              if [ "$schedule" = current ]; then export AS_SIMD_WORD_SAT_ADAPTIVE=0; else unset AS_SIMD_WORD_SAT_ADAPTIVE; fi
            fi
          else export AS_SIMD_WORD_SAT_STREAM="$schedule"; fi
          export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
          if [ "$suite" != packed-saturation-native-indexed ]; then
            set -- "$@" --use "PACKED_MODE=$packed"
          fi
          "$asc" "corpora/saturating-mix/packed/$entry.ts" --config none "$@" -O3 --exportRuntime \
            -o "$out/$profile.wasm" -t "$out/$profile.wat"
          if { [ "$suite" = packed-saturation-indexed-x64 ] || [ "$suite" = packed-saturation-native-indexed ]; } &&
              [ "$profile" != control ]; then
            "$asc" corpora/saturating-mix/packed/indexed-range.ts --config none "$@" -O3 \
              -o "$out/range-$profile.wasm"
          fi
        )
        if [ "$suite" = packed-saturation-native-indexed ]; then
          wasm-tools validate "$out/$profile.wasm"
        elif [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
        fi
        if [ "$schedule" != 0 ] && { [ "$schedule" != current ] ||
            { [ "$suite" != packed-saturation-mantissa ] && [ "$suite" != packed-saturation-split ] &&
              [ "$suite" != packed-saturation-multiply-mask ]; }; }; then
          rg -q '__as_simd_wordsSatStream[0-9]+' "$out/$profile.wat"
        fi
        if [ "$profile" = mantissa ]; then
          rg -q 'f64\.add' "$out/$profile.wat"
          rg -q 'f64\.sub' "$out/$profile.wat"
          rg -q 'i64\.reinterpret_f64' "$out/$profile.wat"
          if rg -q 'f64\.convert_i64|i64\.trunc_f64' "$out/$profile.wat"; then
            echo "The mantissa schedule should use bitcasts instead of integer to float conversions" >&2
            exit 1
          fi
        fi
      done
      if [ "${AS_SIMD_SAT_EXPERIMENT:-}" = indexed ]; then
        if [ "$arch" = arm64 ]; then
          node corpora/saturating-mix/packed/check-schedule.mjs "$out" indexed
          (
            unset AS_SIMD_WORD_INDEXED_SATURATION AS_SIMD_WORD_SAT_STREAM AS_SIMD_WORD_SAT_ADAPTIVE
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              "$asc" corpora/saturating-mix/packed/indexed.ts --config none --disable simd --transform ./transform \
                -O3 --exportRuntime --use PACKED_MODE=0 -o "$out/default.wasm"
          )
          cmp "$out/adaptive.wasm" "$out/default.wasm"
        fi
      elif [ "$suite" = packed-saturation-adaptive ] && [ "$arch" = arm64 ]; then
        (
          unset AS_SIMD_WORD_SAT_STREAM AS_SIMD_WORD_SAT_ADAPTIVE
          if [ "$engine" = wago ]; then export AS_SIMD_WORD_SAT_ADAPTIVE=0; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            "$asc" corpora/saturating-mix/packed/plain.ts --config none --disable simd --transform ./transform -O3 \
              --exportRuntime --use PACKED_MODE=0 -o "$out/default.wasm"
        )
        selected=adaptive
        if [ "$engine" = wago ]; then selected=control; fi
        cmp "$out/$selected.wasm" "$out/default.wasm"
      fi
      set --
      for profile in $profiles; do
        if [ "$profile" != plain ]; then set -- "$@" "$profile"; fi
      done
      node corpora/saturating-mix/packed/check.mjs "$out" --stream "$@"
      set -- "$out/plain.wasm"
      for profile in $profiles; do
        if [ "$profile" != plain ] && [ "$profile" != predicted ]; then set -- "$@" "$out/$profile.wasm"; fi
      done
      node corpora/stream-order/traps.mjs --large-groups "$@"
      if [ "$suite" = packed-saturation-indexed-x64 ]; then
        node corpora/saturating-mix/packed/check-schedule.mjs "$out" indexed ordered bound staged
        node corpora/saturating-mix/packed/check-indexed-range.mjs \
          "$out/range-plain.wasm" "$out/range-ordered.wasm" "$out/range-bound.wasm" "$out/range-staged.wasm"
      fi
      if [ "$suite" = packed-saturation-native-indexed ]; then
        if cmp -s "$out/control.wasm" "$out/cursor.wasm"; then
          echo "The saturation cursor profile did not change the $arch/$engine control" >&2
          exit 1
        fi
        if [ "$engine" != wago ]; then
          cmp "$out/control.wasm" "$out/default.wasm"
        elif [ "$arch" = x64 ]; then
          cmp "$out/cursor.wasm" "$out/default.wasm"
          cmp "$out/range-cursor.wasm" "$out/range-default.wasm"
        else
          node corpora/saturating-mix/packed/check-schedule.mjs "$out" native-indexed
        fi
        node corpora/saturating-mix/packed/check-indexed-range.mjs \
          "$out/range-plain.wasm" "$out/range-cursor.wasm" "$out/range-compact.wasm" \
          "$out/range-staged.wasm" "$out/range-pipeline.wasm" "$out/range-default.wasm"
        node corpora/saturating-mix/packed/check-indexed-range.mjs --full-memory \
          "$out/range-plain.wasm" "$out/range-cursor.wasm" "$out/range-compact.wasm" \
          "$out/range-staged.wasm" "$out/range-pipeline.wasm" "$out/range-default.wasm"
      fi
    done
    node corpora/saturating-mix/packed/pcm.mjs "$root/pcm"
    ;;
  verify)
    [ "$suite" = packed-saturation-multiply-mask ]
    unset AS_SIMD_WORD_SAT_STREAM AS_SIMD_WORD_SAT_MULTIPLY_MASK
    for engine in v8 jsc wago; do
      out="$root/$arch-$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" corpora/saturating-mix/packed/plain.ts --config none --disable simd --transform ./transform \
        -O3 --exportRuntime --use PACKED_MODE=0 -o "$out/default.wasm" -t "$out/default.wat"
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/default.wasm"
      case "$arch-$engine" in
        x64-jsc) cmp "$out/multiply-mask-word.wasm" "$out/default.wasm" ;;
        x64-v8) node corpora/saturating-mix/packed/check-schedule.mjs "$out" multiply-mask-word ;;
        *) cmp "$out/control.wasm" "$out/default.wasm" ;;
      esac
      node corpora/saturating-mix/packed/check.mjs "$out" --stream default
      node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/default.wasm"
    done
    ;;
  check|measure)
    runner=${3:?Wago runner}
    results="$root"
    if [ "$suite" = packed-saturation-multiply-mask ]; then
      results="$root/capture-$arch/phase-$AS_SIMD_BUFFER_PHASE"
    fi
    for size in 65536 1048576; do
      out="$results/results-$size"
      if [ "$action" = measure ]; then mkdir -p "$out"; fi
      for stem in tone loud noise; do
        input="$root/pcm/$stem.pcm"
        if [ "$action" = check ]; then
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch-wago" "$input" check "$revision" "$suite"
          continue
        fi
        for order in forward reverse; do
          for runtime in node bun; do
            engine=v8
            binary=${AS_SIMD_NODE:-node}
            if [ "$runtime" = bun ]; then
              engine=jsc
              binary=${AS_SIMD_BUN:-bun}
            fi
            dir="$root/$arch-$engine"
            for mode in $comparisons; do
              case "$mode" in
                plain-adaptive) base=plain; candidate=adaptive ;;
                *) base=control; candidate=$mode ;;
              esac
              if [ "$order" = forward ]; then set -- "$base" "$candidate"; else set -- "$candidate" "$base"; fi
              "$binary" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
                > "$out/$runtime-$mode-$stem-$order.jsonl"
            done
          done
          if [ "$suite" = packed-saturation-adaptive ]; then
            node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
              > "$out/wago-$stem-$order-host.json"
          fi
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch-wago" "$input" "$order" "$revision" "$suite" \
            > "$out/wago-$stem-$order.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
