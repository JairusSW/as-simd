# Four-input Boolean synthesis

These AssemblyScript kernels implement a priority overlay, a gated
bitmap difference, and a union that excludes blocked bits. Each reads
four input bit planes and writes one output plane.

The transform searches the expression's sixteen Boolean assignments.
It tries reducing a pair of inputs to one term and splitting on one
input. Both paths reuse the three-input recipe tables. Rewrites must
reduce the operation cost for the selected architecture and preserve
load order and trap behavior. Packed integer expressions can use the
same search with `AS_SIMD_WORD_TERNARY_LOGIC=1` and
`AS_SIMD_FOUR_INPUT_LOGIC=1`.

The stock, matched and automatic builds use the same source. The matched
build turns on three-input synthesis alone. The handwritten build uses
the factored formulas. The checker evaluates Boolean recipes, compares
the output against a scalar oracle, and checks unaligned spans, exact and
shifted overlap, and the writes before a trap.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/four-input-logic/run.sh build "$arch"
atock -t bench -d 'as-simd: four-input Boolean maps' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/four-input-logic/run.sh measure "$arch"
out="build/four-input-logic/$arch"
node corpora/four-input-logic/report.mjs "$out/results" "$out"
```

Set `arch=x64` on an AMD64 host. For cross-building the runner from the
Mac, set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` on the build command.
Stage the Wasm, payload, runner, and measurement scripts on the AMD64
host. The report checks input and Wasm hashes against each paired receipt.
Throughput counts one plane's bytes per call.

## M4 Max results

At 1 MiB, the automatic profile gave the following throughput across all
three kernels. Each speedup uses its own paired comparison.

| Engine | MiB/s | vs. stock SIMD | vs. matched transform | vs. handwritten SIMD |
|---|---:|---:|---:|---:|
| V8 | 19,608–20,458 | 1.00–1.01× | 0.99–1.02× | 1.00× |
| JavaScriptCore | 20,118–21,380 | 1.00–1.01× | 1.00–1.01× | 0.99× |
| Wago | 14,983–15,565 | 1.12–1.24× | 1.01–1.19× | 0.99–1.00× |

[Per-kernel report](results/arm64.md) · [Raw samples](results/arm64-samples.tar.gz).

## Ryzen 9 5950X results

| Engine | MiB/s at 1 MiB | vs. stock SIMD | vs. matched transform | vs. handwritten SIMD |
|---|---:|---:|---:|---:|
| V8 | 12,678–16,814 | 1.01–1.10× | 0.99–1.01× | 1.00–1.01× |
| JavaScriptCore | 15,768–19,144 | 1.12–1.48× | 0.98–1.03× | 1.04–1.22× |
| Wago | 11,740–12,301 | 1.95–2.06× | 1.03–1.14× | 1.81–1.92× |

On AMD64 Wago, all three kernels also cleared 1.5× stock SIMD at 64 KiB.
The Wago speed profiles select four-input synthesis on ARM64 and AMD64.
For V8 and JavaScriptCore, set `AS_SIMD_TERNARY_LOGIC=1` and
`AS_SIMD_FOUR_INPUT_LOGIC=1` to opt in. Set
`AS_SIMD_FOUR_INPUT_LOGIC=0` to isolate the new rewrite. The
`verify-profile` action checks the selected binaries against the measured
modules.

[Per-kernel report](results/x64.md) · [Raw samples](results/x64-samples.tar.gz).
