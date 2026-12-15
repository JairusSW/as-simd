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

## Grouped byte reversal without Wasm SIMD

The transform can use the checked word-stream loop for byte reversal
within 16-, 32-, or 64-bit fields. It recognizes standard SIMD shuffles
over one loaded vector, including a named load. Each reversal works on
two 64-bit words, with no temporary vector allocation. The span guard
keeps the original vector-by-vector access order for potentially
trapping calls, unsafe overlaps, and incomplete groups. The ordered
tail reads both halves and checks the high half of each destination
before writing the low half.

`AS_SIMD_WORD_REVERSE_STREAM=4` or `8` computes results for the group
before storing them. `4-serial` keeps the same group size and writes
each result immediately, reducing the number of live words. The
fixture covers counted and indexed loops, live cursors, shifted
overlaps, traps after earlier stores, and a shuffle with two distinct
inputs that does not meet the single-source proof.

On M4 Max, the eight-vector schedule improved SIMD-free
`packedByteSwap` in both orders at both sizes on V8 and JavaScriptCore.
Rates are MiB/s of input. The native-SIMD ratios come from the
separate JS comparisons and the same Wago rotation.

| Engine | 64 KiB, prior → eight vectors | 1 MiB, prior → eight vectors | 1 MiB vs. plain SIMD |
| --- | ---: | ---: | ---: |
| V8 | 14,038 → 20,300 (1.45×) | 14,532 → 20,190 (1.39×) | 0.36× |
| JavaScriptCore | 16,986 → 21,559 (1.27×) | 16,522 → 22,127 (1.34×) | 0.39× |
| Wago | 12,095 → 11,927 (0.99×) | 12,232 → 12,301 (1.01×) | 0.50× |

Four-vector schedules reached 1.35–1.39× on V8 and 1.27–1.28× on
JavaScriptCore at 1 MiB. The eight-vector build changed only the byte
swap among the 24 exported programs. The other 23 programs'
geometric means against the matched control ranged from 0.999×
to 1.003× across engines and sizes. The capture ran on AC power
with an active VM.

The ARM64 V8 and JavaScriptCore speed profiles select eight-vector
groups for the measured 32-bit byte reversal. The Wago profile keeps
the previous schedule. Set `AS_SIMD_WORD_REVERSE_STREAM=0` to isolate
the rule.
[Samples and verified per-program results](reverse-streams-arm64.tar.gz)

```sh
export AS_SIMD_UNARY_KIND=reverse
input=build/twitter.min.json
runner=build/swar-reverse/runner
atock -t build -- npm run build:transform
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
atock -t test -- sh -eu -c '
  for width in 4 4-serial 8; do
    AS_SIMD_WORD_UNARY_WIDTH="$width" AS_SIMD_UNARY_MODULES="build/swar-reverse-$width" sh corpora/cohort/word-unary.sh arm64 build
  done
'
atock -t bench -d 'as-simd: packed byte reversal schedules' -e 5m -- sh -eu -c '
  for width in 4 4-serial 8; do
    export AS_SIMD_UNARY_MODULES="build/swar-reverse-$width" AS_SIMD_BUFFER_PHASE=0
    sh corpora/cohort/word-unary.sh arm64 measure "$1" "$2"
  done
' sh "$input" "$runner/wago"
for width in 4 4-serial 8; do
  export AS_SIMD_UNARY_MODULES="build/swar-reverse-$width" AS_SIMD_BUFFER_PHASE=0
  node corpora/stream-cursors/report-tiles.mjs "$input" "$AS_SIMD_UNARY_MODULES/results/arm64"
done
```
