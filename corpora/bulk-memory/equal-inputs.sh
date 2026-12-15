#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=${AS_SIMD_EQUAL_INPUT_SUITE:-equal-input-maps}
case "$suite" in
  equal-input-maps|equal-indexed-maps|equal-indexed-cursors|equal-indexed-selected|equal-indexed-swar|equal-cursor-swar|equal-indexed-swar-bulk|equal-indexed-native-layout)
    source=corpora/bulk-memory/equal-inputs.ts
    case "$suite" in equal-indexed-*) source=corpora/bulk-memory/equal-indexed.ts ;; esac
    hand=corpora/bulk-memory/equal-inputs-hand.ts
    flag=AS_SIMD_BULK_EQUAL_INPUTS ;;
  equal-bitwise-maps|equal-bitwise-swar) source=corpora/stream-cursors/ternary.ts; hand=corpora/stream-cursors/ternary-hand.ts; flag=AS_SIMD_BULK_EQUAL_BITWISE ;;
  equal-mask-trees) source=corpora/bulk-memory/mask-alias.ts; hand=corpora/bulk-memory/mask-alias-hand.ts; flag=AS_SIMD_BULK_EQUAL_BITWISE ;;
  equal-wide-words) source=corpora/bulk-memory/mask-alias-wide.ts; hand=corpora/bulk-memory/mask-alias-wide-hand.ts; flag=AS_SIMD_BULK_EQUAL_BITWISE ;;
  *) exit 2 ;;
esac
root=${AS_SIMD_EQUAL_INPUT_MODULES:-build/$suite}
word=0
wordBulk=0
case "$suite" in
  equal-indexed-swar|equal-cursor-swar) word=1 ;;
  equal-indexed-swar-bulk|equal-bitwise-swar|equal-wide-words) word=1; wordBulk=1 ;;
