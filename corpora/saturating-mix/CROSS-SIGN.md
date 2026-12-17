# Saturating PCM and luma with mixed signedness

These AssemblyScript loops widen byte or halfword inputs, perform exact
arithmetic, and narrow into the destination format. The inputs model PCM
samples, unsigned levels, and image deltas. Both vector halves must read
the same inputs with the same signedness and lane order. Addition also
allows the high half to swap the operands.

`AS_SIMD_CROSS_SIGN_SATURATION=1` enables the narrow-lane rewrite in
native and SIMD-free speed builds. For example, adding an unsigned
level to signed PCM can saturate in unsigned lanes after flipping the
PCM sign bit. Flipping the result's sign bit converts it back to signed
PCM. The SIMD-free build applies the same identities before lowering
the lane operations into packed words. Set
`AS_SIMD_WORD_WIDENED_SATURATION=1` to request the SIMD-free narrowing
pass explicitly.

The build compares stock SIMD, the previous optimizer, handwritten
narrow arithmetic, automatic native code, the direct polyfill, and
both optimized SIMD-free builds. The oracle covers every byte pair
and signed and unsigned halfword boundaries. The build also checks the
generated instruction shapes, aliases, tails, and writes before traps.

```sh
arch=arm64
input=build/twitter.min.json
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$input"
atock -t build -d 'as-simd: cross-sign saturation builds' -- env "PATH=$PATH" sh -ec '
  npm run build:transform
  sh corpora/saturating-mix/cross-sign.sh "$1" build "$2"
  sh corpora/saturating-mix/cross-sign.sh "$1" runner
' sh "$arch" "$input"
atock -t bench -d 'as-simd: cross-sign saturation' -e 5m -- \
  env "PATH=$PATH" AS_SIMD_BUN="$(command -v bun)" sh corpora/saturating-mix/cross-sign.sh "$arch" measure
node corpora/saturating-mix/cross-sign.mjs report "build/cross-sign/$arch"
```
