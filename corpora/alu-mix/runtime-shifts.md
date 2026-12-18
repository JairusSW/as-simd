# Runtime shifts in 64-bit SIMD chains

The scheduler can lower a shift by an ordinary `i32` local to a GP
word operation when the vector expression has one load and at least
two wrapping 64-bit lane multiplies. SIMD and scalar Wasm shifts
both mask the count to six bits for this lane width. Repeating a local
read has no side effects. The existing grouped store rules preserve
load-before-store behavior and leave short tails on the original path.

The corpus includes a configurable hash avalanche and a signed-shift
fingerprint for quantized values. The independent BigInt oracle
compares all memory, including offsets that alias, negative and oversized
counts, and writes before an out-of-bounds access. In the mixed
profile, both vector and scalar multiply instructions appear in each
compiled kernel.

The table covers 1 MiB of input with a shift count of 19. Throughput
comes from the stock SIMD pairs. The prior as-simd control has runtime
shift lowering disabled. JavaScript pairs against handwritten GP code
run separately.

| Host | Engine | Selected schedule | MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten GP |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | GP | 19,646–26,406 | 2.11–2.40× | 1.95–2.17× | 1.13–1.14× |
| M4 Max | JavaScriptCore | GP | 20,395–28,311 | 1.87–2.23× | 1.83–2.27× | 1.16× |
| M4 Max | Wago | GP | 14,872–18,716 | 1.51–1.63× | 1.50–1.61× | 1.14–1.18× |
| Ryzen 5950X | V8 | Mixed | 9,923–11,349 | 1.70–1.99× | 1.37–1.68× | 1.43–1.52× |
| Ryzen 5950X | JavaScriptCore | GP | 8,977–13,230 | 1.91–3.11× | 1.91–3.05× | 1.07–1.16× |
| Ryzen 5950X | Wago | Mixed | 7,914–8,395 | 1.25–1.42× | 1.17–1.29× | 1.33–1.35× |

Ryzen ran on logical CPU 2. Its Wago all-GP hash reached 0.72× prior
as-simd at 1 MiB, so that engine selects the mixed schedule. Set
`AS_SIMD_MIXED_RUNTIME_SHIFTS=0` to disable the rewrite or use
`gp` and `mixed` to select a schedule explicitly. Untuned builds
keep their existing schedule.
[M4 raw samples and modules](results/runtime-shifts-arm64-samples.tar.gz) ·
[Ryzen raw samples and modules](results/runtime-shifts-x64-samples.tar.gz).

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/alu-mix/runtime-shifts.sh build "$arch"
atock -t test -- sh corpora/alu-mix/runtime-shifts.sh verify "$arch"
atock -t bench -d 'as-simd: runtime qword shift schedules' -- sh corpora/alu-mix/runtime-shifts.sh measure "$arch"
sh corpora/alu-mix/runtime-shifts.sh report "$arch"
```
