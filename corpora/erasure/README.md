# Packed-byte maps in erasure recovery

The [decoder](index.ts) recovers two missing shards from P and Q parity.
The [packed-word version](swar.ts) operates on eight bytes per register.
It originally computed multiplication by 14 as three dependent field
doublings followed by XORs. The transform option `AS_SIMD_WORD_AFFINE=1`
uses the existing nibble truth-table analysis to prove that the map is affine
and applies the same map to every byte. It picks a combination of masked
shifts and integer multiplies, shares identical input masks, and combines
independent terms with a balanced XOR tree. Each multiply broadcasts the
contribution of one bit per byte, so it cannot carry into a neighbor.

The option works on ordinary packed-word expressions and on the GP portion
of a generated mixed GP/SIMD loop. It is opt-in. The scalar comparison starts
from the existing packed-word decoder. The corpus also builds the original
AssemblyScript SIMD decoder and a handwritten factored SWAR implementation.
The build checks all 65,536 byte pairs, overlap, trapping stores and loads,
affine constants, and intermediate locals that remain live after a store.

## Throughput

The table reports MiB/s of input at 1 MiB on M4 Max.

| Runtime | Plain SIMD | Packed control | Handwritten SWAR | Automatic SWAR | vs packed control |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 10,208 | 3,718 | 5,806 | 5,890 | 1.58× |
| JavaScriptCore | 11,765 | 4,138 | 6,594 | 6,766 | 1.63× |
| Wago | 9,322 | 2,711 | 3,951 | 3,916 | 1.44× |

The JavaScript baselines use separate paired runs against the automatic
build. The automatic column comes from the packed-control pair. Every rate
combines median times from opposite module orders. [Raw M4 samples](word-affine-results/arm64).

## Reproduce

Use AssemblyScript 0.28.20 and the pinned Twitter input from the
[corpus guide](../README.md). Build the [Wago runner](../stream-order/wago.go)
against revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Run measurements
under the shared host lock.

```sh
npm run build:transform
sh corpora/erasure/word-affine.sh build
arch=arm64
python3 ~/benchmark-lock.py --wait --owner as-simd-byte-maps -- \
  sh corpora/erasure/word-affine.sh measure "build/word-affine/$arch" \
  build/twitter.min.json "$WAGO_RUNNER"
node corpora/erasure/report-word-affine.mjs "$arch" build/twitter.min.json "build/word-affine/$arch"
```

On Ryzen, `build-mixed` and `measure-mixed` select the four-doubling
GF(16) corpus. The controls use the same GP/SIMD and unrolling schedules
and disable nibble-table selection to isolate packed-word synthesis.
Use `x64` as the report architecture and append `mixed` after the results
directory when verifying that batch.
