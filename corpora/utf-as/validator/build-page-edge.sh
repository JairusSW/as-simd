#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
baseline=${1:?baseline as-simd revision}
arches=${2:-$(node -p 'process.arch')}
out=build/utf-page-edge
mkdir -p "$out/source"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$out/source"
cp corpora/utf-as/packed-words/scratch-entry.ts "$out/source/entry.ts"
prior=$(mktemp -d "$out/.prior.XXXXXXXX")
trap 'rm -r -- "$prior"' EXIT
git archive "$baseline" transform/lib transform/package.json assembly | tar -xf - -C "$prior"
entry="$out/source/entry.ts"
asc=node_modules/.bin/asc
"$asc" "$entry" --config none --enable simd --exportRuntime -O3 -o "$out/native.wasm"
for arch in $arches; do
  for engine in v8 jsc wago; do
    for profile in prior bounded; do
      case "$profile" in
        prior) transform="$prior/transform" ;;
        bounded) transform=transform ;;
      esac
      module="$out/$arch-$engine-$profile.wasm"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$entry" --config none --disable simd --exportRuntime -O3 --transform "./$transform" -o "$module"
      wasm-tools validate --features all,-simd,-relaxed-simd "$module"
    done
    printf '%s %s\n' "$arch" "$engine"
    node corpora/utf-as/validator/check-page-edge.mjs "$out/native.wasm" "$out/$arch-$engine-bounded.wasm" \
      "$out/$arch-$engine-prior.wasm"
  done
done
