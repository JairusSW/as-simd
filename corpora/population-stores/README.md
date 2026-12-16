# Ordered bitmap stores and population counts

The three AssemblyScript kernels write an intersection, difference, or
union bit plane and count the output bits in the same loop. The
transform reuses each vector from its store and batches its counts
across iterations. All three schedules load both inputs before the
corresponding full-width store and keep the original iteration order.
Calls that may trap use the original loop, preserving the writes
that precede the trap.

The control uses the same AssemblyScript and disables the new pass.
The handwritten implementation keeps four SIMD byte accumulators
and flushes every 124 vectors. The checker verifies output bytes and
counts independently, including forward and backward overlap, batch
tails, and traps on either input or the destination.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/population-stores/run.sh build "$arch"
atock -t bench -d 'as-simd: bitmap stores and counts' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/population-stores/run.sh measure "$arch"
out="build/population-stores/$arch"
node corpora/population-stores/report.mjs "$out/results" "$out"
```

The default speed profile uses SIMD batching on ARM64 and in Wago on AMD64.
On AMD64, V8 and JavaScriptCore alternate GP and SIMD counts. With the compiled
profiles present, run `sh corpora/population-stores/run.sh verify-profile "$arch"`
to compare the default Wasm byte for byte with the measured schedule.

[M4 paired results](results/arm64.md) and [raw samples](results/arm64-samples.tar.gz)
cover 64 KiB and 1 MiB input planes. The default delivered 1.27–1.44× stock SIMD
on V8, 1.49–2.47× on JavaScriptCore, and 1.65–1.77× on Wago. The mixed
schedule reached 1.05–1.09× the handwritten code at 64 KiB on V8.
V8's SIMD schedule reached 0.99× the handwritten code at 1 MiB.

[Ryzen 5950X paired results](results/x64.md) and [raw samples](results/x64-samples.tar.gz)
show mixed batching at 1.31–1.36× stock SIMD on V8 and 1.31–1.59× on
JavaScriptCore. It reached 1.14–1.26× the handwritten code on V8 and
1.11–1.27× on JavaScriptCore. Wago's SIMD schedule reached 1.34–1.38×
stock SIMD and 0.98–1.03× the handwritten code. One noisy 64 KiB V8
intersection comparison reached 0.97× the matched transform control.

Set `AS_SIMD_POPULATION_STORES=simd`, `gp`, or `mixed` to
force a schedule, or use `0` to disable batching. GP counts still use SIMD
loads, Boolean arithmetic, and stores. For AMD64, cross-build the Wago runner with
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and stage the compiled Wasm,
input, runner, and measurement scripts. The reported rate counts one
input plane's bytes.

## Scalar word stores

The experimental `words` schedule computes and stores two 64-bit
words per output vector. It loads both inputs for both words before
either store and uses separate GP popcount totals for the two halves.
`mixed-words` alternates these word stores with native SIMD stores
and batches the SIMD counts. `staged-words` moves the scalar reads
ahead of the neighboring SIMD store when the buffer spans rule out
forward overlap. Potential traps use the original full-width stores.

The benchmark compares stock SIMD, handwritten SIMD, and the existing
all-SIMD and mixed-count schedules at aligned and one-byte-shifted
buffer addresses. The source uses ordinary AssemblyScript SIMD.

| Host | Engine | Schedule | MiB/s at 1 MiB | vs. stock SIMD | vs. default as-simd |
| --- | --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | Mixed words | 24,964 | 1.02× | 0.81× |
| M4 Max | JavaScriptCore | Mixed words | 26,358 | 1.07× | 0.59× |
| M4 Max | Wago | Staged words | 20,952 | 1.36× | 0.80× |
| Ryzen 5950X | V8 | Mixed words | 14,233 | 0.92× | 0.71× |
| Ryzen 5950X | JavaScriptCore | Mixed words | 21,308 | 1.34× | 0.96× |
| Ryzen 5950X | Wago | Staged words | 10,735 | 1.41× | 0.98× |

Ratios are geometric means across the three kernels, both sizes, both
placements, and both execution orders. On Wago, staging improved
the mixed-word schedule by about 9% against the common control on both
hosts. Splitting work into GP words removes register transfers on those
iterations and increases the number of loads and stores. The existing
schedules remain the defaults.
[M4 Max reports and raw samples](results/word-schedules/239a6944/arm64) ·
[Ryzen reports and raw samples](results/word-schedules/239a6944/x64).

Both captures use AssemblyScript 0.28.20, Node 26.4.0, Bun 1.4.0, and
Wago `227dfd64`. The M4 shell reported a parse error after the final
capture because its script changed during the run. All 200 expected
receipts replayed with matching inputs, module hashes, and buffer phases.

```sh
arch=arm64
export AS_SIMD_POPULATION_STORE_EXPERIMENT=1
atock -t build -- npm run build:transform
atock -t test -- sh corpora/population-stores/run.sh build "$arch"
atock -t bench -d 'as-simd: scalar and SIMD bitmap stores' -- \
  sh corpora/population-stores/run.sh measure "$arch"
out="build/population-store-schedules/$arch"
for phase in 0 1; do
  AS_SIMD_PAIRED_PHASE="$phase" node corpora/population-stores/report.mjs "$out/phase-$phase" "$out"
done
```
