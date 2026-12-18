#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
baseline=${1:?baseline as-simd revision}
profile=${2:-fp4}
case "$profile" in
  fp4) export AS_SIMD_COMPACT_DECODE_PAIRS=fp4 ;;
  default) unset AS_SIMD_COMPACT_DECODE_PAIRS ;;
  *) echo "expected fp4 or default" >&2; exit 1 ;;
esac
arch=$(node -p 'process.arch')
out=build/float-formats
root="$out/pair-lookup/$arch"
mkdir -p "$out"
prior=$(mktemp -d "$out/.nibble-prior.XXXXXXXX")
trap 'rm -r -- "$prior"' EXIT
git archive "$baseline" transform/lib transform/package.json assembly | tar -xf - -C "$prior"
for engine in v8 jsc wago; do
  mkdir -p "$root/$engine"
  for variant in prior default; do
    case "$variant" in
      prior) transform="$prior/transform" ;;
      default) transform=transform ;;
    esac
    output="$root/$engine/$variant.wasm"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc corpora/float-formats/bench-pair-decode.ts \
      --config none --disable simd -O3 --exportRuntime --transform "./$transform" -o "$output"
    if command -v wasm-tools >/dev/null; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$output"
    fi
  done
done
node corpora/float-formats/input.mjs "$out/pair-lookup-input.bin" pair-lookup
