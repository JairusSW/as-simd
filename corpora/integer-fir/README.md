# Fixed-point FIR filters

The transform groups repeated and opposite weights before multiplying.
For example, two terms with coefficient `c` become `c * (a + b)`,
while opposite coefficients become `c * (a - b)`. The rewrite
preserves modular lane arithmetic and leaves the final Q15 rounding
shift after the complete sum. It groups independent reads, so
expressions that call functions or write memory stay in their original
evaluation order.

The rolling schedules also retain overlapping loads between output
groups. In the streaming loop, this reduces the seven-tap and
eight-tap mono PCM filters to four new narrow loads per output vector.
The interleaved four-channel filter uses one new vector load per
output vector. The rolling loop checks both spans and requires them
to be disjoint. The original loop handles aliasing, short spans,
potential traps, and the tail.

The handwritten baseline also groups coefficients and keeps overlapping
taps live. The scalar tests cover full-range integer input, Q15
rounding, aliasing, tails, and writes preceding traps. A separate test
checks the order of imported calls around a trapping load.

The speed profiles use four-vector groups for ARM64 V8 and Wago, and
two-vector groups for ARM64 JavaScriptCore and the three AMD64 runtimes.
Both hosts used AssemblyScript 0.28.20, Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64`. The Ryzen measurements ran on logical CPU 2. At 1 MiB,
the geometric means across the three filters were:

| Host and runtime | Aligned MiB/s | vs. stock | vs. handwritten | Unaligned MiB/s | vs. stock | vs. handwritten |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| M4 Max V8 | 25,881 | 2.28× | 1.62× | 23,762 | 2.18× | 1.52× |
| M4 Max JavaScriptCore | 22,420 | 1.51× | 1.17× | 23,127 | 1.55× | 1.16× |
| M4 Max Wago | 16,198 | 2.06× | 1.47× | 16,261 | 2.07× | 1.46× |
| Ryzen 5950X V8 | 19,966 | 3.79× | 2.13× | 17,197 | 3.24× | 1.96× |
| Ryzen 5950X JavaScriptCore | 17,629 | 1.71× | 1.26× | 15,927 | 1.63× | 1.23× |
| Ryzen 5950X Wago | 9,796 | 1.93× | 1.20× | 9,076 | 1.93× | 1.19× |

V8 and JavaScriptCore pair stock and handwritten SIMD separately.
On Ryzen V8 the aligned 64 KiB interleaved filter reached 37,535 MiB/s,
or 5.56× stock. The lowest selected ratio was 1.39× stock on the M4
JavaScriptCore smoothing filter, which reached 0.98× handwritten in
some cases. [Per-kernel rates, hashes, and raw samples](results).

```sh
arch=arm64
out=build/integer-fir/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-fir/run.sh build "$arch"
atock -t test -- sh corpora/integer-fir/run.sh verify "$arch"
atock -t bench -d 'as-simd: integer FIR comparisons' -e 3m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" sh corpora/integer-fir/run.sh measure "$1"
  done
' sh "$arch" "$out"
node corpora/integer-fir/report.mjs "$out/phase-0" "$out"
node corpora/integer-fir/report.mjs "$out/phase-1" "$out" 1
```

Choose `arch=x64` on AMD64. The benchmark reports output MiB/s
for 64 KiB and 1 MiB output spans.
`AS_SIMD_FACTOR_WEIGHTED_SUMS=0` disables coefficient grouping.
`AS_SIMD_ROLLING_FIR=2` or `4` enables rolling loads across two or
four output vectors per group. Use `0` to disable rolling loads.
