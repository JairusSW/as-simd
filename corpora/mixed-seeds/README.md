# Shared SIMD seeds for GP hash loops

The three AssemblyScript programs combine two 64-bit input streams
and apply a two-multiply hash finalizer to each lane. The stock build
uses SIMD throughout. The control alternates SIMD and GP iterations,
loading both inputs in SIMD and extracting their lanes independently.
The automatic build performs the seed arithmetic in SIMD first and
extracts just the two completed seed words. The handwritten build
expresses that schedule directly.

`AS_SIMD_MIXED_WORD_SEED=1` enables this lowering within the mixed
vector-memory schedule. The matcher accepts a closed tree over two
vector loads with bitwise operations, 64-bit add or subtract, and
constants. Local writes stay outside the seed. The build checks
the transfer counts and runs a scalar oracle across unaligned input,
overlap, and the writes before a memory trap.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/mixed-seeds/run.sh build "$arch"
atock -t bench -d 'as-simd: mixed SIMD seed comparisons' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/mixed-seeds/run.sh measure "$arch"
out="build/mixed-seeds/$arch"
node corpora/mixed-seeds/report.mjs "$out/results" "$out"
```

For AMD64, cross-build the runner with
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and stage the Wasm, input,
runner, and benchmark scripts on the target before measuring.
Throughput counts the length of one input stream.

## M4 Max

At 1 MiB, the automatic builds halved the number of lane extractions
in the mixed loop. Rates use the direct stock SIMD pairs. Each speedup
uses a separate paired comparison.

| Runtime | MiB/s | vs. stock SIMD | vs. separate SIMD inputs | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 15,460–16,315 | 1.75–1.79× | 0.98–1.01× | 1.16–1.22× |
| JavaScriptCore | 15,262–16,016 | 1.44–1.47× | 1.05–1.08× | 1.00× |
| Wago | 13,385–13,818 | 1.42–1.44× | 1.10× | 1.07–1.08× |

[Per-kernel results](results/arm64.md) · [Raw samples](results/arm64-samples.tar.gz).

## Ryzen 9 5950X

| Runtime | MiB/s at 1 MiB | vs. stock SIMD | vs. separate SIMD inputs | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 9,208–9,482 | 1.66–1.88× | 1.02–1.05× | 1.26–1.44× |
| JavaScriptCore | 6,081–6,122 | 1.36–1.37× | 1.08–1.12× | 0.99–1.00× |
| Wago | 7,208–7,449 | 1.11–1.13× | 1.08–1.12× | 1.01–1.04× |

[Per-kernel results](results/x64.md) · [Raw samples](results/x64-samples.tar.gz).

## Previous default versus selected schedule

The paired control uses the previous tuned transform with automatic
seed composition disabled. The new defaults select the shared seed
for ARM64 V8, JavaScriptCore, and Wago and for AMD64 JavaScriptCore.
The verification command checks the chosen Wasm byte for byte and
reruns the output and trap checks for every runtime. The AMD64 capture
forced the shared seed on all three engines. To reproduce that capture,
set `AS_SIMD_MIXED_WORD_SEED=1` on the `verify-selected` command.

```sh
atock -t test -- sh corpora/mixed-seeds/run.sh verify-selected "$arch"
atock -t bench -d 'as-simd: selected SIMD seed comparisons' -e 2m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/mixed-seeds/run.sh measure-selected "$arch"
out="build/mixed-seeds-selected/$arch"
node corpora/mixed-seeds/report.mjs "$out/results" "$out" selected
```

On M4 at 1 MiB, the selected profiles reached 1.78–1.82× the previous
default on V8, 1.46–1.49× on JavaScriptCore, and 1.43–1.44× on Wago.
[M4 per-kernel results](results/arm64-selected.md) ·
[Raw samples](results/arm64-selected-samples.tar.gz).

On Ryzen at 1 MiB, JavaScriptCore reached 6,124–6,211 MiB/s and
1.32–1.33× the prior default. The shared seed reached 0.94–0.97× the
prior V8 default and 0.95–1.00× the prior Wago default. Those two AMD64
profiles select their earlier schedules.
[Ryzen per-kernel results](results/x64-selected.md) ·
[Raw samples](results/x64-selected-samples.tar.gz).

## Interleaving two-input seeds

The guarded pipeline alternates a GP block with a SIMD block. The
`vector` schedule computes the next vector result before the current
block's GP stores. The `ahead` schedule moves only the next vector's
seed and finishes the vector hash after both GP lanes. The `serial`
schedule uses the same span guard, loop width, and SIMD/GP split in
original block order. This isolates the effect of moving work.
The `words` comparison keeps SIMD for the seeds and result stores
and performs every hash multiply in GP registers.

The guard starts at 128 vectors and checks the full buffers and their
forward read order. Each store commits in original order. The scalar
oracle covers the cutoff, unaligned pointers, identical and overlapping
buffers, and writes before a trap. Enable a schedule with
`AS_SIMD_SHARED_SEED_PIPELINE=serial`, `vector`, `ahead`, or `words`.

The following Ryzen results at 1 MiB cover all three kernels.
Throughput comes from the
stock SIMD pairs. Each speedup uses its own paired comparison.

| Runtime and schedule | MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8, seed ahead | 9,134–9,293 | 1.73–1.96× | 0.97–1.02× | 1.35–1.53× |
| JavaScriptCore, GP multiplies | 7,297–7,682 | 1.69–1.79× | 1.24–1.27× | 1.24–1.30× |
| Wago, seed ahead | 6,916–7,289 | 1.18–1.21× | 0.98–1.09× | 1.05–1.14× |

The two mixed pipelines improved on their serial controls by up to 6%
on V8 and 9% on Wago. On JavaScriptCore, moving every multiply to GP
gave the larger gain. The x64 JavaScriptCore speed profile selects
`words` for eligible loops. V8 and Wago retain their prior defaults.
Set `AS_SIMD_SHARED_SEED_PIPELINE=0` to isolate the previous lowering.
The shipped JavaScriptCore module matches the timed build byte for
byte. All six x64 deployment-cohort profiles kept their previous
Wasm bytes.
[Per-kernel rates, samples, and build hashes](results/pipeline-x64/).

```sh
arch=x64
atock -t build -- env PATH="$PATH" GOPATH="$(go env GOPATH)" \
  GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -ec '
  npm run build:transform
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh build/seed-runner
  for schedule in vector ahead words; do
    sh corpora/mixed-seeds/run.sh build-pipeline "$1" "$schedule"
    module="build/mixed-seed-pipeline-$schedule/$1"
    mkdir -p "$module/runner"
    cp build/seed-runner/wago "$module/runner/wago"
    git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$module/input.bin"
  done
' sh "$arch"
atock -t bench -d 'as-simd: shared seed schedules' -e 3m -- env PATH="$PATH" sh -ec '
  for schedule in vector ahead words; do
    sh corpora/mixed-seeds/run.sh measure-pipeline "$1" "$schedule"
  done
' sh "$arch"
for schedule in vector ahead words; do
  module="build/mixed-seed-pipeline-$schedule/$arch"
  node corpora/mixed-seeds/report.mjs "$module/results" "$module" pipeline
done
```
