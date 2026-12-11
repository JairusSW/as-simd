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

The table reports MiB/s of input at 1 MiB.

| Host and runtime | Plain SIMD | Packed control | Handwritten SWAR | Automatic SWAR | vs packed control |
| --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max V8 | 10,208 | 3,718 | 5,806 | 5,890 | 1.58× |
| M4 Max JavaScriptCore | 11,765 | 4,138 | 6,594 | 6,766 | 1.63× |
| M4 Max Wago | 9,322 | 2,711 | 3,951 | 3,916 | 1.44× |
| Ryzen 7 7800X3D V8 | 3,648 | 2,574 | 3,506 | 3,531 | 1.37× |
| Ryzen 7 7800X3D JavaScriptCore | 4,910 | 2,239 | 3,051 | 3,131 | 1.40× |
| Ryzen 7 7800X3D Wago | 5,019 | 2,003 | 2,844 | 2,654 | 1.33× |

The JavaScript baselines use separate paired runs against the automatic
build. The automatic column comes from the packed-control pair. Every rate
combines median times from opposite module orders.
[Raw M4 samples](word-affine-results/arm64), [raw Ryzen samples](word-affine-results/x64).

### Mixed GP and SIMD

Four GF(16) doublings at 64 KiB on Ryzen, in MiB/s of input:

| Runtime | Plain SIMD | Prior mixed schedule | Handwritten mixed | Mixed with affine synthesis |
| --- | ---: | ---: | ---: | ---: |
| V8 | 4,263 | 6,973 | 5,739 | 9,154 |
| JavaScriptCore | 6,656 | 7,267 | 5,941 | 8,196 |
| Wago | 7,349 | 5,847 | 5,293 | 7,257 |

The JavaScript columns again use separate paired baselines. The last column
uses the prior mixed schedule as the baseline. The single doubling and byte
popcount are included as controls. [Mixed samples](word-affine-results/mixed-x64).

The ordinary optimizer selects SIMD lookup tables for this loop. Compared
directly with those defaults, the new mixed variant reached **9,260 MiB/s
from 8,748 on V8**, **8,295 from 23,331 on JavaScriptCore**, and **7,338
from 13,013 on Wago**. The engine differences favor keeping the existing
defaults. [Default comparison](word-affine-results/mixed-default).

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
directory when verifying that batch. Run `measure-mixed-default` with the same
arguments to compare with the ordinary optimizer and use `mixed-default`
as the report suite.
