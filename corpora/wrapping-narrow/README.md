# Wrapping arithmetic at the original SIMD lane width

The optimizer recognizes two halves of a vector that were widened, processed, masked back to the original lane width and narrowed. The mask bounds each result before unsigned narrowing. That lets the transform evaluate wrapping additions, subtractions, bitwise operations and halfword multiplication at the original width. It retains the order of trapping loads and any live local assignments. Signed and unsigned widening can participate because only the lane's low bits survive. Set `AS_SIMD_WRAPPING_NARROW=0` to isolate the rule.

The source contains a wrapping PCM multiply and add, a reversible byte color predictor with a different bias in each half, and a multiply/XOR coefficient tag. Each has a handwritten version using operations at the original lane width. The build checks the emitted instructions, compares all five builds against an independent scalar oracle, and verifies overlapping outputs and partial writes on traps.

## Throughput

MiB/s of input at 64 KiB. Each number combines the median rates from processes with opposite module orders. The plain and automatic builds compile identical source. The handwritten column measures the handwritten narrow-lane source compiled with plain AssemblyScript. Its paired automatic rates are available in the dedicated hand receipts. Ryzen JS snapshots show background Rust compilation. The M4 ran on battery with VM and desktop activity.

| Runtime | Kernel | Plain SIMD | Automatic | Handwritten |
| --- | --- | ---: | ---: | ---: |
| Ryzen V8 | PCM affine | 9,923 | 28,512 | 24,371 |
| Ryzen V8 | Color predictor | 10,156 | 35,508 | 21,674 |
| Ryzen V8 | Coefficient tags | 10,228 | 35,759 | 24,141 |
| Ryzen JavaScriptCore | PCM affine | 14,992 | 38,429 | 26,947 |
| Ryzen JavaScriptCore | Color predictor | 15,671 | 37,861 | 26,409 |
| Ryzen JavaScriptCore | Coefficient tags | 15,258 | 37,661 | 26,555 |
| Ryzen Wago | PCM affine | 8,401 | 22,387 | 15,583 |
| Ryzen Wago | Color predictor | 9,087 | 22,536 | 16,205 |
| Ryzen Wago | Coefficient tags | 9,087 | 22,634 | 16,144 |
| M4 V8 | PCM affine | 19,825 | 46,541 | 48,905 |
| M4 V8 | Color predictor | 19,737 | 35,505 | 38,056 |
| M4 V8 | Coefficient tags | 14,985 | 37,906 | 40,209 |
| M4 JavaScriptCore | PCM affine | 29,208 | 47,409 | 47,824 |
| M4 JavaScriptCore | Color predictor | 20,031 | 47,456 | 47,830 |
| M4 JavaScriptCore | Coefficient tags | 19,831 | 47,720 | 47,693 |

On Ryzen at 1 MiB, the automatic code reached 2.71–3.37× plain SIMD in V8 and 2.22–2.35× in JavaScriptCore. At 16 MiB the ranges were 2.02–2.34× and 1.63–1.74×. At 64 KiB, compiling the handwritten source through the same transform brought it within about 5% of the automatic code on all five host and runtime combinations.

With the rule enabled and disabled, the x64 SIMD builds were byte-identical for the existing 24-program cohort, the utf-as transcoder and BLAKE3 adapters, and the Canada, CITM and Twitter json-as models.

[Ryzen V8](../results/wrapping-narrow-x64-plain-node-forward-65536.jsonl), [Ryzen JavaScriptCore](../results/wrapping-narrow-x64-plain-bun-forward-65536.jsonl), [Ryzen Wago](../results/wrapping-narrow-x64-wago-forward.jsonl), [M4 V8](../results/wrapping-narrow-arm64-plain-node-forward-65536.jsonl), [M4 JavaScriptCore](../results/wrapping-narrow-arm64-plain-bun-forward-65536.jsonl).

## Reproduce

