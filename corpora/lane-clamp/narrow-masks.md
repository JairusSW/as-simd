# Comparing masks at the original lane width

An AssemblyScript map can widen both halves of a byte or halfword
vector, compare the widened lanes, and pack the comparison masks.
The transform can replace the full sequence with a comparison at the
original lane width. A matching pair of widened operands retains its
lane order. A constant limit must be representable in the original
lane width under the same extension. A tree of AND, OR, or XOR over
comparison masks can use the same fold.

The SIMD transform can expose a load to the stream scheduler when the
eliminated high half was the only read of its temporary. Live reads
keep their assignment. The SIMD-free transform applies the same
comparison rule before it lowers vector operations to packed words.

The corpus covers an unsigned luma threshold, signed PCM threshold,
two-input signed PCM comparison, and an equality mask for a color
key. Independent checks cover every byte and halfword encoding,
two-input threshold boundaries, overlapping buffers, and the
observable writes before a trap.

## M4 Max results

Rates are geometric means across the four maps in input MiB/s.
The fold-only control retains the temporary when emitting native SIMD.
The SWAR gain compares two SIMD-free builds of the original source.

| Runtime | Size | Plain SIMD | Automatic SIMD | vs plain SIMD | vs fold only | Optimized SWAR | SWAR gain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 29,773 | 64,480 | 2.17× | 1.00× | 11,464 | 5.05× |
| JavaScriptCore | 64 KiB | 37,195 | 95,144 | 2.56× | 1.00× | 14,744 | 5.81× |
| Wago | 64 KiB | 20,256 | 42,620 | 2.10× | 1.30× | 9,356 | 6.36× |
| V8 | 1 MiB | 30,367 | 51,294 | 1.69× | 0.98× | 11,196 | 4.84× |
| JavaScriptCore | 1 MiB | 36,687 | 57,664 | 1.57× | 0.97× | 16,190 | 6.38× |
| Wago | 1 MiB | 21,957 | 50,584 | 2.30× | 1.28× | 9,837 | 6.65× |

On Wago, exposing the load improved all four maps at both sizes.
The 1 MiB luma threshold reached **57,099 MiB/s**, or **2.49×** plain
SIMD and **1.34×** the fold-only build. At 1 MiB, the SIMD-free
JavaScriptCore color-key mask gained **12.18×** over its previous
SIMD-free lowering.

The automatic SIMD and SWAR builds matched their corresponding
handwritten builds byte for byte for each runtime profile. The
table uses paired median rates from one exclusive M4 Max batch.
JavaScriptCore's 1 MiB handwritten and automatic pair averaged
0.94× despite identical modules, an example of timing variation
in this batch. The exact default builds matched the timed modules.
The original 24-program output checks passed, and all nine
profiles per architecture matched the archived ARM64 and AMD64
Wasm hashes.
[Timing receipts, Wasm, and runtime revisions](results/arm64-narrow-masks.tar.gz).

## Reproduce

```sh
atock -t build -d 'as-simd: narrow comparison masks' -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  npm run build:transform
  node transform/__tests__/wrapping-narrow.test.mjs
  sh corpora/lane-clamp/saturated-threshold.sh build narrow-masks
'
atock -t bench -d 'as-simd: narrow comparison masks' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/lane-clamp/saturated-threshold.sh measure narrow-masks
node corpora/lane-clamp/report-saturated-threshold.mjs --narrow-masks
```

Replay the archived measurements without retiming:

```sh
mkdir -p build/narrow-masks-replay
tar -xzf corpora/lane-clamp/results/arm64-narrow-masks.tar.gz -C build/narrow-masks-replay
node corpora/lane-clamp/report-saturated-threshold.mjs --narrow-masks build/narrow-masks-replay > build/narrow-masks-replay/rebuilt.jsonl
cmp build/narrow-masks-replay/summary.jsonl build/narrow-masks-replay/rebuilt.jsonl
```

`AS_SIMD_NARROW_MASKS=0` disables the rewrite. With the rewrite on,
`AS_SIMD_NARROW_MASK_LOCALS=0` keeps the temporary during native SIMD
scheduling. The runner times both controls, the original source
without the transform, and the handwritten direct comparisons.
