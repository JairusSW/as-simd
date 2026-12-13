#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
base=6ba5fee1
fixture=fp16
case "${1:-decode}" in
  decode) ;;
  encode) base=b5489b87; fixture=fp16-encode ;;
  *) exit 2 ;;
esac
previous="$out/$fixture-previous"
mkdir -p "$previous/corpora/float-formats"
git archive "$base" assembly/float | tar -xf - -C "$previous"
cp "corpora/float-formats/bench-$fixture.ts" "$previous/corpora/float-formats/"
for schedule in simd swar; do
  mode="$fixture-$schedule"
  dir="$out/$mode"
  mkdir -p "$dir"
  simd=--enable
  if [ "$schedule" = swar ]; then simd=--disable; fi
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-$fixture.ts" --config none "$simd" simd -O3 \
      --exportRuntime -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    if [ "$schedule" = swar ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    fi
  done
done
if [ "$fixture" = fp16-encode ]; then
  # Compare both scalar schedules under the same fixture and compiler.
  branch="$out/fp16-encode-branch-source"
  dir="$out/fp16-encode-branch-swar"
  mkdir -p "$branch/corpora/float-formats" "$dir"
  git archive b5be89ab assembly/float | tar -xf - -C "$branch"
  cp corpora/float-formats/bench-fp16-encode.ts "$branch/corpora/float-formats/"
  cp "$out/fp16-encode-swar/prior.wasm" "$dir/prior.wasm"
  node_modules/.bin/asc "$branch/corpora/float-formats/bench-fp16-encode.ts" \
    --config none --disable simd -O3 --exportRuntime -o "$dir/packed.wasm" -t "$dir/packed.wat"
  wasm-tools validate --features all,-simd,-relaxed-simd "$dir/packed.wasm"
fi
node corpora/float-formats/input.mjs "$out/$fixture-input.bin" "$fixture"
