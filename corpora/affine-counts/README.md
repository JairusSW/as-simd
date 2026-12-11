# Batched halfword predicate counts

Four AssemblyScript programs count UTF-16 text. They size UTF-8 output for
BMP input, count non-ASCII units, and count JSON whitespace or characters
that need escaping. The [original SIMD sources](index.ts) use scalar
`popcnt` on SIMD masks. The [handwritten version](hand.ts) batches the same
operations with either 8-bit or 16-bit accumulators.

The transform recognizes counted and bounded scans where a scalar total
adds one or two mask counts and an optional constant bias. It accumulates
the masks in SIMD registers over 64 iterations, then widens, sums, and adds
the full bias once. A lane receives at most 128 increments even if both
predicates match every lane. The transform preserves live scalar and vector
locals, and leaves a loop alone if a predicate depends on the running total.
The original schedule handles the tail.

## Throughput

These are geometric means in MiB/s of 64 KiB input across the four programs.
The JavaScript rates compare each variant against a paired control. The
fixture is the pinned Twitter JSON converted to UTF-16LE with supplementary
code points replaced by U+FFFD, so the BMP length program has valid input.

| Host | Runtime | Plain SIMD | Previous transform | Automatic four halfword accumulators |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 15,832 | 18,781 | 49,914 |
| M4 Max | JavaScriptCore | 15,423 | 15,528 | 49,936 |
| M4 Max | Wago | 13,274 | 15,053 | 31,685 |
| Ryzen 7 7800X3D | V8 | 15,606 | 44,559 | 54,638 |
| Ryzen 7 7800X3D | JavaScriptCore | 25,529 | 48,995 | 46,146 |
| Ryzen 7 7800X3D | Wago | 16,937 | 33,288 | 34,393 |

The sweep forced the candidate on all four programs. The M4 ran on battery
with concurrent virtualization activity.
[M4 sweep samples](results/arm64), [Ryzen sweep samples](results/x64).

## Selected profiles

ARM64 V8, JavaScriptCore, and Wago select the four halfword accumulators
for these scans. AMD64 V8 selects the schedule for counted halfword
loops, and AMD64 Wago selects it for counted loops with one unweighted
halfword predicate. AMD64 JavaScriptCore keeps its previous schedule.

At 64 KiB the selected profiles and handwritten halfword loops measured
the following geometric means across the same four programs, in MiB/s.

| Host | Runtime | Handwritten halfword | Selected as-simd |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 35,705 | 52,559 |
| M4 Max | JavaScriptCore | 52,163 | 52,338 |
| M4 Max | Wago | 27,099 | 32,532 |
| Ryzen 7 7800X3D | V8 | 18,779 | 53,126 |
| Ryzen 7 7800X3D | JavaScriptCore | 43,146 | 48,135 |
| Ryzen 7 7800X3D | Wago | 24,663 | 36,313 |

On Ryzen Wago, the selected rule improved the non-ASCII counter from
28,331 to 39,667 MiB/s in the same sweep. The other three programs
used the previous profile.
[M4 paired samples](preset-results/arm64), [Ryzen paired samples](preset-results/x64).

The build verified the affected function bodies against the measured
schedules. The original 24-program module and the actual utf-as length
module at `ed2a0b277ac90850c644b6d5f99c4f6c139a0345` remained byte-identical
as the new rule was enabled. The BMP benchmark isolates the sizing
calculation from surrogate validation in the complete library.

## Reproduce

Use the [pinned compiler and Twitter fixture](../README.md#build-the-24-standalone-programs).
The Wago runner uses the [stream corpus build](../stream-order#reproduce)
at revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
dir=build/affine-counts
sh corpora/affine-counts/build.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: affine predicate counts' -- \
  sh corpora/affine-counts/measure.sh "$arch" "$dir/twitter-bmp.utf16le" \
  "$dir/results" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs "$dir/twitter-bmp.utf16le" "$dir/results"
```

Use `arch=x64` on AMD64. The reporter verifies both execution orders, module
and input hashes, and sample medians. Build checks compare outputs against
plain SIMD and a scalar oracle for unaligned inputs, all-match lanes, batch
boundaries, live locals, wrapping totals, and memory traps.

For the SIMD-free compatibility build, compile `index.ts` with the
as-simd transform and omit `--enable simd`. Both architecture hints
passed the same output oracle and Wasm validation with SIMD disabled.

Use `sh corpora/affine-counts/build-preset.sh "$arch"` to check the defaults
against the measured code and to build the handwritten head-to-head.
Under the shared host lock, run `measure-preset.sh` with the same arguments
as `measure.sh`, choosing a new output directory. Set `AS_SIMD_BATCH_AFFINE=0`
to disable the rule, or pass `2`, `4`, or `8` with
`AS_SIMD_BATCH_AFFINE_LANES=8|16` to choose an experimental layout.
