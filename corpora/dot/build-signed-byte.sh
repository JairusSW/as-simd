#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-signed-byte-dots}
case "$suite" in
  signed-byte-dots) profiles="plain direct control hand auto" ;;
  native-byte-differences) profiles="plain control auto" ;;
  constant-byte-pairs) profiles="plain control hand auto" ;;
  word-constant-byte-pairs) profiles="plain direct control hand auto" ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do
    fixture=corpora/dot/signed-byte.ts
    arithmetic=1; dot=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      direct) arithmetic=0 ;;
      hand) fixture=corpora/dot/signed-byte-hand.ts; set -- --disable simd ;;
      auto) dot=1 ;;
    esac
    differences=0; pairs=0
    if [ "$suite" = native-byte-differences ] && [ "$profile" != plain ]; then
      set -- --enable simd --transform ./transform
      differences=$dot
    fi
    if [ "$suite" = word-constant-byte-pairs ]; then
      fixture=corpora/dot/constant-pairs.ts
      if [ "$profile" = hand ]; then fixture=corpora/dot/constant-pairs-word-hand.ts; fi
    elif [ "$suite" = constant-byte-pairs ]; then
      fixture=corpora/dot/constant-pairs.ts
      set -- --enable simd
      case "$profile" in
        hand) fixture=corpora/dot/constant-pairs-hand.ts ;;
        control|auto) set -- --enable simd --transform ./transform; pairs=$dot ;;
      esac
    fi
    scratch=
    if [ "$suite" = word-constant-byte-pairs ] && [ "$arch-$engine-$profile" = arm64-jsc-auto ]; then
      scratch=AS_SIMD_WORD_SCRATCH=1
    fi
    env ${scratch:+$scratch} AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC="$arithmetic" \
      AS_SIMD_WORD_BYTE_DOT="$dot" AS_SIMD_BYTE_DIFFERENCES="$differences" AS_SIMD_CONSTANT_BYTE_PAIRS="$pairs" \
      node_modules/.bin/asc "$fixture" --config none -O3 --exportRuntime "$@" \
        -o "$out/dot-$profile.wasm" -t "$out/dot-$profile.wat"
    if { [ "$suite" = signed-byte-dots ] || [ "$suite" = word-constant-byte-pairs ]; } && [ "$profile" != plain ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/dot-$profile.wasm"
    fi
  done
  if cmp -s "$out/dot-control.wasm" "$out/dot-auto.wasm"; then
    echo "Expected $suite lowering on $arch/$engine" >&2
    exit 1
  fi
  if [ "$suite" = constant-byte-pairs ] && rg -q 'i32x4\.dot_i16x8_s|i16x8\.narrow_i32x4_s' "$out/dot-auto.wat"; then
    echo "Expected all coefficient pairs to lower on $arch/$engine" >&2
    exit 1
  fi
  if { [ "$suite" = native-byte-differences ] || [ "$suite" = constant-byte-pairs ]; } &&
      { [ "$arch" = arm64 ] || [ "$engine" = wago ] ||
        { [ "$engine" = v8 ] && [ "$suite" = constant-byte-pairs ]; }; }; then
    fixture=corpora/dot/signed-byte.ts
    if [ "$suite" = constant-byte-pairs ]; then fixture=corpora/dot/constant-pairs.ts; fi
    (
      unset AS_SIMD_BYTE_DIFFERENCES AS_SIMD_CONSTANT_BYTE_PAIRS
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc "$fixture" --config none -O3 --exportRuntime \
          --enable simd --transform ./transform -o "$out/default.wasm"
    )
    cmp "$out/dot-auto.wasm" "$out/default.wasm"
  fi
  set --
  for profile in $profiles; do set -- "$@" "$out/dot-$profile.wasm"; done
  node corpora/dot/check-signed-byte.mjs "$@"
  if [ "$suite" = word-constant-byte-pairs ] && [ "$arch-$engine" = arm64-jsc ]; then
    (
      unset AS_SIMD_WORD_SCRATCH
      export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_BYTE_DOT=1
      asc=node_modules/.bin/asc
      set -- --config none -O3 --exportRuntime --disable simd --transform ./transform
      "$asc" corpora/dot/constant-pairs.ts "$@" -o "$out/dot-private.wasm"
      "$asc" corpora/dot/constant-pairs-live.ts "$@" -o "$out/live-default.wasm"
      AS_SIMD_WORD_SCRATCH=1 "$asc" corpora/dot/constant-pairs-live.ts "$@" -o "$out/live-1.wasm"
    )
    node corpora/dot/check-signed-byte.mjs "$out/dot-private.wasm"
    node corpora/dot/check-constant-live.mjs "$out/live-1.wasm" "$out/live-default.wasm"
  fi
done
