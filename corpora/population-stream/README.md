# Standalone bitmap population reductions

These AssemblyScript kernels count cardinality, Hamming distance, and
masked intersection cardinality. They use ordinary SIMD loads and
count each 64-bit lane. The transform recognizes the scalar total
and groups the read-only loop when it can prove the full input spans.

The SIMD schedule keeps four byte-count accumulators and widens after
31 updates per accumulator. A byte can hold at most 248 before the
flush. The GP schedule counts packed 64-bit words with two independent
totals. The mixed schedule alternates the two on consecutive vectors.
The original loop handles the tail and any span that may trap.

The paired control disables the new scheduling pass. The handwritten
baseline uses direct GP word loads and scalar population counts.
The checker uses an independent byte oracle and covers zero blocks,
unaligned spans, overlap between inputs, group boundaries, and traps.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/population-stream/run.sh build "$arch"
atock -t bench -d 'as-simd: standalone bitmap population counts' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/population-stream/run.sh measure "$arch"
out="build/population-stream/$arch"
node corpora/population-stream/report.mjs "$out/results" "$out"
```

Set `AS_SIMD_POPULATION_STREAM=simd`, `gp`, or `mixed` to force
a schedule. Set it to `0` to isolate the pass. For AMD64, cross-build
the Wago runner with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and
stage the compiled Wasm, input, runner, and measurement scripts
on the target. Throughput uses the length of one input stream.

## Selected schedules

The ARM64 V8 and JavaScriptCore profiles batch in SIMD. ARM64 Wago
uses the mixed schedule for cardinality and SIMD for the two-input
operations. On AMD64, JavaScriptCore and Wago use GP counts. V8
uses GP counts for cardinality and the mixed schedule for the
two-input operations.

At 1 MiB, the ranges cover the three kernels using their selected
schedules. Throughput comes from the direct stock SIMD pairs.

| Host | Runtime | MiB/s | vs. stock SIMD | vs. previous transform | vs. handwritten GP |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 52,690–99,688 | 2.15–3.87× | 2.02–3.90× | 2.15–2.86× |
| M4 Max | JavaScriptCore | 52,791–100,524 | 2.16–3.85× | 2.11–3.79× | 2.24–3.23× |
| M4 Max | Wago | 36,739–42,718 | 1.93–2.02× | 1.58–1.81× | 1.66–2.07× |
| Ryzen 5950X | V8 | 24,960–41,786 | 1.53–1.91× | 1.30–2.16× | 1.21–1.31× |
| Ryzen 5950X | JavaScriptCore | 24,977–50,273 | 1.58–2.52× | 1.40–2.56× | 1.37–1.61× |
| Ryzen 5950X | Wago | 19,372–34,419 | 1.68–2.13× | 1.26–1.92× | 1.56–1.71× |

Run `sh corpora/population-stream/run.sh verify-profile "$arch"`
under `atock -t test` after building the comparisons. It checks the
default kernels against the exact measured instruction bodies and
reruns the independent oracle.

[M4 per-kernel report](results/arm64.md) ·
[M4 raw samples](results/arm64-samples.tar.gz) ·
[Ryzen per-kernel report](results/x64.md) ·
[Ryzen raw samples](results/x64-samples.tar.gz).
