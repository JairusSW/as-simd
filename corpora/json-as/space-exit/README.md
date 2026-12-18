# JSON indentation exits

The strict SIMD cursor in pinned json-as already loads a vector or a
64-bit word while skipping indentation. When a vector contains a
non-space, `AS_SIMD_JSON_SPACE_EXIT=mask` locates the first non-space
with a byte mask and trailing-zero count. The `word` profile transfers
the nonzero half to a GP register and finds the same position there.
Both profiles use the original 64-bit load for a short run after a
newline. The word XOR identifies the first non-space without a second
load.

The transform recognizes the compiled equality scans and scalar
cleanup. It reuses a failed load when every skipped cleanup read
would stay within that load. It preserves the original suffix
if address arithmetic wraps. Both profiles are opt-in.
[Independent byte and word fixtures](../../first-match/repeated).

```sh
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/json-as/space-exit/check.mjs
'
```

The focused fixture checks all UTF-16 values in each of eight lanes,
both callers that specialize their vector and word loops, and
truncated spans at the end of linear memory.
It also builds the mask version with
`AS_SIMD_FIRST_LANE_WORDS=branch`. The general optimizer can replace a
guarded comparison-to-zero and bitmask with the GP lane search.

## Allocation-free splats in the json-as whitespace scanner

The general SIMD-free optimizer can embed lazy integer vector constants
with literal splats as packed words. That allows it to fuse a
scalar-returning mask helper with the load that feeds it. Shadowed
bindings and calls in lazy initializers retain their original evaluation.

This fixture compiles `skipPrettyWhitespace_SIMD` directly from
json-as at `4bbe5d86`. The wrapper runs that scanner over UTF-16
indentation runs followed by delimiters. It checks whitespace and
non-whitespace at scalar and vector boundaries, then instruments
the Wasm allocator with the lazy constants already initialized.
Enabling the pass takes the SIMD-free scanner from 20,875 vector
allocations to zero per 64 KiB of indentation.
[AssemblyScript wrapper](constant-splats.ts).

At 1 MiB with aligned buffers, the scanner measured the following
MiB/s of input. Each multiplier compares the two SIMD-free builds.

| Host | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max | 3,671 (32.74×) | 3,799 (28.03×) | 2,806 (30.73×) |
| Ryzen 9 5950X | 2,057 (52.04×) | 2,063 (44.92×) | 1,705 (55.81×) |

Across 64 KiB and 1 MiB and both input placements, optimized
SWAR reached 0.30–0.33× upstream SIMD on the M4 and 0.13–0.22× on
Ryzen. These timings cover indentation scanning on the pinned
source, with a deterministic mixture of short and long UTF-16 runs.
[M4 samples and module hashes](results/constant-splats/arm64) ·
[Ryzen samples and module hashes](results/constant-splats/x64).

```sh
arch=arm64
atock -t test -- sh -ec 'npm run build:transform && sh corpora/json-as/space-exit/constant-splats.sh build "$1"' sh "$arch"
atock -t bench -d 'as-simd: json-as indentation splats' -e 3m -- \
  sh corpora/json-as/space-exit/constant-splats.sh measure "$arch"
for phase in 0 1; do
  node corpora/json-as/space-exit/report-constant-splats.mjs "build/json-constant-splats/$arch" "$phase"
done
```

Use `arch=x64` on AMD64. The profiles compare upstream SIMD, as-simd
with this rule disabled, and the default SIMD-free optimization. To
replay the archived timings, rebuild from the revision in the
manifest, extract `samples.tar.gz` into the build directory, and run
the report commands.

### Fusing an interval and a single value

The whitespace predicate accepts a wrapping unsigned interval
together with a single code unit for space. as-simd can compare both
parts in packed words and keep only the top bit of each lane until
the bitmask or count is extracted. This works with byte, halfword,
and word lanes, including an interval that crosses zero. Callers
that can observe the fallback scratch words keep their original
comparison sequence.

The focused build compares upstream SIMD, the allocation-free
control with interval fusion disabled, and the combined pass.
Use `measure-union` in the command above and pass `union` after
the phase to the report command.

The scanner's reachable Wasm went from 11 global-store instructions
to one on both hosts. The table shows 1 MiB aligned input rates in
MiB/s with multipliers against the allocation-free control.

| Host | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max | 4,884 (1.33×) | 5,031 (1.31×) | 3,940 (1.42×) |
| Ryzen 9 5950X | 2,917 (1.39×) | 2,844 (1.38×) | 2,563 (1.51×) |

Across both sizes and placements, the rule improved throughput by
31–43% on M4 and 35–55% on Ryzen. The packed scanner reached
0.41–0.43× upstream SIMD on M4 and 0.18–0.30× on Ryzen.
[M4 interval-union results](results/interval-union/arm64) ·
[Ryzen interval-union results](results/interval-union/x64).

## Classic models

The pretty Twitter fixture has 12,506 lines indented by at least
eight spaces, and pretty Canada has 56,526. Pretty Poet has none.
These fixtures give the vector path both a workload and a control
with shorter indentation.

