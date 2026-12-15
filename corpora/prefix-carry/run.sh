#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target}
action=${2:?build, measure, or defaults}
suite=${AS_SIMD_PREFIX_SUITE:-prefix-carry}
case "$suite" in
  prefix-carry) fixture=index.ts; modes="plain control hand auto default"; controls="plain control hand" ;;
  prefix-carry-mutable)
    fixture=mutable.ts
    modes="plain control hand auto contiguous default"
    controls="plain control hand contiguous"
    ;;
  prefix-carry-words)
    fixture=mutable.ts
    modes="plain control hand auto multiply independent mixed vector"
    controls="plain control hand multiply independent mixed vector"
    ;;
  *) exit 2 ;;
esac
root=build/$suite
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
    if [ "$suite" = prefix-carry-words ]; then
      for mode in 0 shift; do
        AS_SIMD_WORD_PREFIX_CARRY="$mode" "$asc" transform/__tests__/word-prefix-carry-guards.ts --config none \
          --disable simd -O3 --transform ./transform -o "$root/guard-words-$mode.wasm"
      done
      cmp "$root/guard-words-0.wasm" "$root/guard-words-shift.wasm"
      for mode in 1 mixed vector; do
        AS_SIMD_PREFIX_CARRY="$mode" "$asc" transform/__tests__/word-prefix-carry-guards.ts --config none \
          --enable simd -O3 --transform ./transform -o "$root/guard-independent-$mode.wasm"
      done
      cmp "$root/guard-independent-1.wasm" "$root/guard-independent-mixed.wasm"
      cmp "$root/guard-independent-1.wasm" "$root/guard-independent-vector.wasm"
    fi
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in $modes; do
        hand=0
        source=$fixture
        feature=--enable
        set -- --transform ./transform
        case "$profile" in plain) set -- ;; hand) hand=1; source=index.ts ;; esac
        if [ "$suite" = prefix-carry-words ]; then
          case "$profile" in plain|hand|mixed|vector) : ;; *) feature=--disable ;; esac
        fi
        set -- "AS_SIMD_TARGET=$arch" "AS_SIMD_ENGINE=$engine" "$asc" "corpora/prefix-carry/$source" \
          --config none "$feature" simd -O3 --exportRuntime --use "HAND=$hand" "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$suite" = prefix-carry-words ]; then
          case "$profile" in
            control) env AS_SIMD_WORD_PREFIX_CARRY=0 "$@" ;;
            auto) env AS_SIMD_WORD_PREFIX_CARRY=shift "$@" ;;
            multiply|independent) env AS_SIMD_WORD_PREFIX_CARRY="$profile" "$@" ;;
            mixed|vector) env AS_SIMD_PREFIX_CARRY="$profile" "$@" ;;
            *) env "$@" ;;
          esac
        else
          case "$profile" in
            control|hand) env AS_SIMD_PREFIX_CARRY=0 "$@" ;;
            auto)
              normalize=1
              if [ "$suite" = prefix-carry-mutable ]; then normalize=0; fi
              env AS_SIMD_PREFIX_CARRY=1 AS_SIMD_PREFIX_CONTIGUOUS=0 AS_SIMD_PREFIX_NORMALIZE="$normalize" "$@"
              ;;
            contiguous) env AS_SIMD_PREFIX_CARRY=1 AS_SIMD_PREFIX_CONTIGUOUS=1 AS_SIMD_PREFIX_NORMALIZE=0 "$@" ;;
            default)
              if [ "$arch" = arm64 ]; then
                env -u AS_SIMD_PREFIX_NORMALIZE -u AS_SIMD_PREFIX_CONTIGUOUS AS_SIMD_PREFIX_CARRY=1 "$@"
              else
                env -u AS_SIMD_PREFIX_CARRY -u AS_SIMD_PREFIX_NORMALIZE -u AS_SIMD_PREFIX_CONTIGUOUS "$@"
              fi
              ;;
            *) env -u AS_SIMD_PREFIX_CARRY -u AS_SIMD_PREFIX_NORMALIZE -u AS_SIMD_PREFIX_CONTIGUOUS "$@" ;;
          esac
        fi
        if [ "$feature" = --disable ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"; fi
      done
      if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
        echo "Expected the carry schedule to change $arch/$engine" >&2
        exit 1
      fi
      if [ "$suite" = prefix-carry-words ]; then
        for profile in auto multiply independent; do
          awk '/^ \(func / { k = /\/mutable\/(png|pcm|xor)/; if (k) count++ }
            k && /[[:space:]]call[[:space:]]/ { calls++ }
            END { exit !(count == 5 && calls == 0) }' "$dir/$profile.wat"
        done
        node corpora/prefix-carry/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" \
          "$dir/auto.wasm" "$dir/multiply.wasm" "$dir/independent.wasm" "$dir/mixed.wasm" "$dir/vector.wasm"
        node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/auto.wasm" "$dir/multiply.wasm" \
          "$dir/independent.wasm" "$dir/mixed.wasm" "$dir/vector.wasm"
        continue
      fi
      if [ "$suite" = prefix-carry ]; then cmp "$dir/auto.wasm" "$dir/hand.wasm"; fi
      if [ "$arch" = arm64 ]; then cmp "$dir/hand.wasm" "$dir/default.wasm"; fi
      node corpora/prefix-carry/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm" "$dir/default.wasm"
      node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/auto.wasm"
      if [ "$suite" = prefix-carry-mutable ]; then
        node corpora/prefix-carry/check.mjs "$dir/contiguous.wasm"
        node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/contiguous.wasm"
      fi
    done
    ;;
  defaults)
    [ "$suite" = prefix-carry-words ] && [ "$arch" = arm64 ] || exit 2
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      env -u AS_SIMD_PREFIX_CARRY -u AS_SIMD_WORD_PREFIX_CARRY AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "corpora/prefix-carry/$fixture" --config none --enable simd -O3 --exportRuntime \
        --use HAND=0 --transform ./transform -o "$dir/native-default.wasm" -t "$dir/native-default.wat"
      env -u AS_SIMD_WORD_PREFIX_CARRY AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "corpora/prefix-carry/$fixture" --config none --disable simd -O3 --exportRuntime \
        --use HAND=0 --transform ./transform -o "$dir/words-default.wasm" -t "$dir/words-default.wat"
      AS_SIMD_PREFIX_CARRY=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "corpora/prefix-carry/$fixture" --config none --enable simd -O3 --exportRuntime \
        --use HAND=0 --transform ./transform -o "$dir/native-control.wasm" -t "$dir/native-control.wat"
      node corpora/prefix-carry/check-defaults.mjs "$dir" "$engine"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/words-default.wasm"
      node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/native-default.wasm" "$dir/words-default.wasm"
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
          for profile in $controls; do
            case "$profile" in
              mixed) set -- "$dir/hand.wasm" "$dir/mixed.wasm" ;;
              vector) set -- "$dir/vector.wasm" "$dir/mixed.wasm" ;;
              *) set -- "$dir/$profile.wasm" "$dir/auto.wasm" ;;
            esac
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          "$revision" "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
