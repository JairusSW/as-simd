# Surrogate dispatch in the utf-as UTF-8 decoder

This corpus builds the installed low-level UTF-8 to UTF-16 decoder from
utf-as revision `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`.
It compares two independent rewrites.

- `AS_SIMD_EXTRACT_MASK=1` converts three or four scalar comparisons of
  distinct i32 lanes into one vector comparison and an extracted bitmask.
  The matcher keeps any scalar lane writes that the caller can observe.
- `AS_SIMD_PACKED_TAGS=1` packs disjoint tagged fields with vector bitwise
  operations. It proves that each masked add can be replaced with OR,
  that the payloads stay disjoint after shifting, and that tag bits never
  overlap a payload.

The handwritten mask variant changes the same expressions in upstream source.
A second variant moves surplus surrogate construction below the common test.
The handwritten packing variant applies disjoint fields to the UTF-16 pair,
combining the high and low surrogate tags into one constant. The adapters
export the same encode and decode entry points.

The build verifies that both patterns occur in the generated Wasm. It checks
signed comparisons at the cutoff, preserved scalar extracts, nonmatching lane
orders, and tagged adds with carries. The decoder comparison checks malformed
bytes, overlapping output and changes across vector and chunk boundaries.
The benchmark compares actual output to Node's and Go's UTF-16 encoders.

## Ryzen decoder throughput

Rates are MiB/s of UTF-8 input. Each arrow compares a rule to the existing
transform in the same batch, with two fresh processes in opposite module
orders. The all-supplementary fixture repeats `𐐷🎵🚀𠮷𝄞`. The alternating-width
fixture also contains one-, two-, and three-byte sequences.

| Runtime | Vector mask, all supplementary | Vector mask, alternating widths | Packed tags, Twitter |
| --- | ---: | ---: | ---: |
| V8 | 2,190 → 2,286 | 1,396 → 939 | 10,405 → 10,357 |
| JavaScriptCore | 2,069 → 2,096 | 1,469 → 1,511 | 10,723 → 11,017 |
| Wago | 1,892 → 1,933 | 674 → 709 | 8,233 → 8,275 |

The full Canada, CITM and Twitter documents changed little. V8's
alternating-width regression also appeared in the handwritten vector-mask
build and repeated in a separate capture of the automatic build. Both rules
remain opt-in. [V8 vector-mask samples](../../results/hub-utf-surrogate-mask-node-auto-synthetic-forward.jsonl),
[JavaScriptCore packed-tag samples](../../results/hub-utf-surrogate-mask-bun-auto-pack-documents-forward.jsonl),
[Wago vector-mask samples](../../results/hub-utf-surrogate-mask-wago-packed-forward.jsonl).

## Reproduce

Use AssemblyScript 0.28.20, the pinned [json-as input files](../../README.md#build-the-24-standalone-programs),
and the pinned sibling utf-as checkout. The experiment compiles the upstream
source directly and stages the handwritten variants under the build directory.

```sh
npm run build:transform
node corpora/utf-as/surrogate-mask/build.mjs
node corpora/utf-as/surrogate-mask/report.mjs ../json-as/assembly/__benches__/payloads
```

Build `corpora/utf-as/threshold/wago.go` with Wago at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_RUNNER` to its path.
On Hub, run each pair in a separate reservation with a handoff between batches.

```sh
dir=build/utf-surrogate-mask
payloads=../json-as/assembly/__benches__/payloads
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF handwritten mask' -- \
  sh corpora/utf-as/surrogate-mask/measure.sh "$dir" "$payloads" "$dir/results" "$WAGO_RUNNER" hand hand lazy
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF mask and handwritten tags' -- \
  sh corpora/utf-as/surrogate-mask/measure.sh "$dir" "$payloads" "$dir/results" "$WAGO_RUNNER" packed auto pack
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF automatic tags' -- \
  sh corpora/utf-as/surrogate-mask/measure.sh "$dir" "$payloads" "$dir/results" "$WAGO_RUNNER" automatic auto-pack plain
node corpora/utf-as/surrogate-mask/report.mjs "$payloads" "$dir" "$dir/results"
```

The report verifies module and input hashes, engine and architecture,
measurement order, and sample medians. V8 and JavaScriptCore run opposite
module orders in fresh processes. Wago also rotates the profile order per
round. The host snapshots show background desktop and network service activity.
