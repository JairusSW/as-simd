# Widening and supplementary UTF-8 decoding

This corpus builds the actual utf-as UTF-8-to-UTF-16 decoder at revision
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. Its two exported transcoders
have identical signatures across profiles.

## Handwritten schedules

The ASCII schedules compare ordinary extension with explicit
zero-padding shuffles and with widened loads shared by the ASCII check and
the stores. The load-based variants use one pass over each ASCII group.
On Ryzen/Wago the widened loads were slower on the ASCII and Canada cases.
On M4 V8 the explicit byte shuffles were considerably slower than native
widening.

The supplementary schedules process multiple four-byte UTF-8 characters
together. The first version uses the decoder's existing end-of-code-point
mask. The second adds a GP dispatch check at entry and chooses between
two whole decoder variants. The third uses a GP entry check and a separate
SIMD prefix. It checks a 64-byte window and consumes 60 bytes, matching five
12-byte iterations of the original decoder. When the prefix ends, the
existing decoder resumes at that boundary. Bounds and overlap checks keep
the original path for buffers where grouping could change writes or traps.

| Runtime | All-supplementary text | Complete Twitter file |
| --- | ---: | ---: |
| Ryzen V8 | 2,258 → 6,833 | 10,406 → 9,881 |
| Ryzen JavaScriptCore | 2,090 → 5,328 | 10,862 → 9,655 |
| Ryzen Wago | 1,827 → 6,347 | 8,339 → 7,928 |
| M4 Max V8 | 4,062 → 8,563 | 11,085 → 11,019 |
| M4 Max JavaScriptCore | 4,141 → 9,767 | 10,720 → 10,847 |

Rates are MiB/s of UTF-8 input, comparing the existing transform with the
handwritten prefix. The dense fixture repeats `𐐷🎵🚀𠮷𝄞`. The M4 ran on
battery. The prefix is a corpus experiment. It still regresses some ordinary
inputs on Ryzen, and the transform does not generate this prefix from the
upstream loop.
[Ryzen V8](../../results/hub-utf-widen-node-four-prefix-synthetic-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-widen-bun-four-prefix-synthetic-forward.jsonl),
[Wago](../../results/hub-utf-widen-wago-four-prefix-forward.jsonl),
[M4 V8](../../results/arm64-utf-widen-node-four-prefix-synthetic-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-widen-bun-four-prefix-synthetic-forward.jsonl).

## Automatic shuffle widening

The transform recognizes zero-padding shuffles that widen the low or high
half of a vector. It covers 8→16, 16→32 and 32→64-bit lanes, preserves
observable assignments used to produce a zero vector, and proves that
any reused zero local stays zero for the whole function.
Use `AS_SIMD_SHUFFLE_WIDEN=0` to preserve the original shuffle.

These paired runs compile identical shuffle-based source with the rule
disabled and enabled. Rates are MiB/s of UTF-8 input.

| Runtime | Complete Canada file | Complete Twitter file |
| --- | ---: | ---: |
| Ryzen V8 | 8,597 → 22,801 | 6,585 → 10,064 |
| Ryzen JavaScriptCore | 26,685 → 32,238 | 9,792 → 11,009 |
| Ryzen Wago | 16,367 → 19,850 | 7,647 → 8,359 |
| M4 Max V8 | 15,693 → 29,422 | 8,906 → 11,107 |
| M4 Max JavaScriptCore | 29,441 → 29,208 | 10,763 → 10,854 |

The upstream utf-as source already uses native widening. This rule restores
that operation when the source expresses it as a shuffle.
[Ryzen V8](../../results/hub-utf-widen-node-zip-auto-documents-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-widen-bun-zip-auto-documents-forward.jsonl),
[Wago](../../results/hub-utf-widen-wago-zip-auto-forward.jsonl),
[M4 V8](../../results/arm64-utf-widen-node-zip-auto-documents-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-widen-bun-zip-auto-documents-forward.jsonl).

## Reproduce

Use AssemblyScript 0.28.20, the pinned
[json-as inputs](../../README.md#build-the-24-standalone-programs), and the
pinned sibling utf-as checkout. The build stages the handwritten variants
and checks every supplementary code point against Node. It also compares
malformed inputs, partial writes before traps, and overlapping buffers,
and verifies the automatic code shape.

```sh
npm run build:transform
node corpora/utf-as/widen-loads/build.mjs
node corpora/utf-as/surrogate-mask/report.mjs ../json-as/assembly/__benches__/payloads \
  build/utf-widen-loads corpora/results widen
```

Build `corpora/utf-as/threshold/wago.go` with Wago at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_RUNNER` to its path.
On Hub, the following captures the first set. Repeat with one of
`four-byte`, `four-dispatch`, `four-prefix`, or `zip-auto` as the final
argument for the other sets, leaving a handoff between independent reservations.
On the M4, use `arm64 arm64 ''` in place of `hub x64 "$WAGO_RUNNER"`.

```sh
dir=build/utf-widen-loads
payloads=../json-as/assembly/__benches__/payloads
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF decoder schedules' -- \
  sh corpora/utf-as/widen-loads/measure.sh "$dir" "$payloads" "$dir/results" hub x64 "$WAGO_RUNNER"
```
