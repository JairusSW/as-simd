#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, check, verify, measure, build-mix, verify-mix, or measure-mix}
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
  *) exit 2 ;;
esac