Prepare the pinned source with the [Classic build](../classic#reproduction).
The matched build below uses the same json-as transform and wasm-opt
pipeline and varies only the indentation profile. Pass model names to
limit the build. With no names, it builds every Classic model.

```sh
sh corpora/json-as/space-exit/build.sh twitter canada poet
out=build/json-space-exit/models
inputs=build/json-classic/upstream/assembly/__benches__/payloads
node corpora/json-as/models.mjs "$out/twitter-space-0-v8.wasm" \
  "$out/twitter-space-word-v8.wasm" "$inputs/twitter.pretty.json" \
  "--schema=$out/twitter.schema.json" --validate --verify
```

The same command accepts `mask` and the minified input. For
JavaScriptCore, use Bun and the `jsc` modules. To check Wago, use the
[pinned Classic runner and code-generation settings](../classic#wago-correctness-follow-up).
Pass the two profile names `space-0-wago` and `space-word-wago` after
the model name. Use the shared host lock for timing.

The ARM64 V8 builds validated and produced identical serialized
models for both Twitter layouts. The full-module validator accepted
all three binaries with relaxed SIMD disabled. After wasm-opt, the
control was 679,115 bytes, the mask profile was 678,936 bytes, and
the word profile was 678,997 bytes.

## Comparison against json-as main at 4bbe5d86

The same indentation matcher passes the focused oracle at json-as
`4bbe5d86a339419289c652954e5c192b98e537f6`. The full-model comparison
includes both layouts of Twitter, Canada, and Poet. It pairs the
plain json-as build with the as-simd control and both indentation
schedules. Separate pairs against the control isolate the
indentation rewrite. Wago runs all four variants in each order.

On M4 Max, the default as-simd build stayed within 2% of plain json-as
for parsing across the six layouts on each engine. Both indentation
rewrites reduced aggregate parse throughput against the matched as-simd
control, so both remain opt-in. Each cell is the geometric mean of the
six per-input throughput ratios.

| Engine | Default vs main parse | Serialize | Validate | Mask vs control parse | Word vs control parse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 1.00× | 1.01× | 1.09× | 0.97× | 0.98× |
| JavaScriptCore | 1.02× | 1.02× | 0.98× | 0.97× | 0.98× |
| Wago | 1.00× | 0.97× | 1.04× | 0.98× | 0.99× |

The word schedule raised JavaScriptCore's pretty Canada parse from
1,496 to 1,529 MiB/s against the matched control, with gains in both
orders. Its pretty Twitter gain on V8 came from the reverse order.
Pretty Poet has no eight-space indentation runs, yet JavaScriptCore's
mask build dropped from 3,914 to 3,249 MiB/s on that input, with losses
in both orders. The default V8 validator rose from 1,949 to 2,306 MiB/s
on minified Canada, with an 18% gain in each order.

The December 13, 2026 capture used as-simd `38cd0662`, Node 26.4.0,
Bun 1.4.0, and the Wago revision below. The host reported AC power with
active background VM work. Each order has nine samples. Every JavaScript pair matched
the typed reference and serialized identically before timing. Wago
passed 32 repeated parses on every layout for every profile.
[Raw samples and host snapshots](results/arm64.tar.gz), [all MiB/s and ratios](results/arm64-summary.jsonl).

```sh
npm run build:transform
export AS_SIMD_JSON_SPACE_REVISION=4bbe5d86a339419289c652954e5c192b98e537f6
export AS_SIMD_SPACE_EXIT_DIR=build/json-space-exit-current
source_dir=$(cd ../json-as && pwd)
mkdir -p "$AS_SIMD_SPACE_EXIT_DIR/upstream"
git -C "$source_dir" archive "$AS_SIMD_JSON_SPACE_REVISION" assembly bench lib transform package.json |
  tar -x -C "$AS_SIMD_SPACE_EXIT_DIR/upstream"
ln -sfn "$source_dir/node_modules" "$AS_SIMD_SPACE_EXIT_DIR/upstream/node_modules"
AS_SIMD_SPACE_EXIT_CHECK_DIR="$AS_SIMD_SPACE_EXIT_DIR/check" node corpora/json-as/space-exit/check.mjs
AS_SIMD_CLASSIC_SOURCE_DIR="$AS_SIMD_SPACE_EXIT_DIR" AS_SIMD_SPACE_EXIT_MAIN=1 \
  sh corpora/json-as/space-exit/build.sh twitter canada poet
```

The build shares one generated source per model and compiles profiles
in parallel. Set `AS_SIMD_SPACE_EXIT_JOBS=1` for a serial build. With
existing model sources, `AS_SIMD_SPACE_EXIT_EXISTING_MODELS=1` and
`AS_SIMD_SPACE_EXIT_MODES="mask word"` rebuild only the two variants.

Use the [Classic Wago runner](../classic#reproduction) at revision
`40aa8e2f4d6be40040bc2dca142cf85482c389a0`. The measurement
driver sets the same alternate code-generation flags as the Classic
correctness follow-up.

```sh
results="$AS_SIMD_SPACE_EXIT_DIR/results"
sh corpora/json-as/space-exit/measure.sh "$results" "$WAGO_RUNNER" check
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: JSON indentation on Classic models' -- \
  sh corpora/json-as/space-exit/measure.sh "$results" "$WAGO_RUNNER"
export AS_SIMD_CLASSIC_DIR="$AS_SIMD_SPACE_EXIT_DIR"
export AS_SIMD_CLASSIC_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
for pair in native-0 native-mask native-word 0-mask 0-word; do
  node corpora/json-as/report-classic.mjs "$results" "$pair"
done
```
