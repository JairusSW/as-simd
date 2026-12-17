#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-default, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/ternary-logic/$arch
variant=${AS_SIMD_TERNARY_VARIANT:-native}
suite=ternary-logic
case "$variant" in
  native) ;;
  literal) out="build/ternary-logic-literal/$arch"; suite=literal-mask-logic ;;
  word|word-scratch) out="build/ternary-logic-$variant/$arch" ;;
  *) echo "unknown ternary variant: $variant" >&2; exit 2 ;;
esac
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = verify-profile ]; then
  test "$variant" = word-scratch
  unset AS_SIMD_WORD_SCRATCH
  fastSelect=0
  if [ "$arch" = arm64 ]; then fastSelect=1; fi
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    expected=control
    if [ "$arch" = x64 ] || [ "$engine" != jsc ]; then expected=auto; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_TERNARY_LOGIC=0 \
      AS_SIMD_WORD_TERNARY_LOGIC=1 AS_SIMD_WORD_LOCALS=1 AS_SIMD_WORD_VALUES=1 WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/ternary-logic/index.ts --config none --disable simd \
      --use "FAST_SELECT=$fastSelect" --exportRuntime -O3 --transform ./transform -o "$dir/selected.wasm"
    cmp "$dir/selected.wasm" "$dir/$expected.wasm"
  done
  exit
fi
if [ "$action" = verify-default ]; then
  test "$variant" = native || test "$variant" = literal
  unset AS_SIMD_TERNARY_LOGIC AS_SIMD_LOGIC_LITERAL_MASKS AS_SIMD_FOUR_INPUT_LOGIC
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    source=index
    expected=control
    if [ "$variant" = literal ]; then
      source=literal-masks
      if [ "$arch" = arm64 ] && { [ "$engine" = v8 ] || [ "$engine" = wago ]; }; then expected=auto; fi
    elif [ "$engine" = wago ]; then
      expected=auto
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
      node_modules/.bin/asc "corpora/ternary-logic/$source.ts" --config none --enable simd \
      --exportRuntime -O3 --transform ./transform -o "$dir/default.wasm"
    cmp "$dir/default.wasm" "$dir/$expected.wasm"
  done
  exit
fi
if [ "$action" = build ] || [ "$action" = verify ]; then
  fastSelect=0
  if [ "$arch" = arm64 ]; then fastSelect=1; fi
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand auto; do
      source=index
      fusion=0
      wordFusion=0
      wordLocals=0
      literalMasks=0
      simd=--enable
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        auto) fusion=1 ;;
      esac
      if [ "$variant" = literal ]; then
        source=literal-masks
        export AS_SIMD_FOUR_INPUT_LOGIC=1
        fusion=1
        if [ "$profile" = auto ]; then literalMasks=1; fi
        if [ "$profile" = hand ]; then source=literal-masks-hand; fi
      fi
      unset AS_SIMD_WORD_SCRATCH
      if { [ "$variant" = word ] || [ "$variant" = word-scratch ]; } &&
        { [ "$profile" = control ] || [ "$profile" = auto ]; }; then
        simd=--disable
        wordFusion=$fusion
        wordLocals=1
        fusion=0
        export AS_SIMD_WORD_SCRATCH=0
        if [ "$variant" = word-scratch ]; then
          wordFusion=1
          if [ "$profile" = auto ]; then export AS_SIMD_WORD_SCRATCH=private; fi
        fi
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_TERNARY_LOGIC="$fusion" WAGO_PLUGINS= \
        AS_SIMD_LOGIC_LITERAL_MASKS="$literalMasks" \
        AS_SIMD_WORD_TERNARY_LOGIC="$wordFusion" \
        AS_SIMD_WORD_LOCALS="$wordLocals" AS_SIMD_WORD_VALUES="$wordLocals" \
        node_modules/.bin/asc "corpora/ternary-logic/$source.ts" --config none "$simd" simd \
          --use "FAST_SELECT=$fastSelect" --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    if [ "$variant" = literal ]; then
      node corpora/ternary-logic/check-literal-masks.mjs "$dir" "$fastSelect"
    else
      node corpora/ternary-logic/check.mjs "$dir" "$fastSelect" "$variant"
    fi
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let state = 0x724231d9;
const fixture = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(process.argv[2], fixture);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
test "$action" = measure
sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" auto
