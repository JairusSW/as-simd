# Packed sign counts for 32-bit samples

[The AssemblyScript fixture](wide.ts) counts negative PCM32 samples and
float32 samples above a clipping threshold. Plain SIMD extracts four masks
and counts each mask separately for every 64-byte group. The handwritten
version accumulates four sets of SIMD lanes and sums them at the end.

The transform recognizes a sum of four `popcnt(i32x4.bitmask(...))`
expressions. It evaluates the original operands in order and combines the
sixteen signs before counting them. A scalar accumulator can precede the
four counts. The transform preserves wrapping addition and the order of
loads, traps, and effects within the original operands.

The ARM64 speed profiles choose among three schedules for individual
groups. The streaming loop described below keeps those schedules for its
fallback.

- V8 gathers sign halfwords and bytes with shuffles before taking one byte mask.
- JavaScriptCore gathers two groups of eight sign bytes in SIMD. It extracts
  one 64-bit word per group and uses two disjoint bit positions in each byte
  to combine the groups for one scalar population count.
- Wago uses signed saturating narrowing in two stages before taking one byte
  mask. Both narrowing stages preserve the sign of every lane.

## M4 Max, 64 KiB

Throughput is MiB/s of input. Each JavaScript rate comes from a separate
pair against the prior transform. Wago rotates all profiles in one process.
The reporter combines median times from the two starting orders.

| Runtime | Kernel | Plain SIMD | Handwritten SIMD | Selected as-simd |
| --- | --- | ---: | ---: | ---: |
| V8 | Negative PCM32 samples | 23,494 | 81,457 | 77,982 |
| V8 | Float32 clipping | 22,779 | 71,779 | 58,266 |
| JavaScriptCore | Negative PCM32 samples | 26,606 | 117,584 | 101,489 |
| JavaScriptCore | Float32 clipping | 23,859 | 79,943 | 84,969 |
| Wago | Negative PCM32 samples | 22,401 | 34,841 | 34,440 |
| Wago | Float32 clipping | 20,480 | 35,193 | 34,684 |

At 1 MiB the same JavaScriptCore mixed schedule reached 87,323 MiB/s on
clipping, compared with 78,625 MiB/s handwritten and 24,214 MiB/s plain
SIMD in their respective pairs. The M4 was on AC power, with Docker,
desktop, and media indexing activity recorded in the samples.
[Rates at all sizes](wide-results/arm64-summary.jsonl) ·
[Raw samples](wide-results/arm64.tar.gz).

## Keep counts in SIMD across the loop

When the four masks read consecutive vectors and the scalar count feeds
only its own update, the transform can keep four independent vector
accumulators and reduce them once when the loop ends. A full-word
comparison already returns zero or all ones, so it feeds a vector
subtraction directly. Raw sign bits are expanded before accumulation.
The selected ARM64 schedule terminates at the final input address and
leaves the remaining zero to three vectors to the original tail. Spans
of at least 4 GiB use the original counted loop to avoid an ambiguous
wrapped end address.

The automatic results below use direct comparisons with handwritten
SIMD at 64 KiB. Rates are MiB/s on M4 Max. The plain results come from
separate pairs on JavaScript engines.

| Runtime | Kernel | Plain SIMD | Handwritten SIMD | Automatic loop |
| --- | --- | ---: | ---: | ---: |
| V8 | Negative PCM32 samples | 22,745 | 80,278 | **114,738** |
| V8 | Float32 clipping | 22,273 | 69,940 | **114,801** |
| JavaScriptCore | Negative PCM32 samples | 26,362 | 116,265 | **120,520** |
| JavaScriptCore | Float32 clipping | 23,840 | 79,541 | **117,633** |
| Wago | Negative PCM32 samples | 22,369 | 34,750 | **35,633** |
| Wago | Float32 clipping | 20,817 | 35,647 | **35,849** |

At 1 MiB the automatic float-clipping loop beat handwritten SIMD by 45%
on V8 and 30% on JavaScriptCore. JavaScriptCore PCM32 stayed within
1% of handwritten throughput. The host ran on AC with background
Docker and filesystem indexing activity.
[Rates at all sizes](wide-results/arm64-loop-summary.jsonl) ·
[Raw samples](wide-results/arm64-loop.tar.gz).

## Reproduce

Build against AssemblyScript 0.28.20. The corpus generates deterministic
sample data, then verifies all builds against independent scalar oracles
for unaligned starts, short groups, float edge cases, and memory traps.
The transform test also checks every combination of the sixteen signs.

```sh
npm run build:transform
root=build/wide-sign-counts
sh corpora/flag-counts/wide.sh arm64 build
sh corpora/flag-counts/wide.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed PCM32 and float counts' -- \
  sh corpora/flag-counts/wide.sh arm64 measure "$root/wago-build/wago"
node corpora/stream-cursors/report-tiles.mjs "$root/pcm.bin" "$root/results/arm64"
```

Set `AS_SIMD_WIDE_SIGN_COUNTS=0` for the prior transform or set it to
`shuffle`, `swar`, or `narrow` to choose a schedule. For archive replay,
extract the raw samples into the reporter's results directory. It checks
the input and module hashes before recomputing the rates.

For the streaming-loop comparison, export `AS_SIMD_WIDE_SIGN_BATCH=1`
before the build, default verification, and measurement commands above,
and set `root=build/word-sign-loop`. The comparison uses the previous
published schedule as its control and pairs both loop schedules directly
with handwritten SIMD. Use `AS_SIMD_WORD_SIGN_LOOP=0` to keep per-group
packing or `lanes` to accumulate with a decrementing block counter.