esac
engines="v8 jsc wago"
case "$suite" in equal-indexed-selected|equal-indexed-native-layout) engines=wago ;; esac
case "$action" in
  build)
    for engine in $engines; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      profiles="plain control hand auto"
      if [ "$suite" = equal-indexed-native-layout ]; then profiles="$profiles legacy early"; fi
      for profile in $profiles; do
        entry=$source
        enabled=0
        indexed=
        multi=
        cursor=
        aliasSchedule=
        feature=--enable
        case "$profile" in
          hand) entry=$hand; set -- ;;
          plain) set -- ;;
          control) set -- --transform ./transform ;;
          auto) set -- --transform ./transform; enabled=1 ;;
          legacy) set -- --transform ./transform; enabled=1; aliasSchedule=branch ;;
          early) set -- --transform ./transform; enabled=1; aliasSchedule=early ;;
        esac
        if [ "$suite/$profile" = equal-indexed-native-layout/auto ]; then
          aliasSchedule=${AS_SIMD_NATIVE_ALIAS_CANDIDATE:-terminal}
        fi
        if [ "$suite" = equal-mask-trees ]; then
          case "$profile" in control) enabled=1 ;; auto) enabled=tree ;; esac
        fi
        if [ "$suite/$profile" = equal-indexed-cursors/auto ]; then indexed=1; fi
        if [ "$suite" = equal-indexed-selected ]; then
          case "$profile" in control) indexed=0 ;; auto) enabled=0 ;; esac
        fi
        equalWord=
        wideWord=
        wordWidth=
        wordIndex=
        if [ "$word" = 1 ]; then
          case "$profile" in
            control) feature=--disable; if [ "$wordBulk" = 0 ]; then multi=0; fi ;;
            auto) feature=--disable ;;
          esac
          equalWord=0
          if [ "$wordBulk/$profile" = 1/auto ]; then equalWord=1; fi
          if [ "$suite" = equal-wide-words ]; then
            equalWord=1
            case "$profile" in auto) wideWord=${AS_SIMD_WIDE_MAP_CANDIDATE:-1} ;; *) wideWord=0 ;; esac
          fi
          case "$suite/$profile" in
            equal-cursor-swar/auto) cursor=1 ;;
            equal-bitwise-swar/auto|equal-bitwise-swar/control) cursor=all ;;
          esac
          if [ "$arch/$wordBulk/$feature" = x64/1/--disable ]; then
            wordWidth=4
            wordIndex=1
          fi
        fi
        env AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$flag=$enabled" ${indexed:+AS_SIMD_NATIVE_INDEXED_STREAMS=$indexed} \
          ${multi:+AS_SIMD_WORD_INDEXED_MULTI=$multi} ${cursor:+AS_SIMD_WORD_CURSOR_ARITHMETIC=$cursor} \
          ${equalWord:+AS_SIMD_WORD_EQUAL_INPUTS=$equalWord} \
          ${wideWord:+AS_SIMD_WORD_WIDE_MAPS=$wideWord} \
          ${wordWidth:+AS_SIMD_WORD_UNARY_STREAM=$wordWidth} ${wordIndex:+AS_SIMD_WORD_INDEXED_STREAMS=$wordIndex} \
          ${aliasSchedule:+AS_SIMD_NATIVE_ALIAS_SCHEDULE=$aliasSchedule} \
          node_modules/.bin/asc "$entry" --config none "$feature" simd --enable bulk-memory --exportRuntime \
          -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$feature" = --disable ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"; fi
      done
      fill_count=$(awk '$1 == "memory.fill" { ++n } END { print n+0 }' "$dir/control.wat")
      copy_count=$(awk '$1 == "memory.copy" { ++n } END { print n+0 }' "$dir/control.wat")
      if [ "$suite" = equal-bitwise-maps ] || [ "$suite" = equal-mask-trees ]; then
        test "$(rg -c '^ +memory.fill$' "$dir/auto.wat")" -gt "$fill_count"
        test "$(rg -c '^ +memory.copy$' "$dir/auto.wat")" -gt "$copy_count"
        node corpora/bulk-memory/check-equal-bitwise.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      elif [ "$suite" = equal-wide-words ]; then
        awk '/^ \(func / { kernel = $2 ~ /mask-alias-wide\// }
          kernel && $1 == "memory.fill" { fills++ }
          kernel && $1 == "memory.copy" { copies++ }
          kernel && $1 == "call" && $2 ~ /\/__new$/ { allocations++ }
          END { exit !(fills && copies && !allocations) }' "$dir/auto.wat"
        node corpora/bulk-memory/check-equal-bitwise.mjs --allocated "$dir/control.wasm" \
          "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      elif [ "$wordBulk" = 1 ]; then
        # The allocating control can retain more runtime bulk operations.
        test "$(awk '/^ \(func / { runtime = $2 ~ /^\$~lib\// } $1 == "memory.fill" && !runtime { ++n } END { print n+0 }' "$dir/auto.wat")" -ge 2
        test "$(awk '/^ \(func / { runtime = $2 ~ /^\$~lib\// } $1 == "memory.copy" && !runtime { ++n } END { print n+0 }' "$dir/auto.wat")" -ge 1
        if [ "$suite" = equal-bitwise-swar ]; then
          node corpora/bulk-memory/check-equal-bitwise.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm"
        else
          node corpora/bulk-memory/check-equal-bitwise.mjs "$dir/plain.wasm" "$dir/auto.wasm"
        fi
      elif [ "$word" = 1 ]; then
        test "$(rg -c '^ *(block .*MultiWordStream[0-9]+([|$]|$)|\(func .*MultiWordStream[0-9]+ \(param)' "$dir/auto.wat")" = 2
        if rg -q 'MultiWordStream[0-9]+' "$dir/control.wat"; then exit 1; fi
        node corpora/stream-order/traps.mjs --large-groups --equal-inputs --kernels=pcmResidual,lumaBlend \
          "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      elif [ "$suite" = equal-indexed-selected ]; then
        test "$(rg -c '^ +memory.fill$' "$dir/auto.wat")" -eq "$fill_count"
        node corpora/stream-order/traps.mjs --large-groups --equal-inputs \
          "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      elif [ "$suite" = equal-indexed-native-layout ]; then
        if [ "${AS_SIMD_NATIVE_ALIAS_CANDIDATE:-terminal}" = outline ]; then
          rg -q 'call \$as-simd\.equal-input-fill' "$dir/auto.wat"
          rg -q 'call \$as-simd\.equal-input-copy' "$dir/auto.wat"
        fi
        node corpora/stream-order/traps.mjs --large-groups --equal-inputs \
          "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm" "$dir/legacy.wasm" "$dir/early.wasm"
      else
        test "$(rg -c '^ +memory.fill$' "$dir/auto.wat")" -eq "$((fill_count + 2))"
        test "$(rg -c '^ +memory.copy$' "$dir/auto.wat")" -eq "$((copy_count + 1))"
        node corpora/stream-order/traps.mjs --large-groups --equal-inputs \
          "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      fi
    done
    if [ "$arch/$suite/${AS_SIMD_WIDE_MAP_CANDIDATE:-1}" = arm64/equal-wide-words/selected ]; then
      sh corpora/bulk-memory/equal-inputs.sh "$arch" verify-default
    fi
    ;;
  verify-default)
    feature=--enable
    if [ "$suite" = equal-wide-words ]; then
      test "${AS_SIMD_WIDE_MAP_CANDIDATE:-1}" = selected
      feature=--disable
    elif [ "$suite" = equal-indexed-cursors ] || [ "$word" = 1 ]; then exit 2
    fi
    test "$arch" = arm64
    for engine in $engines; do
      dir="$root/$arch/$engine"
      set -- env -u "$flag"
      if [ "$suite" = equal-wide-words ]; then set -- "$@" -u AS_SIMD_WORD_WIDE_MAPS; fi
      profile=auto
      case "$suite/$engine" in
        equal-input-maps/wago|equal-indexed-maps/wago)
          set -- "$@" AS_SIMD_BULK_EQUAL_INPUTS=0
          profile=control ;;
        equal-indexed-selected/wago)
          set -- "$@" AS_SIMD_BULK_EQUAL_INPUTS=0 ;;
        equal-indexed-native-layout/wago)
          if [ "${AS_SIMD_NATIVE_ALIAS_CANDIDATE:-terminal}" != terminal ]; then
            set -- "$@" AS_SIMD_BULK_EQUAL_INPUTS=0
            profile=control
          fi ;;
      esac
      "$@" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc "$source" --config none "$feature" simd --enable bulk-memory \
        --exportRuntime -O3 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/default.wasm" "$dir/$profile.wasm"
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
    resultRoot=${AS_SIMD_EQUAL_INPUT_RESULTS:-$root/results/$arch}
    if [ "$suite" = equal-wide-words ]; then export AS_SIMD_INPUT_SPANS=4; fi
    if [ "$suite" = equal-bitwise-maps ] || [ "$suite" = equal-bitwise-swar ] || [ "$suite" = equal-mask-trees ] || [ "$suite" = equal-wide-words ]; then
      sizes="65536 1048576"; round=8388608; pairs="auto auto-plain auto-hand"
    elif [ "$suite" != equal-input-maps ]; then
      sizes="65536 1048576"; round=33554432; pairs="auto auto-plain auto-hand"
    else
      sizes="1024 65536 1048576"; round=33554432; pairs="plain hand auto auto-hand"
    fi
    for layout in equal separate; do
      if [ "$layout" = equal ]; then export AS_SIMD_INPUT_ALIAS=equal
      else unset AS_SIMD_INPUT_ALIAS; fi
      results="$resultRoot/$layout"
      mkdir -p "$results"
      for size in $sizes; do
        for order in forward reverse; do
          for engine in $engines; do
            case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; *) continue ;; esac
            dir="$root/$arch/$engine"
            for profile in $pairs; do
              case "$profile" in
                auto-hand) baseline=hand; candidate=auto ;;
                auto-plain) baseline=plain; candidate=auto ;;
                *) baseline=control; candidate=$profile ;;
              esac
              if [ "$order" = forward ]; then set -- "$baseline" "$candidate"
              else set -- "$candidate" "$baseline"; fi
              "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" "$round" \
                > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
            done
          done
          wagoSuite=$suite
          case "$suite" in
            equal-indexed-*|equal-cursor-swar) wagoSuite=equal-input-maps ;;
            equal-bitwise-swar) wagoSuite=equal-bitwise-maps ;;
          esac
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
            227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$wagoSuite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
