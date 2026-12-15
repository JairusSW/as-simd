# Thresholded byte windows without Wasm SIMD

The AssemblyScript fixtures apply a constant threshold after a three-,
four-, or five-tap minimum or maximum. They cover unsigned image masks
and signed signal gates in both comparison directions.

The optimizer compares each source byte once. It combines adjacent
comparison flags in 64-bit words and expands the flags to byte masks
only at the store. The signed cases flip each input byte's sign bit
before the unsigned comparison, and the descending comparisons
complement the final mask. A whole-span guard allows the rolling part
to carry flags across groups. Short spans, hazardous overlaps and the
final vectors use exact reads in the original iteration order.
The high word is checked before either half changes memory.

The profiles compare stock AssemblyScript SIMD, the boxed polyfill,
the previous SIMD-free optimizer with threshold-window streaming off,
and the new packed schedule. Build and check them with:

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/threshold-windows/run.sh build "$arch"
atock -t bench -d 'as-simd: threshold windows' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/threshold-windows/run.sh measure "$arch"
node corpora/threshold-windows/report.mjs "build/threshold-windows/$arch/results"
```

For Ryzen, cross-build the x64 runner with `GOOS=linux GOARCH=amd64
CGO_ENABLED=0`, then stage the runner, input, Wasm modules, and timing
scripts on an AMD64 host with Node and Bun. The build validates the
SIMD-free artifacts with Wasm SIMD disabled. The native and new packed
profiles run the end-of-memory trap tests. The boxed profiles use
owned memory to keep tested bytes separate from their heap allocations.
