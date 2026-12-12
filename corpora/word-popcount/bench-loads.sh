#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=${AS_SIMD_BITMAP_SUITE:-word-popcount-loads}
case "$suite" in
  word-popcount-loads) profiles="plain prior control hand auto"; candidates="plain prior hand auto" ;;
  word-popcount-shuffle) profiles="plain control hand auto shuffle"; candidates="plain hand auto shuffle" ;;
  bitmap-map-count) profiles="plain control hand fused auto"; candidates="plain hand fused auto" ;;
  bitmap-map-count-byte) profiles="plain control hand auto short"; candidates="plain hand auto short" ;;
  bitmap-map-count-word) profiles="plain direct control scalar hand auto"; candidates="plain direct scalar hand auto" ;;
  word-map-scratch) profiles="auto private"; candidates="private" ;;
  word-grouped-popcount) profiles="plain direct control hand auto"; candidates="plain direct hand auto" ;;
  word-wide-popcount|word-wide-popcount-schedule) profiles="plain control hand auto"; candidates="plain hand auto" ;;
  *) exit 2 ;;
esac
directory="build/$suite/$arch"
wide=0
case "$suite" in word-wide-popcount*) wide=1 ;; esac
case "$action" in
  build)
    for engine in v8 jsc wago; do
      if [ "$suite-$engine" = word-map-scratch-jsc ]; then continue; fi
      out="$directory/$engine"
      mkdir -p "$out"
      for profile in $profiles; do
        source=corpora/word-popcount/simd.ts
        shape=0; population=0; reduction=; word=0; scratch=; extra_reductions=; byte_population=0; short_population=0
        lane_popcount=1; horizontal=0
        set -- --enable simd --transform ./transform
        grouped=0
        early=0
        if [ "$suite" = word-popcount-shuffle ]; then
          shape=
          if [ "$arch" = arm64 ]; then lane_popcount=0; fi
          case "$profile" in
            plain) set -- --enable simd ;;
            hand) source=corpora/word-popcount/hand-simd-horizontal.ts; set -- --enable simd ;;
            auto) horizontal=swizzle ;;
            shuffle) horizontal=shuffle ;;
          esac
        elif [ "$wide" = 1 ]; then
          scratch=AS_SIMD_WORD_SCRATCH=private
          set -- --disable simd --transform ./transform --exportRuntime
          case "$profile" in
            plain) set -- --enable simd --exportRuntime ;;
            hand)
              source=corpora/word-popcount/hand-lanes.ts
              set -- --disable simd --exportRuntime
              ;;
            auto) grouped=1 ;;
          esac
          if [ "$suite" = word-wide-popcount-schedule ]; then
            case "$profile" in
              control) grouped=1 ;;
              auto) early=1 ;;
            esac
          fi
        elif [ "$suite" = word-grouped-popcount ]; then
          source=corpora/word-popcount/grouped.ts
          scratch=AS_SIMD_WORD_SCRATCH=private
          set -- --disable simd --transform ./transform --exportRuntime
          case "$profile" in
            plain) set -- --enable simd --exportRuntime ;;
            direct) reduction=AS_SIMD_OPTIMIZE=0 ;;
            hand)
              source=corpora/word-popcount/grouped-hand.ts
              set -- --disable simd --exportRuntime
              ;;
            control) grouped=split ;;
            auto) grouped=1 ;;
          esac
        elif [ "$suite" = word-map-scratch ]; then
          source=corpora/word-popcount/map.ts
          word=1; scratch=AS_SIMD_WORD_SCRATCH=0
          if [ "$profile" = private ]; then scratch=AS_SIMD_WORD_SCRATCH=private; fi
          set -- --disable simd --transform ./transform
        elif [ "$suite" = bitmap-map-count-word ]; then
          source=corpora/word-popcount/map.ts
          set -- --disable simd --transform ./transform
          case "$profile" in
            plain) set -- --enable simd ;;
            direct) reduction=AS_SIMD_OPTIMIZE=0 ;;
            scalar|hand)
              source=corpora/word-popcount/map-word-hand.ts
              fused=0
              if [ "$profile" = hand ]; then fused=1; fi
              set -- --disable simd --use FUSED="$fused"
              ;;
            auto) word=1; scratch=AS_SIMD_WORD_SCRATCH=0 ;;
          esac
        elif [ "$suite" = bitmap-map-count-byte ]; then
          source=corpora/word-popcount/map.ts
          if [ "$arch" = x64 ]; then extra_reductions=AS_SIMD_MAP_EXTRA_REDUCTIONS=batch; fi
          case "$profile" in
            plain) set -- --enable simd ;;
            hand) source=corpora/word-popcount/map-hand.ts; set -- --enable simd ;;
            control|auto|short) population=1; reduction=AS_SIMD_MAP_REDUCTION=4 ;;
          esac
          case "$profile" in auto|short) byte_population=1 ;; esac
          if [ "$profile" = short ]; then short_population=1; fi
        elif [ "$suite" = bitmap-map-count ]; then
          source=corpora/word-popcount/map.ts
          case "$profile" in
            plain) set -- --enable simd ;;
            hand) source=corpora/word-popcount/map-hand.ts; set -- --enable simd ;;
            fused) population=1; reduction=AS_SIMD_MAP_REDUCTION=1 ;;
            auto)
              population=1
              if [ "$arch" = x64 ]; then reduction=AS_SIMD_MAP_REDUCTION=4; fi
              ;;
          esac
        else
          case "$profile" in
            plain) set -- --enable simd ;;
            control) shape=expose ;;
            hand) source=corpora/word-popcount/hand-lanes.ts; set -- --disable simd ;;
            auto) shape=1 ;;
          esac
        fi
        if [ "$engine" = wago ] || [ "$suite" = bitmap-map-count-word ] || [ "$suite" = word-map-scratch ]; then
          set -- "$@" --exportRuntime
        fi
        env ${reduction:+$reduction} ${scratch:+$scratch} ${extra_reductions:+$extra_reductions} \
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_LANE_POPCOUNT="$lane_popcount" \
          AS_SIMD_LANE_POPCOUNT_HORIZONTAL="$horizontal" \
          AS_SIMD_MAP_BIT_COUNTS="$population" \
          AS_SIMD_MAP_BYTE_POPCOUNT="$byte_population" AS_SIMD_MAP_SHORT_POPCOUNT="$short_population" \
          AS_SIMD_WORD_MAP_BIT_COUNTS="$word" \
          AS_SIMD_WORD_PAIRWISE_POPCOUNT="$grouped" \
          AS_SIMD_POPCOUNT_STORES=1 ${shape:+AS_SIMD_POPCOUNT_LOADS=$shape} AS_SIMD_EARLY_BIT_COUNTS="$early" \
          node_modules/.bin/asc "$source" --config none -O3 "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      if [ "$suite" = word-popcount-shuffle ]; then
        test "$(rg -c '^ *i8x16.swizzle' "$out/auto.wat")" -ge 3
        if [ "$arch" = arm64 ]; then
          (
            unset AS_SIMD_LANE_POPCOUNT AS_SIMD_LANE_POPCOUNT_HORIZONTAL AS_SIMD_POPCOUNT_LOADS
            set -- --config none --enable simd -O3 --transform ./transform
            if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              node_modules/.bin/asc corpora/word-popcount/simd.ts "$@" -o "$out/selected.wasm"
          )
          selected=control
          case "$engine" in jsc) selected=shuffle ;; wago) selected=auto ;; esac
          cmp "$out/$selected.wasm" "$out/selected.wasm"
        fi
        node corpora/word-popcount/check.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm "$out"/shuffle.wasm
        node corpora/alu-mix/check-stores.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm "$out"/shuffle.wasm
        continue
      fi
      if [ "$suite" = bitmap-map-count-byte ]; then
        test "$(rg -c '^ *loop .*as-simd-fused-reduction-batch-counts$' "$out/auto.wat")" -eq 3
        if cmp -s "$out/control.wasm" "$out/auto.wasm" || cmp -s "$out/short.wasm" "$out/auto.wasm"; then
          echo "Expected distinct bitmap count schedules for $arch/$engine" >&2
          exit 1
        fi
        if [ "$arch-$engine" = arm64-wago ]; then
          (
            unset AS_SIMD_MAP_BIT_COUNTS AS_SIMD_MAP_REDUCTION AS_SIMD_MAP_BYTE_POPCOUNT AS_SIMD_MAP_SHORT_POPCOUNT
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              node_modules/.bin/asc corpora/word-popcount/map.ts --config none -O3 --enable simd \
                --exportRuntime --transform ./transform -o "$out/selected.wasm"
          )
          cmp "$out/auto.wasm" "$out/selected.wasm"
        fi
        node corpora/word-popcount/check-map.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm "$out"/short.wasm
        continue
      fi
      if [ "$suite" = bitmap-map-count ]; then
        test "$(rg -c '^ *loop .*as-simd-fused-reduction$' "$out/auto.wat")" -eq 3
        if rg -q 'as-simd-fused-reduction' "$out/control.wat"; then exit 1; fi
        if [ "$arch" = arm64 ]; then
          test "$(rg -c '^ *loop .*as-simd-fused-reduction-batch-counts$' "$out/auto.wat")" -eq 3
        fi
        (
          unset AS_SIMD_MAP_BIT_COUNTS AS_SIMD_MAP_REDUCTION
          set -- --config none --enable simd -O3 --transform ./transform
          if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MAP_BYTE_POPCOUNT=0 \
            node_modules/.bin/asc corpora/word-popcount/map.ts "$@" -o "$out/default.wasm"
        )
        default=auto
        if [ "$arch" = x64 ] && [ "$engine" != wago ]; then default=fused; fi
        cmp "$out/$default.wasm" "$out/default.wasm"
        node corpora/word-popcount/check-map.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/fused.wasm "$out"/auto.wasm
        continue
      fi
      if [ "$suite" = bitmap-map-count-word ]; then
        test "$(rg -c '^ *i64.popcnt' "$out/auto.wat")" -gt "$(rg -c '^ *i64.popcnt' "$out/control.wat")"
        wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
        node corpora/word-popcount/check-map.mjs --allocated "$out"/plain.wasm "$out"/direct.wasm \
          "$out"/control.wasm "$out"/scalar.wasm "$out"/hand.wasm "$out"/auto.wasm
        if [ "$arch" = arm64 ]; then
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_MAP_BIT_COUNTS=1 AS_SIMD_WORD_SCRATCH=private \
            node_modules/.bin/asc corpora/word-popcount/map.ts --config none --disable simd -O3 --exportRuntime \
              --transform ./transform -o "$out/private.wasm"
          (
            unset AS_SIMD_WORD_MAP_BIT_COUNTS AS_SIMD_WORD_SCRATCH
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              node_modules/.bin/asc corpora/word-popcount/map.ts --config none --disable simd -O3 --exportRuntime \
                --transform ./transform -o "$out/default.wasm"
          )
          cmp "$out/private.wasm" "$out/default.wasm"
          node corpora/word-popcount/check-map.mjs --allocated "$out"/plain.wasm "$out"/default.wasm
        fi
        continue
      fi
      if [ "$suite" = word-map-scratch ]; then
        node corpora/word-popcount/check-map.mjs --allocated "$out"/auto.wasm "$out"/private.wasm
        continue
      fi
      if [ "$suite" = word-grouped-popcount ]; then
        test "$(rg -c '^ *i32.popcnt' "$out/auto.wat")" -eq 12
        awk '
          /^ \(func / { kernel = /\$corpora\/word-popcount\/grouped\// }
          kernel && /call .*__new/ { exit 1 }
        ' "$out/control.wat" "$out/auto.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
        node corpora/word-popcount/check-grouped.mjs "$out"/plain.wasm "$out"/direct.wasm "$out"/control.wasm \
          "$out"/hand.wasm "$out"/auto.wasm
        (
          unset AS_SIMD_WORD_PAIRWISE_POPCOUNT AS_SIMD_WORD_SCRATCH
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc corpora/word-popcount/grouped.ts --config none -O3 --disable simd --exportRuntime \
              --transform ./transform -o "$out/default.wasm"
        )
        cmp "$out/auto.wasm" "$out/default.wasm"
        continue
      fi
      if [ "$wide" = 1 ]; then
        test "$(rg -c '^ *i64.popcnt' "$out/auto.wat")" -eq 6
        awk '
          /^ \(func / { kernel = /\$corpora\/word-popcount\/simd\// }
          kernel && /call .*__new/ { exit 1 }
        ' "$out/auto.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
        node corpora/word-popcount/check-grouped.mjs --wide "$out"/plain.wasm "$out"/control.wasm \
          "$out"/hand.wasm "$out"/auto.wasm
        (
          unset AS_SIMD_WORD_PAIRWISE_POPCOUNT AS_SIMD_WORD_SCRATCH
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc corpora/word-popcount/simd.ts --config none -O3 --disable simd --exportRuntime \
              --transform ./transform -o "$out/default.wasm"
        )
        selected=auto
        if [ "$suite" = word-wide-popcount-schedule ]; then
          selected=control
          if cmp -s "$out/auto.wasm" "$out/control.wasm"; then
            echo "Expected the early word schedule to change $arch/$engine" >&2
            exit 1
          fi
        fi
        cmp "$out/$selected.wasm" "$out/default.wasm"
        continue
      fi
      if ! rg -q 'i64x2.extract_lane' "$out/control.wat" ||
         rg -q 'v128.load|i64x2.extract_lane' "$out/auto.wat"; then
        echo "Expected the bitmap popcount to load directly into GP words on $arch/$engine" >&2
        exit 1
      fi
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
      node corpora/word-popcount/check.mjs "$out"/plain.wasm "$out"/prior.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      node corpora/alu-mix/check-stores.mjs "$out"/plain.wasm "$out"/prior.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      if [ "$arch" = x64 ]; then
        (
          unset AS_SIMD_LANE_POPCOUNT AS_SIMD_POPCOUNT_STORES AS_SIMD_POPCOUNT_LOADS
          set -- --config none --enable simd -O3 --transform ./transform
          if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc corpora/word-popcount/simd.ts "$@" -o "$out/default.wasm" -t "$out/default.wat"
        )
        if [ "$engine" = wago ]; then
          cmp "$out/auto.wasm" "$out/default.wasm"
        else
          for kernel in bitmapCardinality bitmapIntersection hammingDistance; do
            expected=control
            if [ "$kernel" = bitmapCardinality ]; then expected=auto; fi
            pattern="/^ (func .*\\/$kernel /,/^ )/p"
            actual=$(sed -n "$pattern" "$out/default.wat")
            test -n "$actual"
            test "$actual" = "$(sed -n "$pattern" "$out/$expected.wat")"
          done
        fi
        node corpora/alu-mix/check-stores.mjs "$out"/plain.wasm "$out"/default.wasm
      fi
    done
    if [ "$suite" = bitmap-map-count ] || [ "$suite" = bitmap-map-count-byte ]; then
      out="$directory/masked"
      mkdir -p "$out"
      node_modules/.bin/asc corpora/word-popcount/map-masked.ts --config none --enable simd -O3 -o "$out/plain.wasm"
      for mode in 1 4; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_MAP_BIT_COUNTS=1 AS_SIMD_MAP_REDUCTION="$mode" \
          node_modules/.bin/asc corpora/word-popcount/map-masked.ts --config none --enable simd -O3 \
            --transform ./transform -o "$out/$mode.wasm" -t "$out/$mode.wat"
        rg -q 'as-simd-fused-reduction' "$out/$mode.wat"
      done
      node corpora/word-popcount/check-map.mjs "$out"/plain.wasm "$out"/1.wasm "$out"/4.wasm
      if [ "$suite" = bitmap-map-count-byte ]; then
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_MAP_BIT_COUNTS=1 AS_SIMD_MAP_REDUCTION=4 AS_SIMD_MAP_EXTRA_REDUCTIONS=batch \
          AS_SIMD_MAP_BYTE_POPCOUNT=1 node_modules/.bin/asc corpora/word-popcount/map-masked.ts \
            --config none --enable simd -O3 --transform ./transform -o "$out/byte.wasm"
        node corpora/word-popcount/check-map.mjs "$out"/plain.wasm "$out"/byte.wasm
      fi
    fi
    if [ "$suite" = bitmap-map-count-word ]; then
      out="$directory/live"
      mkdir -p "$out"
      for mode in 0 1; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_MAP_BIT_COUNTS="$mode" \
          node_modules/.bin/asc corpora/word-popcount/map-word-live.ts --config none --disable simd -O3 \
            --exportRuntime --transform ./transform -o "$out/$mode.wasm" -t "$out/$mode.wat"
      done
      node corpora/word-popcount/check-map.mjs --allocated "$out"/0.wasm "$out"/1.wasm
    fi
    if [ "$suite" = word-grouped-popcount ]; then
      out="$directory/live"
      mkdir -p "$out"
      for mode in 0 1; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_PAIRWISE_POPCOUNT="$mode" AS_SIMD_WORD_SCRATCH=private \
          node_modules/.bin/asc corpora/word-popcount/grouped-live.ts --config none --disable simd -O3 \
            --exportRuntime --transform ./transform -o "$out/$mode.wasm" -t "$out/$mode.wat"
      done
      test "$(rg -c '^ *i32.popcnt' "$out/1.wat")" -ge 16
      rg -q '^ \(export "namedCounts" \(func .*genericSignedCounts\)\)$' "$out/1.wat"
      node corpora/word-popcount/check-grouped.mjs "$out"/0.wasm "$out"/1.wasm
    fi
    if [ "$wide" = 1 ]; then
      out="$directory/live"
      mkdir -p "$out"
      for mode in 0 1; do
        grouped=$mode
        early=0
        if [ "$suite" = word-wide-popcount-schedule ]; then grouped=1; early=$mode; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_PAIRWISE_POPCOUNT="$grouped" AS_SIMD_WORD_SCRATCH=private AS_SIMD_EARLY_BIT_COUNTS="$early" \
          node_modules/.bin/asc corpora/word-popcount/wide-live.ts --config none --disable simd -O3 \
            --exportRuntime --transform ./transform -o "$out/$mode.wasm" -t "$out/$mode.wat"
      done
      test "$(rg -c '^ *i64.popcnt' "$out/1.wat")" -eq 6
      node corpora/word-popcount/check-grouped.mjs --wide "$out"/0.wasm "$out"/1.wasm
    fi
    ;;
  measure)
    input=$3
    wago=$4
    results="build/$suite/results/$arch"
    mkdir -p "$results"
    round_bytes=33554432
    case "$suite" in
      word-grouped-popcount|word-wide-popcount*) round_bytes=16777216 ;;
    esac
    for size in ${AS_SIMD_BITMAP_BYTES:-65536 1048576}; do
      bytes=$round_bytes
      if [ "$suite" = bitmap-map-count-byte ] && [ "$size" -lt 1024 ]; then bytes=2097152; fi
      for order in forward reverse; do
        for runtime in node bun; do
          if [ "$suite-$runtime" = word-map-scratch-bun ]; then continue; fi
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          out="$directory/$engine"
          engine_candidates=$candidates
          if [ "$suite" = bitmap-map-count-word ] && [ "$arch-$engine" = arm64-jsc ]; then
            engine_candidates="$candidates private"
          fi
          for profile in $engine_candidates; do
            control=control
            if [ "$profile" = private ]; then control=auto; fi
            set -- "$out/$control.wasm" "$out/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" "$bytes" \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$directory/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
