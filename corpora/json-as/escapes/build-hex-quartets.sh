#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
baseline=${1:?baseline as-simd revision}
out=build/hex-quartets
mkdir -p "$out"
prior=$(mktemp -d "$out/.prior.XXXXXXXX")
trap 'rm -r -- "$prior"' EXIT
git archive "$baseline" transform/lib transform/package.json assembly | tar -xf - -C "$prior"
node corpora/json-as/escapes/check-hex-quartets.mjs "$out/check"
for arch in ${2:-$(node -p 'process.arch')}; do
  for engine in v8 jsc wago; do
    dir="$out/$arch/$engine"
    mkdir -p "$dir"
    for variant in prior default; do
      case "$variant" in
        prior) transform="$prior/transform" ;;
        default) transform=transform ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        corpora/json-as/escapes/hex-quartets.ts --config none --disable simd --exportRuntime \
        -O3 --transform "./$transform" -o "$dir/$variant.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$variant.wasm"
    done
    if cmp -s "$dir/prior.wasm" "$dir/default.wasm"; then
      echo "expected packed hex for $arch $engine" >&2
      exit 1
    fi
  done
done
