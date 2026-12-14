# Scalar chunk batches for the BLAKE3 SIMD fallback

The packed SIMD fallback represents a four-lane vector as two 64-bit words.
That saves allocations, but BLAKE3 repeatedly splits and repacks its
32-bit lanes to perform wrapping additions and rotates. The SIMD-free
x64 and ARM64 profiles below recognize the pinned blake-as chunk
compressor and evaluate whole chunks directly in GP registers. The
two-, four-, and five-chunk entry points keep their signatures.

The V8 and x64 JavaScriptCore profiles keep one chunk's eight chaining
words in locals across all sixteen blocks. Wago calls the existing scalar
compressor per block. The handwritten experiments also tested scheduling two scalar
chunks instruction by instruction. That widened schedule helped neither V8
nor JavaScriptCore enough to justify additional live state and was slower
than reusing the scalar compressor on Wago.

Both schedules check the complete source, key, and destination spans and
require disjoint output before writing any chaining values. The ordinary
fallback handles other address ranges. The optimizer matches the compressor
and its exact constants before changing any functions. The checks cover full
BLAKE3 digests and chunk boundaries as well as raw compressor outputs, overlap,
out-of-bounds spans, mode flags and counter wraparound.

## Default SIMD-free build

An ordinary `-O3 --disable simd --transform ./transform` build of the
pinned SIMD compressor now selects the scalar-call schedule. This
selection works without an architecture or engine hint. The specialized
V8 and Wago profiles retain their existing choices. The default still
requires the exact compressor, scalar compression routine, and
constants, as well as unshared memory32 and disjoint, in-bounds output.
The guard uses the existing packed fallback for other address ranges.

The same portable module ran on all three M4 Max runtimes. These
1 MiB rates are geometric means in MiB/s of median throughput from
opposite module orders.

| Runtime | Plain SIMD | Upstream SWAR | Prior fallback | Default scalar calls | Scalar locals | Default vs prior fallback |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,764 | 1,037 | 5.68 | 1,029 | 1,052 | 181× |
| JavaScriptCore | 997 | 674 | 5.97 | 669 | 653 | 112× |
| Wago | 1,521 | 969 | 4.51 | 948 | 806 | 210× |

At 64 KiB the default reached 1,037 MiB/s on V8, 677 on JavaScriptCore,
and 897 on Wago. Scalar calls were near upstream SWAR throughput on all
three engines. Scalar locals were 2.2% faster on V8 at 1 MiB, while calls
were 17.6% faster on Wago. The M4 was on AC with background VM and
media analysis activity. [Raw samples, module digests, and summaries](results/portable-arm64).

Run the no-hint comparison using Node, Bun, and Wago:

```sh
npm run build:transform
python3 corpora/blake3/scalar-batches/build.py ../blake-as --portable
root=build/blake-scalar-portable
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/blake3/wago.go
node corpora/blake3/scalar-batches/check-reference.mjs "$root" ../blake-as \
  plain-simd upstream-swar packed-control portable-default portable-local
"$root/runner/wago" "$root" check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 scalar-portable
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: portable scalar BLAKE3' -- \
  sh corpora/blake3/columns/measure.sh "$root" "$root/results" arm64 "$root/runner/wago" scalar-portable
for engine in node bun wago; do
  node corpora/blake3/report.mjs "$root" "$root/results/arm64-blake-scalar-portable-$engine" scalar-portable
done
```

## Complete hash throughput

These are 1 MiB input rates in MiB/s on the Ryzen 7 7800X3D. The table
uses geometric means of throughput medians from fresh processes with opposite
module orders. Each engine's automatic rate and packed control use the same
target settings. The handwritten comparison shows the best of the three
manual schedules measured in that runtime.

| Runtime | Plain SIMD | Upstream SWAR | Prior packed fallback | Best handwritten | Automatic scalar batch | vs packed fallback |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,903 | 878 | 465 | 913 | 913 | 1.97× |
| JavaScriptCore | 502 | 515 | 190 | 531 | 560 | 2.94× |
| Wago | 2,066 | 874 | 251 | 858 | 860 | 3.43× |

