# Exact comparisons on rounded quotients

The transform can replace `x / d < c` and the other five
floating-point comparisons with tests on the dividend. The divisor
and threshold must be compile-time constants. FP32 and FP64 support
different constants per SIMD lane.

Native speed profiles enable the rule for V8, JavaScriptCore, and
Wago on ARM64 and x64. Set `AS_SIMD_DIV_COMPARISONS=0` to disable it
or `AS_SIMD_DIV_COMPARISONS=1` to also enable scalar comparisons.

The compiler takes the midpoint between the two rounded quotients
where the comparison changes. It scales the exact midpoint by the
divisor magnitude and finds the first qualifying input of the original
width. It accounts for ties to even, subnormals, and overflow. Negative
divisors reverse the input sign, using one SIMD XOR for mixed polarities.
Divisions with zero, infinite, NaN, or runtime divisors keep their
original operation.

The independent oracle uses actual Wasm division on edge inputs and
checks that the dividend is evaluated once, including when it traps.
The benchmark uses a stereo level gate, a mixed-polarity sensor gate,
and a binary64 distance threshold. The automatic profile uses the same
AssemblyScript source as stock SIMD and the matched as-simd control.
The handwritten profile uses independently derived input cutoffs.

```sh
arch=arm64
out=build/div-compare/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/sqrt-compare/check-rule.mjs --division
  sh corpora/div-compare/run.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: rounded division comparisons' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" sh corpora/div-compare/run.sh measure "$1"
  done
' sh "$arch" "$out"
node corpora/div-compare/report.mjs "$out/phase-0" "$out"
node corpora/div-compare/report.mjs "$out/phase-1" "$out" 1
```

Use `arch=x64` on AMD64. Phase 0 aligns the buffers. Phase 1 shifts them
by one byte. The script's `modules` action builds and checks the Wasm
fixtures without building Wago.
`sh corpora/div-compare/run.sh verify "$arch"` checks that the
default emits the measured native modules.

Run `sh corpora/div-compare/archive.sh "$arch"` after both phases to
save the reports, input and module hashes, and compressed raw samples.
The script checks that the reports replay from the archive.

## Results

These are geometric means across the three kernels at 1 MiB. The
throughput columns use the pairs against stock SIMD.

| Host | Engine | Aligned MiB/s | Aligned vs. stock | Shifted MiB/s | Shifted vs. stock |
|---|---|---:|---:|---:|---:|
| M4 | V8 | 46,846 | 1.51× | 42,050 | 1.36× |
| M4 | JavaScriptCore | 48,183 | 1.00× | 45,018 | 1.01× |
| M4 | Wago | 41,376 | 1.67× | 34,687 | 1.42× |
| Ryzen 9 5950X | V8 | 29,381 | 2.16× | 31,374 | 2.20× |
| Ryzen 9 5950X | JavaScriptCore | 30,160 | 1.73× | 29,855 | 1.86× |
| Ryzen 9 5950X | Wago | 27,877 | 1.98× | 27,586 | 2.92× |

Across both sizes and buffer layouts, 44 of 72 cases reached 1.5× stock
SIMD. The automatic profile met or beat handwritten code in 68 cases.
The highest speedup was 4.05× for the 64 KiB sensor feed on Ryzen V8.
M4 JavaScriptCore reached 1.71–1.78× at 64 KiB on aligned buffers, with
roughly equal throughput at 1 MiB.
[Per-kernel reports and raw samples](results/).