Build from the repository root with the [pinned compiler and payload](../README.md#build-the-24-standalone-programs). Substitute `arm64` on the M4. Append the input size in bytes and `33554432` to the measure command for the larger Ryzen captures.

```sh
npm run build:transform
sh corpora/wrapping-narrow/build.sh x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: wrapping SIMD narrowing' -- \
  sh corpora/wrapping-narrow/measure.sh x64 build/corpora/wrapping-narrow/x64 \
  build/twitter.min.json build/wrapping-narrow/results
node corpora/wrapping-narrow/report.mjs x64 build/twitter.min.json build/wrapping-narrow/results
```

For Wago, use the [stream benchmark runner](../stream-order#reproduce) with `wrapping-narrow` as the final argument. The pinned Wago revision is `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Save both orders as `wrapping-narrow-x64-wago-forward.jsonl` and `wrapping-narrow-x64-wago-reverse.jsonl`.

## Wrapping shifts and rotations

The transform also moves constant shifts through the truncation.
Left shifts preserve the low bits of the shifted result. For a
right shift of a directly widened input, the input's original
sign extension determines which bits enter the retained lane.
The shift count wraps at the wide lane width before the
matcher checks that it fits the narrow instruction.

Byte rotations can use the same widening local for both
complementary shifts. The transform retains the early assignment
and removes the late one only after checking its reads across the
function. Three additional kernels cover PCM gain and bias,
rotated byte deltas, and a signed PCM residual. The build checks
all byte pairs, every halfword value, aliases, and partial writes
before traps. The compiler tests cover wide shift counts,
mismatched extensions, and observable temporary assignments.

At 1 MiB on M4 Max, the rates below are MiB/s of input with
speedup over plain SIMD. The JavaScript runs compare each build
against a common control in separate matched pairs. Direct pairs
against the handwritten code compiled with as-simd put the
automatic schedule within 4% of it at both sizes.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM gain and bias | 37,070 (1.85×) | 37,514 (1.85×) | 29,248 (1.90×) |
| Rotated byte delta | 37,114 (2.14×) | 37,440 (2.45×) | 23,752 (1.83×) |
| Signed PCM residual | 36,915 (1.83×) | 37,521 (1.86×) | 29,396 (1.93×) |

At 64 KiB, speedups over plain SIMD ranged from 1.79× to 3.67×.
The M4 ran on AC power with background VM and indexing activity.
[Both sizes and all rates](shift-results/arm64.jsonl),
[raw samples and module hashes](shift-results/arm64.tar.gz).

```sh
npm run build:transform
arch=arm64
root=build/wrapping-shifts
sh corpora/wrapping-narrow/shifts.sh build "$arch"
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: wrapping SIMD shift throughput' -- \
  sh corpora/wrapping-narrow/shifts.sh measure "$arch" build/twitter.min.json "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results-$arch"
```

Extract the archive and point the report command at the extracted
`results-arm64` directory to replay the recorded rates.

## SIMD-free wrapping shifts

The SIMD-free transform can also pair two widened halves before
allocating fallback vectors. When an explicit mask proves that the
unsigned narrow keeps only the original lane bits, the transform
pushes wrapping arithmetic and constant shifts down to the packed
lanes. A right shift must read a directly widened input, and the
extension supplies its signedness. Shift counts that would change
under the narrower lane's modulo rule keep the wider operations.

The matcher can reuse a captured input in complementary shifts for
a byte rotation. It only removes intermediate aliases whose reads
are all accounted for. The tests cover every byte pair, all first
operand halfword values, overlapping buffers, traps, escaped widened
values, and large shift counts.

The table shows plain SIMD, direct polyfill, and optimized SWAR in
MiB/s at 1 MiB on M4 Max. The direct polyfill materializes vectors in
memory. The previous SIMD-free optimizer left these particular
expressions in that representation, and the new build was 251× to
434× faster than that control across both sizes. The handwritten
SWAR kernels ran within 3% of the automatic build for byte rotation
and PCM gain. For the signed residual the automatic build ranged
from 0.90× to 1.01× the handwritten throughput.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM gain and bias | 20,134 / 38 / 14,823 | 19,289 / 45 / 16,198 | 14,536 / 31 / 11,490 |
| Rotated byte delta | 17,038 / 29 / 12,327 | 14,463 / 36 / 14,296 | 12,621 / 24 / 9,021 |
| Signed PCM residual | 20,117 / 37 / 10,903 | 19,133 / 45 / 12,598 | 14,338 / 31 / 8,293 |

Both module orders ran on AC power with background VM and indexing
activity. The JavaScript rate comparisons against the previous
optimizer and handwritten code use direct pairs. The Wago
comparisons use the median rates from both orders.
[Both sizes and all rates](word-shift-results/arm64.jsonl),
[raw samples and module hashes](word-shift-results/arm64.tar.gz).

```sh
npm run build:transform
arch=arm64
root=build/word-shifts
sh corpora/wrapping-narrow/word-shifts.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed wrapping shift throughput' -- \
  sh corpora/wrapping-narrow/word-shifts.sh "$arch" measure build/twitter.min.json "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results/$arch"
```

To replay the archived measurements, extract the archive and pass
its `results/arm64` directory to the report command.

## Right shifts whose results already fit

A right shift of sign-extended samples already fits in a signed
narrow result. A right shift of zero-extended samples fits in an
unsigned result, and one or more bits of shift make it fit in a
signed result too. The transform replaces the pair of widened
shifts and the saturating pack with one shift at the original lane
width. An arithmetic shift that reaches past that width fills
the lane with the sign bit. The same range check enables native
SIMD and register-only SWAR lowering.

The three programs quantize signed PCM, extract 10-bit color values
for a signed filter, and expand byte signs into byte masks. The
oracle checks every byte or halfword bit pattern and verifies
overlapping buffers and writes before traps. The compiler tests
also cover shifts whose signedness still requires saturation.

At 1 MiB on M4 Max, each cell shows plain SIMD → automatic SIMD
in MiB/s, followed by the speedup.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Signed PCM quantization | 40,170 → 56,877 (1.42×) | 39,048 → 54,829 (1.40×) | 21,864 → 32,891 (1.50×) |
| 10-bit color extraction | 37,762 → 55,480 (1.47×) | 39,040 → 62,886 (1.61×) | 21,913 → 32,150 (1.47×) |
| Signed byte mask | 38,529 → 56,808 (1.47×) | 39,958 → 65,693 (1.64×) | 23,029 → 36,761 (1.60×) |

Across both sizes, the automatic and handwritten SIMD builds were
byte-identical on each runtime. Their measured ratios ranged from
0.96× to 1.06×. Register-only SWAR reached 11,251–21,826 MiB/s, or
112×–215× the previous SIMD-free transform, which boxed the vectors
for these loops. Native SIMD was faster than SWAR at both sizes.
The M4 ran on AC power with concurrent VM, indexing, and compile activity.
[Recorded rates](range-shift-results/arm64.jsonl),
[raw samples and module hashes](range-shift-results/arm64.tar.gz).

```sh
npm run build:transform
arch=arm64
root=build/range-shifts
sh corpora/wrapping-narrow/range-shifts.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: range-proven shift throughput' -- \
  sh corpora/wrapping-narrow/range-shifts.sh "$arch" measure build/twitter.min.json "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results/$arch"
```

To replay the archived measurements, extract the archive and pass
its `results/arm64` directory to the report command.
