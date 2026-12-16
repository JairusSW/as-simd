# SIMD opening and closing

[Thresholded opening and closing with packed SIMD and GP masks](masks.md)

A three-tap erosion followed by a three-tap dilation can remove a
small bright feature. The reverse sequence can fill a small dark
gap. The corpus covers adjacent byte samples, one channel in
interleaved RGBA pixels, signed 16-bit height samples, and unsigned
32-bit depth samples.

The direct stencil finds the extremum of three overlapping, opposite
extrema. For a closing on five samples `a` through `e`, the direct
expression is:

```text
min(max(a,b,c), max(b,c,d), max(c,d,e))
```

The center belongs to all three windows. Distributing minimum over
maximum and factoring the two remaining overlaps gives:

```text
max(max(c,min(a,d)), min(b,max(d,e)))
```

Opening swaps the two operations. Both forms use the same five inputs.
The factored expression uses five extrema where the direct version uses
eight. The transform recognizes equivalent operand orders, signed or
unsigned integer lanes, and input loads shared through compiler locals.
It retains live local assignments, skips shared-memory loads, and adds
no reads beyond the original addresses.

The corpus checks the transformed opcode counts and compares all four
builds with an independent scalar oracle. The checks cover unaligned
buffers, in-place and partial overlap, zero iterations, and writes
committed before a memory trap. The timed controls are stock SIMD,
as-simd with the fusion disabled, and a handwritten five-extrema loop.

Speed builds targeting ARM64 or AMD64 with V8, JavaScriptCore, or Wago
enable the fusion automatically. Set `AS_SIMD_MORPHOLOGY_STAGES=0` to
isolate its contribution. The tuned defaults match the measured modules
byte for byte.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/morphology-stages/run.sh build "$arch"
atock -t bench -d 'as-simd: overlapping SIMD morphology' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/morphology-stages/run.sh measure "$arch"
node corpora/morphology-stages/report.mjs "build/morphology-stages/$arch/results"
```

For AMD64, cross-build with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0`,
then stage the modules, input, runner, and scripts on the benchmark
host. The runner checks Wago against stock SIMD before sampling.

Use `atock -t test -- sh corpora/morphology-stages/run.sh verify-swar "$arch"`
to check the same source with the direct polyfill and optimized SWAR.
This command uses `wasm-tools` to validate both builds with SIMD
disabled. The check uses the stub runtime so its trap fixture at the
end of linear memory stays clear of allocator metadata.

## Packed morphology with SIMD disabled

The SIMD-free optimizer recognizes the same three overlapping extrema
in counted buffer loops. It computes each result with packed lane
comparisons in two 64-bit words. The direct schedule reads the source
words at their stencil offsets. The rolling schedule retains one or
two source words between output vectors and reconstructs shifted words
with integer shifts.

The rolling path checks both complete spans and their overlap before
reading ahead. It leaves the last vector to the direct schedule, which
also handles potentially overlapping writes and trapping spans.
The source-level pass preserves the original loop for threaded and
memory64 builds.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/morphology-stages/run.sh build-packed "$arch"
atock -t bench -d 'as-simd: packed morphology' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/morphology-stages/run.sh measure-packed "$arch"
node corpora/morphology-stages/report.mjs "build/morphology-packed/$arch/results" packed
```

Packed measurements compare both schedules against stock SIMD, the
existing SIMD-free transform, and handwritten packed code. The capture
calls the rolling profile `auto`. The build checks all five profiles
against the scalar oracle in the stub runtime and compiles the timed
modules with the incremental runtime.

### Packed results on M4 Max

These are the direct schedule's ranges over the four kernels at 1 MiB.
Each throughput range uses the stock-SIMD pairs.

| Engine | Packed MiB/s | vs. existing SIMD-free transform | vs. handwritten packed | vs. stock SIMD |
|---|---:|---:|---:|---:|
| V8 | 2,289–2,409 | 69.00–73.30× | 0.94–1.00× | 0.11× |
| JavaScriptCore | 2,568–2,839 | 59.08–62.28× | 0.96–0.99× | 0.11–0.12× |
| Wago | 2,249–2,695 | 78.22–95.82× | 0.96–1.05× | 0.32–0.35× |

The large ratios are against the previous SIMD-free path, which
materializes intermediate vectors. The new path keeps the stencil in
packed words. For example, V8's prior byte-opening module contains five
allocator calls per block. The direct packed module contains no calls
in the exported kernel. Direct loads generally fared better than rolling words
on this host. Tuned ARM64 SIMD-free speed builds select the direct
schedule automatically.
[M4 packed results](packed-results/arm64.md) ·
[M4 packed samples](packed-results/arm64-samples.tar.gz).

### Packed results on Ryzen 9 5950X

| Engine | Packed MiB/s at 1 MiB | vs. existing SIMD-free transform | vs. handwritten packed | vs. stock SIMD |
|---|---:|---:|---:|---:|
| V8 | 1,225–1,566 | 68.48–77.16× | 0.97–1.01× | 0.09–0.11× |
| JavaScriptCore | 928–1,578 | 51.73–89.66× | 1.01–1.45× | 0.07–0.11× |
| Wago | 977–1,099 | 83.72–93.30× | 0.79–1.02× | 0.13–0.16× |

Tuned AMD64 SIMD-free speed builds select direct loads for V8 and
JavaScriptCore. Wago uses rolling words for four-byte stencil strides.
At 1 MiB, those two Wago kernels reached 1,095 and 1,099 MiB/s with
rolling words, compared with 988 and 975 MiB/s with direct loads.
Use `AS_SIMD_WORD_MORPHOLOGY_STAGES=0` for the previous path or
`rolling` to try shifted windows for every eligible loop.
[Ryzen packed results](packed-results/x64.md) ·
[Ryzen packed samples](packed-results/x64-samples.tar.gz).

## Ryzen 9 5950X

The table summarizes the four kernels at 1 MiB. Throughput is from the
direct pair with stock SIMD. Each speedup is the median of paired ratios.

| Engine | Optimized MiB/s | vs. stock SIMD | vs. matched transform | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 19,124–20,365 | 1.06–1.10× | 1.03–1.06× | 1.00× |
| JavaScriptCore | 19,607–20,415 | 1.17–1.24× | 1.04× | 1.00–1.09× |
| Wago | 14,660–15,043 | 1.63–1.72× | 1.22–1.33× | 1.34–1.42× |

[Ryzen results](results/x64-report.md) · [Ryzen samples](results/x64-samples.tar.gz).

## M4 Max

| Engine | Optimized MiB/s at 1 MiB | vs. stock SIMD | vs. matched transform | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 26,709–29,439 | 1.07–1.09× | 1.07–1.11× | 1.00–1.01× |
| JavaScriptCore | 30,918–32,793 | 1.18–1.23× | 1.11–1.15× | 1.11–1.13× |
| Wago | 8,772–8,954 | 1.01–1.03× | 1.01–1.02× | 0.99–1.01× |

At 64 KiB, JavaScriptCore gained 21–23% over the matched transform on
all four kernels. The automatic V8 and Wago loop bodies match the
handwritten five-extrema versions on M4 Max.
[M4 results](results/arm64-report.md) · [M4 samples](results/arm64-samples.tar.gz).
