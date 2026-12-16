# Thresholded morphology as packed bits

The source emits packed masks after a horizontal opening or closing,
or after testing a three-pixel neighborhood. For an ordered threshold,
minimum and maximum become AND and OR on the classification bits.
The mapping reverses for a less-than test such as `x < 32`.

`AS_SIMD_STENCIL_MASKS=bits` classifies the main vector and the
remaining bytes with SIMD. It joins the two masks into one integer
and evaluates the shifted stencil in GP registers. The `packed`
schedule combines the two halfword predicate vectors before one
byte-lane bitmask. Both schedules reuse the existing five-input
factoring for the opening and closing pattern.

The matcher proves that every read is a non-atomic vector load at a
constant offset from one local address in private Wasm memory32. It
loads the main 16 bytes and exactly as many trailing bytes as the source
stencil needs. It keeps the original store order. The checker uses a
scalar min/max oracle and verifies the final readable byte and writes
before a trap. The handwritten profile uses the same SIMD and GP split.

```sh
arch=arm64                    # x64 on Ryzen
out="build/stencil-masks/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- npm run build:transform
atock -t test -- sh corpora/morphology-stages/build-masks.sh "$arch" "$out"
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: thresholded image stencils' -e 2m -- \
  sh corpora/measure-paired-streams.sh "$out" morphology-stencil-masks "$revision" bits packed
node corpora/morphology-stages/report-masks.mjs "$out"
```
