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

The V8 and JavaScriptCore speed profiles on ARM64 and AMD64 and the ARM64
Wago profile select the packed schedule automatically for these expressions
in SIMD-free builds. `AS_SIMD_WORD_BINARY_MORPHOLOGY=0` disables it. AMD64
Wago retains its previous lowering for extrema followed by a threshold. The pinned Ryzen
Wago run produced different output on the five-tap shadow mask at group
widths 1, 2, and 4, so those runs supply correctness evidence only.

At 1 MiB on Ryzen, the four packed kernels reached 4,546–7,020 MiB/s on
V8 and 3,541–5,259 MiB/s on JavaScriptCore in the direct stock SIMD
comparisons. The packed path reached 74–179× the previous SIMD-free
optimizer in separate paired runs. Stock SIMD still leads these
SIMD-free builds.
[Ryzen report](results/x64-report.md) · [Ryzen samples](results/x64-samples.tar.gz).

At 1 MiB on M4 Max, the packed kernels reached 6,245–10,347 MiB/s on V8,
7,299–11,180 MiB/s on JavaScriptCore, and 5,508–9,523 MiB/s on Wago in
direct comparisons with stock SIMD. On Wago that reached 0.79–0.86×
stock SIMD and 156–167× the previous SIMD-free optimizer.
[M4 report](results/arm64-report.md) · [M4 samples](results/arm64-samples.tar.gz).

### Newer Wago on Ryzen

Wago at `24fb516f5ea708a2db61fe62fc0898e354b38b91` passed all four packed
kernels at both input sizes on the same Wasm used by the older build.
The standalone shadow-mask check found the first wrong byte at offset
10,433 in the older build. Replacing the final mask expansion with
multiplication and inverting the flags before expansion both left that
failure in place. The AMD64 Wago default still uses the previous
lowering to preserve compatibility with older runtimes.

At 1 MiB, the newer Wago run reached 3,748–5,528 MiB/s, or 205–234× the
previous SIMD-free optimizer and 0.40–0.53× stock SIMD. To reproduce
it, set `AS_SIMD_WAGO_REVISION=24fb516f5ea708a2db61fe62fc0898e354b38b91`
when building the x64 runner and when running
`run.sh measure-wago x64` on the Ryzen host. In a project targeting that
revision, `AS_SIMD_WORD_BINARY_MORPHOLOGY=2` selects the measured
schedule when compiling without Wasm SIMD.
[Ryzen Wago report](results/x64-wago-main-report.md) ·
[Ryzen Wago samples](results/x64-wago-main-samples.tar.gz).

### Native SIMD threshold windows

The native transform can reuse a byte comparison across a window of
three to five adjacent pixels or samples. The SIMD tree keeps the
comparison vectors in registers, carries overlapping partial minima
or maxima, and combines them with Boolean operations. It requires
matching signedness between the comparison and the extrema. The
experimental GP-mask schedule instead combines the lane flags in an
integer register and expands them back to vector bytes before the store.

At 1 MiB the SIMD tree measured as follows across the four fixtures:

| Runtime | Tree MiB/s per input | vs. stock SIMD | vs. previous transform |
| --- | ---: | ---: | ---: |
| M4 V8 | 33,386–47,268 | 1.13–1.38× | 1.00–1.36× |
| M4 JavaScriptCore | 33,386–45,578 | 1.17–1.97× | 1.00–1.23× |
| Ryzen V8 | 27,278–34,796 | 1.43–1.78× | 1.08–1.58× |
| Ryzen JavaScriptCore | 15,959–23,426 | 0.81–1.03× | 0.70–0.95× |

The tree is the default for eligible extrema comparisons on Ryzen V8
and for four- and five-tap comparisons on M4 V8 and JavaScriptCore.
The existing M4 three-tap schedule stays in place. The Ryzen
JavaScriptCore profile retains its previous schedule. The GP-mask
variant measured 0.45–0.76× stock SIMD at this size. Its extra
conversions between the register classes cost more than the scalar
Boolean operations saved.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/threshold-windows/native.sh build "$arch"
atock -t bench -d 'as-simd: native threshold windows' -e 2m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/threshold-windows/native.sh measure "$arch"
node corpora/threshold-windows/report-native.mjs "build/native-threshold-windows/$arch/results"
```

Use `AS_SIMD_NATIVE_BINARY_MORPHOLOGY=0` to disable the pass or
`tree4` and `mask4` to select the measured alternatives explicitly.
The build checks output bytes, aliases, tails, and writes before a trap
against the independent scalar oracle.
[M4 native report](results/arm64-native-report.md) · [Ryzen native report](results/x64-native-report.md).
