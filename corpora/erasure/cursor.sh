#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, check, verify, measure, or a mix or portable variant}
arch=${2:?arm64 or x64}
out=build/erasure-cursor/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
prepareRunner() {
  node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let seed = 17543447;
writeFileSync(process.argv[2], Uint8Array.from({ length: 65536 }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed & 255;
}));
JS
  if [ "${AS_SIMD_ERASURE_MODULES_ONLY:-0}" != 1 ]; then
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  fi
}
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand one two four staged4; do
        set -- --transform ./transform
        setting=0
        case "$profile" in
          plain) set -- ;;
          hand) set -- --use AS_SIMD_HAND_NIBBLES=1 --use AS_SIMD_HAND_FUSED=1 ;;
          one) setting=1 ;;
          two) setting=2 ;;
          four) setting=4 ;;
          staged4) setting=staged4 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_CURSOR_MAP_FUSION="$setting" \
          node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --exportRuntime \
          --use AS_SIMD_GF256=1 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate "$dir/$profile.wasm"
        if [ "$setting" != 0 ]; then
          sed -n '/loop .*as-simd-cursor-map-/,/br_if .*as-simd-cursor-map-/p' "$dir/$profile.wat" | rg 'i8x16\.swizzle' >/dev/null
        fi
      done
      node corpora/erasure/check.mjs --bytes "$dir"/*.wasm
    done
    prepareRunner
    ;;
  check)
    dir="$out/check"
    mkdir -p "$dir"
    for name in live gf16; do
      fixture=corpora/erasure/index.ts
      if [ "$name" = live ]; then fixture=corpora/erasure/cursor-live.ts; fi
      for mode in plain:0 one:1 two:2 four:4 staged4:staged4; do
        profile=${mode%:*}
        width=${mode#*:}
        set --
        if [ "$width" != 0 ]; then set -- --transform ./transform; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_CURSOR_MAP_FUSION="$width" \
          node_modules/.bin/asc "$fixture" --config none --enable simd -O3 "$@" \
          -o "$dir/$name-$profile.wasm" -t "$dir/$name-$profile.wat"
        if [ "$width" != 0 ]; then rg -q 'as-simd-cursor-map-' "$dir/$name-$profile.wat"; fi
      done
    done
    node corpora/erasure/check-cursor-live.mjs "$dir"/live-*.wasm
    node corpora/erasure/check.mjs "$dir"/gf16-*.wasm
    ;;
  verify)
    unset AS_SIMD_CURSOR_MAP_FUSION
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform --use AS_SIMD_GF256=1 -o "$dir/default.wasm"
      cmp "$dir/staged4.wasm" "$dir/default.wasm"
      node corpora/erasure/check.mjs --bytes "$dir/plain.wasm" "$dir/default.wasm"
    done
    ;;
  measure)
    AS_SIMD_PAIRED_OUTPUT_SPANS=2 sh corpora/measure-paired-streams.sh "$out" erasure-cursor "$revision" one two four staged4
    ;;
  build-mix)
    out="build/erasure-cursor-mix/$arch"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control gp1 gp2 gp3; do
        set --
        if [ "$profile" != plain ]; then set -- --transform ./transform; fi
        setting=$profile
        if [ "$profile" = control ]; then setting=staged4; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_CURSOR_MAP_FUSION="$setting" \
          node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --exportRuntime \
          --use AS_SIMD_GF256=1 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        case "$profile" in gp*)
          awk -v count="${profile#gp}" '
            /loop .*as-simd-cursor-map-4$/ { inside = 1 }
            inside && /i64.load/ { scalar++ }
            inside && /v128.load/ { vector++ }
            /br_if .*as-simd-cursor-map-4$/ { inside = 0 }
            END { if (scalar != 4*count || vector != 2*(4-count)) exit 1 }
          ' "$dir/$profile.wat"
          ;;
        esac
      done
      for mode in word-control:0 word2:2 word4:4 word8:8 word-staged8:staged8; do
        profile=${mode%:*}
        setting=${mode#*:}
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_AFFINE=1 AS_SIMD_WORD_CURSOR_MAP="$setting" \
          node_modules/.bin/asc corpora/erasure/swar.ts --config none --disable simd -O3 --exportRuntime \
          --transform ./transform -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        if [ "$setting" != 0 ]; then rg -q 'as-simd-cursor-map-' "$dir/$profile.wat"; fi
      done
      node corpora/erasure/check.mjs --bytes "$dir/plain.wasm" "$dir/control.wasm" "$dir"/gp?.wasm
      node corpora/erasure/check.mjs --bytes "$dir/word-control.wasm" "$dir"/word*.wasm
    done
    prepareRunner
    ;;
  measure-mix)
    AS_SIMD_PAIRED_OUTPUT_SPANS=2 AS_SIMD_PAIRED_BASELINES="plain control word-control" \
      sh corpora/measure-paired-streams.sh "build/erasure-cursor-mix/$arch" erasure-cursor-mix "$revision" \
      gp1 gp2 gp3 word2 word4 word8 word-staged8
    ;;
  verify-mix)
    out="build/erasure-cursor-mix/$arch"
    unset AS_SIMD_CURSOR_MAP_FUSION AS_SIMD_WORD_CURSOR_MAP AS_SIMD_WORD_AFFINE
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      case "$arch-$engine" in
        arm64-v8|arm64-jsc|x64-v8) selected=word8 ;;
        arm64-wago) selected=word4 ;;
        x64-wago) selected=word-staged8 ;;
        x64-jsc) selected= ;;
        *) exit 2 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/erasure/swar.ts --config none --disable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/word-default.wasm" -t "$dir/word-default.wat"
      if [ -n "$selected" ]; then
        cmp "$dir/$selected.wasm" "$dir/word-default.wasm"
      elif rg -q 'as-simd-cursor-map-' "$dir/word-default.wat"; then
        echo "Unexpected packed cursor fusion for $arch/$engine" >&2
        exit 1
      fi
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/word-default.wasm"
      node corpora/erasure/check.mjs --bytes "$dir/word-control.wasm" "$dir/word-default.wasm"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform --use AS_SIMD_GF256=1 -o "$dir/native-default.wasm"
      cmp "$dir/control.wasm" "$dir/native-default.wasm"
    done
    ;;
  build-portable)
    out="build/erasure-portable/$arch"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control polyfill words hand auto pair1 pair2 pair4 staged4; do
        input=corpora/erasure/portable.ts
        set -- --disable simd --transform ./transform
        optimize=1
        stores=1
        paired=0
        wordCursor=0
        wordAffine=1
        case "$profile" in
          plain) set -- --enable simd ;;
          control) set -- --enable simd --transform ./transform ;;
          polyfill) optimize=0 ;;
          words) stores=0 ;;
          hand) input=corpora/erasure/swar.ts; wordCursor=8 ;;
          pair1|pair2|pair4) paired=${profile#pair} ;;
          staged4) paired=staged4 ;;
        esac
        if [ "$profile" != hand ]; then wordAffine=0; fi
        if [ "$stores" != 0 ] && [ "$profile" != hand ]; then wordAffine=1; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_NATIVE_BYTE_MAP_STORES=0 \
          AS_SIMD_PACKED_BYTE_STORES="$stores" AS_SIMD_PAIRED_WORD_CURSOR="$paired" \
          AS_SIMD_WORD_CURSOR_MAP="$wordCursor" AS_SIMD_WORD_AFFINE="$wordAffine" \
          node_modules/.bin/asc "$input" --config none -O3 --exportRuntime "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        case "$profile" in
          plain|control) wasm-tools validate "$dir/$profile.wasm" ;;
          *) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
        esac
        if [ "$paired" != 0 ]; then rg -q 'as-simd-cursor-map-' "$dir/$profile.wat"; fi
        case "$profile" in auto|pair*|staged4)
          rg -q 'i64.mul' "$dir/$profile.wat"
          awk '/^ \(func .*\/recoverTwo /{hot=1;found=1;next} /^ \(func /{hot=0}
            hot && (/global\.(get|set)/ || /call .*__new/) {exit 1}
            END {if (!found) exit 1}' "$dir/$profile.wat"
          ;;
        esac
      done
      # The handwritten word decoder has its own eight-byte trap boundaries.
      node corpora/erasure/check.mjs --bytes "$dir/plain.wasm" "$dir/control.wasm" \
        "$dir/words.wasm" "$dir/auto.wasm" "$dir"/pair?.wasm "$dir/staged4.wasm"
      node corpora/erasure/check.mjs --bytes --boxed "$dir/polyfill.wasm"
      node corpora/erasure/check.mjs --bytes "$dir/hand.wasm"
    done
    prepareRunner
    ;;
  verify-portable)
    out=${3:-build/erasure-portable/$arch}
    tmp=$(mktemp)
    trap 'unlink "$tmp"' EXIT
    for engine in v8 jsc wago; do
      case "$arch/$engine" in
        arm64/*|x64/v8) profile=pair4 ;;
        x64/jsc) profile=pair1 ;;
        x64/wago) profile=staged4 ;;
        *) exit 2 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/erasure/portable.ts --config none -O3 --exportRuntime \
        --disable simd --transform ./transform -o "$tmp"
      if [ ! -f "$out/$engine/$profile.wasm" ] && [ "$#" -eq 2 ]; then
        tar -xOzf corpora/erasure/portable-erasure-capture.tar.gz "$arch/$engine/$profile.wasm" | cmp "$tmp" -
      else
        cmp "$tmp" "$out/$engine/$profile.wasm"
      fi
    done
    ;;
  build-parity-update)
    out="build/erasure-parity-update/$arch"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control polyfill words auto hand hand-simd mixed-p mixed-q; do
        source=corpora/erasure/parity-update.ts
        set -- --disable simd --transform ./transform
        optimize=1
        accumulate=0
        case "$profile" in
          plain) set -- --enable simd ;;
          control) set -- --enable simd --transform ./transform ;;
          polyfill) optimize=0 ;;
          auto) accumulate=1 ;;
          hand|hand-simd|mixed-?)
            source=corpora/erasure/parity-hand.ts
            case "$profile" in
              hand) set -- --disable simd --use AS_SIMD_PARITY_WORDS=1 ;;
              mixed-p) set -- --enable simd --use AS_SIMD_PARITY_MIX_P=1 ;;
              mixed-q) set -- --enable simd --use AS_SIMD_PARITY_MIX_Q=1 ;;
              hand-simd) set -- --enable simd ;;
            esac
            ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_NATIVE_BYTE_MAP_STORES=0 \
          AS_SIMD_WORD_BYTE_MAP_LOCALS=1 AS_SIMD_PACKED_UPDATE_STORES="$accumulate" \
          node_modules/.bin/asc "$source" --config none -O3 --exportRuntime "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        case "$profile" in
          plain|control|hand-simd|mixed-?) wasm-tools validate "$dir/$profile.wasm" ;;
          *) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
        esac
      done
      node corpora/erasure/check-parity-update.mjs "$dir"/*.wasm
      if cmp -s "$dir/words.wasm" "$dir/auto.wasm"; then
        echo "The packed maps did not change $arch/$engine" >&2
        exit 1
      fi
      awk '/^ \(func .*\/updateParity /{hot=1;found=1;next} /^ \(func /{hot=0}
        hot && (/global\.(get|set)/ || /call .*__new/) {exit 1}
        hot && /i64.mul/ {product=1}
        END {if (!found || !product) exit 1}' "$dir/auto.wat"
    done
    prepareRunner
    ;;
  measure-parity-update)
    out="build/erasure-parity-update/$arch"
    AS_SIMD_PAIRED_OUTPUT_SPANS=2 AS_SIMD_PAIRED_JS_ROUND_BYTES=1048576 AS_SIMD_PAIRED_BASELINES="plain control polyfill words hand hand-simd mixed-p mixed-q" \
      sh corpora/measure-paired-streams.sh "$out" erasure-parity-update "$revision" auto
    export AS_SIMD_BUFFER_PHASE="${AS_SIMD_PAIRED_PHASE:-0}"
    results=${AS_SIMD_PAIRED_RESULTS:-"$out/results"}
    for length in ${AS_SIMD_PAIRED_SIZES:-65536 1048576}; do
      for engine in ${AS_SIMD_PAIRED_JS_ENGINES-v8 jsc}; do
        runtime=node
        if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
        dir="$out/$engine"
        for candidate in mixed-p mixed-q; do
          "$runtime" corpora/applications/run.mjs "$dir/hand-simd.wasm" "$dir/$candidate.wasm" \
            "${AS_SIMD_PAIRED_INPUT:-$out/input.bin}" "$length" 1048576 2 \
            > "$results/$engine-$length-hand-simd-$candidate-forward.jsonl"
          "$runtime" corpora/applications/run.mjs "$dir/$candidate.wasm" "$dir/hand-simd.wasm" \
            "${AS_SIMD_PAIRED_INPUT:-$out/input.bin}" "$length" 1048576 2 \
            > "$results/$engine-$length-hand-simd-$candidate-reverse.jsonl"
        done
      done
    done
    ;;
  build-parity-native)
    out=${AS_SIMD_PARITY_NATIVE_BUILD:-"build/erasure-parity-native/$arch"}
    reference="build/erasure-parity-update/$arch"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand-simd; do
        cp "$reference/$engine/$profile.wasm" "$dir/$profile.wasm"
      done
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        AS_SIMD_NATIVE_BYTE_MAP_STORES="${AS_SIMD_PARITY_NATIVE_SCHEDULE:-1}" \
        node_modules/.bin/asc corpora/erasure/parity-update.ts --config none -O3 --exportRuntime \
        --enable simd --transform ./transform -o "$dir/native.wasm" -t "$dir/native.wat"
      wasm-tools validate "$dir/native.wasm"
      rg -q 'i8x16.swizzle' "$dir/native.wat"
      node corpora/erasure/check-parity-update.mjs "$dir"/*.wasm
    done
    prepareRunner
    ;;
  measure-parity-native)
    AS_SIMD_PAIRED_OUTPUT_SPANS=2 AS_SIMD_PAIRED_JS_ROUND_BYTES=1048576 AS_SIMD_PAIRED_BASELINES="plain control hand-simd" \
      sh corpora/measure-paired-streams.sh "${AS_SIMD_PARITY_NATIVE_BUILD:-build/erasure-parity-native/$arch}" erasure-parity-native "$revision" native
    ;;
  verify-parity-native)
    out=${AS_SIMD_PARITY_NATIVE_BUILD:-"build/erasure-parity-native/$arch"}
    tmp=$(mktemp)
    trap 'unlink "$tmp"' EXIT
    capture=parity-native
    if [ "$arch" = x64 ]; then capture=parity-early; fi
    for engine in v8 jsc wago; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/erasure/parity-update.ts --config none -O3 --exportRuntime \
        --enable simd --transform ./transform -o "$tmp"
      if [ -f "$out/$engine/native.wasm" ] || [ -n "${AS_SIMD_PARITY_NATIVE_BUILD:-}" ]; then
        cmp "$tmp" "$out/$engine/native.wasm"
      else
        tar -xOzf corpora/erasure/parity-update-capture.tar.gz "$capture/$arch/$engine/native.wasm" | cmp "$tmp" -
      fi
    done
    ;;
  measure-portable)
    AS_SIMD_PAIRED_OUTPUT_SPANS=2 AS_SIMD_PAIRED_JS_ROUND_BYTES=1048576 AS_SIMD_PAIRED_BASELINES="plain control polyfill words hand" \
      sh corpora/measure-paired-streams.sh "build/erasure-portable/$arch" erasure-portable "$revision" auto pair1 pair2 pair4 staged4
    ;;
  *) exit 2 ;;
esac
