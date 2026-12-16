# Combining predicates on normalized bytes

The transform can compile comparisons on raw and normalized copies of
the same byte vector into one classifier. It enumerates all 256 original
byte values and applies the source operations, including wrapping
addition, subtraction, bitwise masks, and constant lane shifts.
It then uses the existing range, masked range, or nibble-table
synthesis to build the classifier.

The source vector stays in a live local. If the original expression
assigns an intermediate normalization to a different local, the
assignment remains visible to its later readers. The rewrite rejects
expressions that overwrite the raw vector or combine independent
source vectors.

The native ARM64 speed profiles for V8, JavaScriptCore, and Wago enable
the full rewrite. The AMD64 speed profiles select compact comparisons
and require two comparisons on the original byte before folding two
ranges together. The build checks that the default emits the measured
winning classifier bodies on both architectures. Set
`AS_SIMD_PROJECT_BYTE_SETS=0` for the previous behavior, `ranges` for
the compact forms, or `1` to test the full rewrite on another profile.

The corpus counts ASCII and continuation bytes in UTF-8 input,
ASCII hex digits, JSON number candidates, and token characters. It checks
every byte in every lane at both alignments, verifies block tails, and
checks that out-of-bounds loads still trap. The control uses the prior
transform. Both handwritten and plain SIMD count each vector with a
bitmask and population count. The handwritten classifiers use bounded
comparisons or nibble tables. The transform can also batch the lane counts
across vectors and reduce them less often.

## Apple M4 Max

The four-kernel geometric means at 1 MiB cover aligned and one-byte-offset
buffers. Each ratio uses paired samples with both module orders. Wago ran
revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

| Engine | vs. plain SIMD | vs. prior transform | vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 4.15× | 1.55× | 3.32× |
| JavaScriptCore | 3.57× | 1.52× | 3.10× |
| Wago | 2.17× | 1.31× | 1.80× |

For aligned UTF-8 byte classification at 1 MiB, the optimized versions
processed about 104,100 MiB/s in V8, 103,300 MiB/s in JavaScriptCore, and
52,400 MiB/s in Wago. The rewrite combines the ASCII and continuation
checks into one unsigned comparison. The V8 inner loop feeds four
independent lane counters before reducing them.
[Per-kernel rates, samples, and module hashes](projected-byte-set-results/2eedc0ec/arm64).

## Ryzen 9 5950X

The simple range and folded range improved both classifier kernels at
1 MiB across both alignments. The more general tables sometimes lost
throughput. At aligned 1 MiB, the JSON number classifier fell to 0.73×
and the token classifier fell to 0.70× of the prior JavaScriptCore
transform. The table variants remain available for comparison.

| UTF-8 and hex geometric mean | vs. plain SIMD | vs. prior transform | vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 4.77× | 1.72× | 3.32× |
| JavaScriptCore | 2.22× | 1.55× | 1.95× |
| Wago | 2.30× | 1.36× | 1.85× |

The aligned UTF-8 scan reached about 66,200 MiB/s in V8, 58,400 MiB/s in
JavaScriptCore, and 33,000 MiB/s in Wago when paired with plain SIMD.
[All four kernels, samples, and module hashes](projected-byte-set-results/2eedc0ec/x64).

## Application qualification

The full projection profile passed the 24-program cohort's output,
overlap, and tail checks, utf-as's validator checks, and typed json-as
round trips for Canada, CITM Catalog, and Twitter. The 24-program and
utf-as builds were byte-identical to the prior transform for all six
architecture and engine combinations. Nine typed JSON builds changed,
covering ARM64 Wago and AMD64 V8 and JavaScriptCore. In the Twitter
builds inspected, the projected classifier replaced part of the
structural scan with a byte lookup.
[Qualification module hashes](projected-byte-set-results/2eedc0ec/qualification.sha256).

On M4 Max, the paired Wago ratios for complete typed parsing and
serialization ranged from 0.996× to 1.000× across the three documents.
The changed structural classifier produced no measurable throughput gain
for the complete models. Both Twitter profiles used `WAGO_ARM64_NO_X8PIN=1`
to run around a register-allocation failure in the control module.
[Per-model rates and raw receipts](projected-byte-set-results/2eedc0ec/typed-json-arm64).

## Reproduce

```sh
arch=arm64
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/text-masks/projected-byte-sets.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: projected byte classification' -- \
  sh corpora/text-masks/projected-byte-sets.sh measure "$arch"
for phase in 0 1; do
  node corpora/text-masks/report-projected-byte-sets.mjs "build/projected-byte-sets/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile. To replay an archive, rebuild its source
revision, then extract `samples.tar.gz` in the matching build directory
in place of measuring. The reporter checks the input and module hashes
against the archived samples.

To compare this rewrite on the 24-program application cohort, the pinned
utf-as validator, and the pinned json-as classic models, run
`atock -t test -- sh corpora/text-masks/qualify-projected-byte-sets.sh`.

Where the comparison reports changed Wasm for a Wago JSON profile, run
the same modules through the paired typed-model benchmark. This benchmark
uses Wago revision `b5d7fd131a4080d465c56de1ddd0265849398e8e`.

```sh
arch=arm64
atock -t build -- sh corpora/text-masks/measure-projected-json.sh build "$arch"
atock -t bench -- sh -ec '
  script=corpora/text-masks/measure-projected-json.sh
  sh "$script" measure "$1" canada citm_catalog
  WAGO_ARM64_NO_X8PIN=1 sh "$script" measure "$1" twitter
' sh "$arch"
dir="build/projected-byte-sets/qualification/$arch/wago"
inputs=build/corpora/json-window/upstream/assembly/__benches__/payloads
node corpora/text-masks/report-projected-json.mjs "$dir" "$inputs" "$dir/results"
```
