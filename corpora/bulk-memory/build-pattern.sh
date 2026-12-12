#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-pattern-fill}
case "$suite" in
  pattern-fill|word-pattern-fill) ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control auto hand; do
    hand=0; pattern=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) hand=1; set -- ;;
      auto) pattern=1 ;;
    esac
    simd=--enable
    if [ "$suite" = word-pattern-fill ] && [ "$profile" != plain ]; then
      simd=--disable
      set -- --transform ./transform
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PATTERN_FILL="$pattern" AS_SIMD_PATTERN_WORD_FILL="$pattern" \
      node_modules/.bin/asc corpora/bulk-memory/pattern.ts --config none "$simd" simd -O3 \
      --use "HAND=$hand" --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  done
  test "$(rg -c 'memory\.copy' "$out/auto.wat")" -eq 4
  if rg -q 'memory\.copy' "$out/control.wat"; then
    echo "Unexpected pattern fill in $arch/$engine control" >&2
    exit 1
  fi
  if [ "$arch" = arm64 ] && [ "$suite" = pattern-fill ]; then
    (
      unset AS_SIMD_PATTERN_FILL
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/bulk-memory/pattern.ts --config none --enable simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$out/default.wasm" -t "$out/default.wat"
    )
    test "$(rg -c 'memory\.copy' "$out/default.wat")" -eq 1
    for profile in auto default; do
      awk '/^ \(func \$corpora\/bulk-memory\/pattern\/repeatRecordBack / {printing=1}
        printing {print}
        printing && /^ \)$/ {exit}' "$out/$profile.wat" > "$out/$profile-back.wat"
      test -s "$out/$profile-back.wat"
    done
    cmp "$out/auto-back.wat" "$out/default-back.wat"
  fi
  if [ "$suite" = word-pattern-fill ]; then
    if [ "$arch" = arm64 ]; then
      (
        unset AS_SIMD_PATTERN_WORD_FILL
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/bulk-memory/pattern.ts --config none --disable simd -O3 --use HAND=0 \
          --exportRuntime --transform ./transform -o "$out/default.wasm"
      )
      cmp "$out/default.wasm" "$out/auto.wasm"
    fi
    node corpora/bulk-memory/check-pattern.mjs --allocated "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
    for pattern in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PATTERN_WORD_FILL="$pattern" \
        node_modules/.bin/asc corpora/bulk-memory/pattern-live.ts --config none --disable simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$out/live-$pattern.wasm"
    done
    node corpora/bulk-memory/check-pattern.mjs --allocated "$out/live-0.wasm" "$out/live-1.wasm"
  else
    node corpora/bulk-memory/check-pattern.mjs "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  fi
done
