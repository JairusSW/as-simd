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
`gp` and `mixed` to select a schedule explicitly.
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

## Portable default

An ordinary build with no architecture or engine flags selects mixed
SIMD and GP iterations. The compiler exposes local constants before
scheduling only in functions with a loop containing a runtime
64-bit shift and at least two 64-bit vector multiplies. The same
default Wasm ran on both hosts. At 1 MiB, the speedups span both kernels.

| Host | Runtime | MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten GP |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 20,369–22,722 | 2.15–2.17× | 2.16× | 1.01–1.16× |
| M4 Max | JavaScriptCore | 16,293–18,977 | 1.46–1.59× | 1.49–1.60× | 0.80–0.89× |
| M4 Max | Wago | 14,776–17,058 | 1.46–1.47× | 1.47× | 1.05–1.14× |
| Ryzen 5950X | V8 | 10,432–11,498 | 1.71–2.01× | 1.71–2.01× | 1.44–1.59× |
| Ryzen 5950X | JavaScriptCore | 6,881–6,950 | 1.51–1.68× | 1.54–1.63× | 0.61–0.85× |
| Ryzen 5950X | Wago | 7,779–8,453 | 1.22–1.46× | 1.27–1.46× | 1.27–1.34× |

All-GP code is faster on JavaScriptCore with the engine-specific
profile. On Ryzen Wago it reached 0.86× stock SIMD on the configurable
hash, which favored mixed scheduling for a portable default.

The 24-program application corpus remained byte-identical across
untuned and engine-specific profiles. The engine-specific runtime-shift
modules, the untuned opt-out, and the SIMD-free shift kernels also
matched the prior build byte-for-byte. The portable default with no
target flag and the explicit `portable` target compiled to the same
module.

Export `AS_SIMD_RUNTIME_SHIFT_PORTABLE=1` before running the commands
above to reproduce the portable build. The captures contain both input
sizes, both measurement orders, and the exact modules.
[M4 portable capture](results/portable-shifts-arm64-samples.tar.gz) ·
[Ryzen portable capture](results/portable-shifts-x64-samples.tar.gz).