At 64 KiB, the automatic rates were 911 MiB/s on V8, 560 on JavaScriptCore
and 852 on Wago. Hub had an active game and desktop processes during the
capture. The multi-fold changes held in both module orders. Differences
of a few percent should be interpreted with that background load in mind.
[V8 forward](../../results/hub-blake-scalar-batches-node-forward.jsonl),
[JavaScriptCore forward](../../results/hub-blake-scalar-batches-bun-forward.jsonl),
[Wago forward](../../results/hub-blake-scalar-batches-wago-forward.jsonl),
[Host snapshot](../../results/hub-blake-scalar-batches-host.txt).

## Reproduce

Use AssemblyScript 0.28.20 and a sibling blake-as repository containing
`1b4ce1f73a82524a6a8c42975de998621a0eb56d`. Build the
[Wago runner](../columns#reproduce) with revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_RUNNER` to its
path. Select `AS_SIMD_BLAKE_SCALAR_BATCH=0` to isolate the prior fallback,
or use `calls` or `local` to try either schedule on another target. The
measurements below enable the packed arithmetic profile in both automatic
and control builds.

```sh
npm run build:transform
python3 corpora/blake3/scalar-batches/build.py ../blake-as
python3 ~/benchmark-lock.py --wait --owner 'as-simd: BLAKE3 scalar batch schedules' -- \
  sh corpora/blake3/columns/measure.sh build/blake-scalar-batches build/blake-scalar-batches/results hub "$WAGO_RUNNER" scalar-batches
node corpora/blake3/report.mjs build/blake-scalar-batches corpora/results/hub-blake-scalar-batches-wago
```

## ARM64 comparison

Pass `--arm64` to the build script to compare both scalar schedules
against the ordinary ARM64 fallback. This comparison uses each engine's
compile profile without the packed arithmetic override above. The test
checks the complete hash against independent digests and compares the
raw compressor's writes, traps, alias handling, flags, and counter carry.

At 1 MiB on M4 Max, the geometric means of the forward and reverse
median rates were as follows, in MiB/s of input:

| Runtime | Plain SIMD | Upstream SWAR | Prior fallback | Scalar calls | Scalar locals |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,800 | 1,049 | 5.68 | 1,043 | **1,068** |
| Wago | 1,541 | 981 | 4.53 | **952** | 812 |

The ARM64 V8 profile selects scalar locals and the Wago profile selects
scalar calls when SIMD is disabled. The selected builds reached about
188× and 210× the ordinary boxed fallback at 1 MiB. They reached
1,068 and 885 MiB/s at 64 KiB. The M4 ran on AC power with background
VM activity. [Timing samples and host snapshot](results/arm64).

```sh
npm run build:transform
python3 corpora/blake3/scalar-batches/build.py ../blake-as --arm64
build=build/blake-scalar-arm64
node corpora/blake3/scalar-batches/check-reference.mjs "$build" ../blake-as \
  packed-control arm-calls arm-local control-wago arm-calls-wago arm-local-wago
"$WAGO_RUNNER" "$build" check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 scalar-arm64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 BLAKE3 scalar schedules' -- \
  env AS_SIMD_BLAKE_RUNTIMES=node sh corpora/blake3/columns/measure.sh "$build" "$build/results" arm64 "$WAGO_RUNNER" scalar-arm64
node corpora/blake3/report.mjs "$build" "$build/results/arm64-blake-scalar-arm64-node"
node corpora/blake3/report.mjs "$build" "$build/results/arm64-blake-scalar-arm64-wago"
```

The first Node command uses `@noble/hashes` from the sibling blake-as
checkout to verify deterministic random inputs, unaligned pointers,
and additional lengths around block, chunk, and subtree boundaries.
