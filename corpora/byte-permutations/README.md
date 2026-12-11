# Captured vector loads in SIMD-free builds

The optimizer keeps a non-escaping immutable `v128.load` result in two
64-bit words when it can lower every use. The load still happens at the
original declaration. Its consumers read the captured words even if
something changes the source memory before their use. If the value escapes
or the optimizer cannot handle a use, the vector keeps its boxed
representation.

The byte-swap program's hot loop goes from six 64-bit loads, seven 64-bit
stores and a managed allocation site to two loads and two stores. The build
checks both variants against plain SIMD and verifies the emitted code shape.
Separate fixtures check overlapping buffers, captured values after writes,
escaped values and scratch words after invalid accesses.

## Throughput

Rates are MiB/s of input for the 1 MiB packed pixel byte swap in the
24-program corpus. They combine medians from two fresh processes with
opposite module orders. The `lanes` profile swaps individual 32-bit lanes.
The `wide` profile reverses each whole 64-bit word and rotates its two
halves back into place.

| Host and engine | Plain SIMD | Boxed control | Captured words | Lanes | Wide |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ryzen V8 | 29,098 | 4,480 | 7,793 | 7,407 | 9,153 |
| Ryzen JavaScriptCore | 31,069 | 4,466 | 9,198 | 8,147 | 10,272 |
| Ryzen Wago | 22,064 | 2,405 | 6,979 | 6,004 | 8,166 |
| M4 V8 | 56,343 | 5,732 | 14,143 | 12,704 | 14,651 |
| M4 JavaScriptCore | 56,974 | 5,438 | 8,879 | 8,748 | 8,546 |
| M4 Wago | 22,953 | 2,591 | 10,871 | 9,062 | 9,952 |

At 1 MiB, capturing the loads gained 0.6–6.2% in geometric mean across
all 24 programs, depending on the host and engine. The captured
byte-swap program has no allocation calls in its loop on either
architecture. [Raw measurements](capture-results).

SIMD-free `-O3` builds at shrink level zero select captured words.
The x64 target also selects the wide reversal in this profile.
The staged experiment swaps bytes, then halfwords, with masks.
On Ryzen its 1 MiB rates were 9,088 MiB/s on V8, 10,193 on
JavaScriptCore and 8,044 on Wago. On M4 it raised V8 throughput from
14,179 to 15,071 MiB/s and reduced Wago from 11,336 to 10,430 MiB/s.
The M4 profile uses the ordinary captured-word shuffle.

## Reproduce

Use the [pinned AssemblyScript compiler and Twitter payload](../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../stream-order#reproduce) against revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_STREAM_RUNNER`
to its executable path.

```sh
npm run build:transform
arch=x64
input=build/twitter.min.json
out=build/word-captures/receipts
sh corpora/byte-permutations/build-captures.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: captured word profiles' -- \
  sh corpora/byte-permutations/measure-captures.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs "$input" "$out"
```

Use `arch=arm64` on Apple Silicon. Pass
`corpora/byte-permutations/capture-results` in place of the capture
directory to verify the archived Wasm hashes, fixture and medians.
The build disables the later packed lane arithmetic pass for these
comparisons.
Set `AS_SIMD_WORD_LOCALS=0` to disable capture lowering. The broad
`AS_SIMD_WORD_LOCALS=1` profile still works with the word-value options.
Set `AS_SIMD_WORD_REVERSE=0` to isolate the x64 capture, or use
`lanes`, `wide` or `stages` to select an explicit reversal.
Pass `--stages` after the Wago executable to reproduce that comparison.
