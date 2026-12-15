# SIMD prefix carries

The corpus reconstructs complete vector groups of grayscale, RGB and RGBA
PNG Sub rows, stereo PCM deltas, and bytewise XOR deltas. These kernels
reset the carry at the start of each call. The PNG callers supply complete
vectors and handle the final partial vector separately.

Each ordinary SIMD source adds the prior block's carry before the
shift-and-add prefix. That puts all prefix stages on the inter-block
dependency chain. The transform recognizes the doubling sequence and
adds a repeated carry after the local prefix instead. The same rewrite
works for XOR scans. It checks every shuffle mask and keeps the existing
schedule if an intermediate result has another reader.

At 1 MiB on M4 Max, each cell gives automatic input MiB/s and the
speedup over plain AssemblyScript SIMD.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Grayscale PNG Sub | 9,743 · 3.36× | 14,243 · 5.01× | 5,110 · 2.69× |
| RGB PNG Sub | 11,006 · 3.04× | 14,512 · 4.03× | 6,863 · 2.94× |
| RGBA PNG Sub | 14,405 · 2.99× | 14,546 · 3.03× | 9,496 · 2.97× |
| Stereo PCM16 delta | 14,467 · 2.99× | 14,327 · 3.00× | 9,740 · 3.02× |
| XOR delta | 9,859 · 3.41× | 14,374 · 4.89× | 5,206 · 2.75× |

The handwritten carry-last schedule compiles to byte-identical Wasm
under the settings of this capture. Set `AS_SIMD_PREFIX_CARRY=1` to
select this original rewrite in a SIMD speed build or `0` to disable
prefix scheduling. The current engine defaults are below.

The build checks an independent scalar oracle, exact aliases, shifted
overlaps, and memory traps after earlier stores. It also checks that a
live intermediate and a different shift mask both keep their original
code. Wago compares each profile's results before timing. The host ran
on battery with background virtualization and desktop activity.
[Both sizes and all profiles](results/arm64-summary.jsonl),
[samples and host snapshot](results/arm64.tar.gz).

```sh
npm run build:transform
root=build/prefix-carry
sh corpora/prefix-carry/run.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: SIMD prefix carry' -- \
  sh corpora/prefix-carry/run.sh arm64 measure build/twitter.min.json "$root/runner/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
```

## Mutable accumulators and typed shuffles

The matcher also recognizes adjacent assignments to the same vector local,
typed shuffles, and zero vectors held in local constants. It checks that the
carry is a separate value and that each intermediate is overwritten before
any other statement can read it. The rewrite normalizes equivalent shift
masks and operand orders so the compiler's loop-constant hoister sees the
same zero operands for both source styles.

The [mutable source](mutable.ts) compiled byte for byte to the same Wasm as
the measured handwritten schedule on all three ARM64 profiles in this
capture. Set `AS_SIMD_PREFIX_CARRY=1` to reproduce that native schedule.
In the paired AC-powered Wago capture, that binary reached these input
rates for 1 MiB spans:

| Kernel | Plain mutable SIMD | Default and handwritten | Speedup |
| --- | ---: | ---: | ---: |
| Grayscale PNG Sub | 1,840 MiB/s | 5,026 MiB/s | 2.73× |
| RGB PNG Sub | 2,300 MiB/s | 6,692 MiB/s | 2.91× |
| RGBA PNG Sub | 3,091 MiB/s | 9,457 MiB/s | 3.06× |
| Stereo PCM16 delta | 3,123 MiB/s | 9,227 MiB/s | 2.95× |
| XOR delta | 1,849 MiB/s | 4,942 MiB/s | 2.67× |

The timing batch also compared moving the carry alone with using contiguous
shuffle windows over a zero vector. In that comparison the contiguous masks
improved Wago by 35–45% at 1 MiB. The shipped schedule uses the normalized
form, which lets Wago reuse the zero vector across the loop.

Set `AS_SIMD_PREFIX_SUITE=prefix-carry-mutable` and change `root` to
`build/prefix-carry-mutable` in the build and timing commands above.
That suite preserves the original experimental variants in its paired
runs and checks that the production default matches the handwritten module.
Use `AS_SIMD_PREFIX_CONTIGUOUS=1` to try contiguous shift masks. The archived
experiment also sets `AS_SIMD_PREFIX_NORMALIZE=0` so it can isolate the
change in mask layout. [Both sizes and all profiles](results/arm64-mutable-summary.jsonl),
[raw samples and host snapshot](results/arm64-mutable.tar.gz).

## Packed-word prefix scans without SIMD

The transform can compile a complete ordered prefix loop from the same SIMD
source to two `u64` loads, packed wrapping arithmetic, and two stores. It
recognizes both mutable accumulators and separate locals, with byte,
halfword, word, and doubleword lanes. Applying the incoming carry before or
after the local scan generates identical packed code. A scalar local holds
the channel group across blocks. The generated loop reads both words before
storing and writes the high word first, preserving the original vector store's
memory-boundary trap and the bytes already written by previous iterations.
The rule requires private memory32 and a zero-initialized carry confined to
the loop. It keeps the original condition and increment for `while`, `for`,
and `do` loops.

At `-O3` with SIMD disabled, `AS_SIMD_WORD_PREFIX_CARRY=shift` selects the
packed shift-and-add or shift-and-XOR schedule. `multiply` builds grayscale
prefixes by multiplying even and odd byte groups separately in 16-bit fields.
`independent` also computes the next channel group from the local word totals
before adding the current carry to either output. When the channel group spans
the two words, it rotates the incoming channels for the final group and uses
the local high-word total. Use `0` to force the scalar polyfill control.

The shape check exercises all 23 lane-width and stride combinations with
both carry placements, using mutable and separate-local source forms. It
compares the three scalar schedules with native SIMD at exact memory ends,
on shifted overlaps, and after traps, and requires call-free generated loops.
The corpus build also checks grayscale, RGB, RGBA, stereo PCM, and XOR
against a scalar oracle. Wago's check compares both overlap directions,
exact memory ends, and partial output before load and store traps.

The same batch tests `AS_SIMD_PREFIX_CARRY=mixed` in SIMD-enabled builds.
When the channel group divides the vector evenly, the local prefix stays in
SIMD and a GP word accumulates the inter-block carry. The vector store uses a
broadcast of the old carry, while the next carry uses the local prefix's
last channel group. Multi-channel packed additions mask off lane high bits
so carries stay within their lanes. `AS_SIMD_PREFIX_CARRY=vector` uses the
same local prefix and computes the independent carry in SIMD. Both builds
use the existing vector schedule for RGB. The JavaScript runs pair the
mixed schedule directly with handwritten SIMD and with the independent
all-SIMD control. Wago rotates all profiles in the same run.

At 1 MiB on M4 Max, the SIMD-free defaults select `independent` for
grayscale, RGBA, stereo PCM, and XOR, and `shift` for RGB. Rates are
MiB/s of input from the paired measurements.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Grayscale PNG Sub | 7,376 | 7,338 | 6,064 |
| RGB PNG Sub | 5,368 | 5,396 | 4,960 |
| RGBA PNG Sub | 7,106 | 7,422 | 6,053 |
| Stereo PCM16 delta | 6,971 | 7,362 | 6,109 |
| XOR delta | 14,050 | 14,854 | 11,050 |

On Wago, the SIMD-free XOR scan reached **2.21× handwritten SIMD** in
the same rotating run. The prior boxed fallback managed 25 MiB/s, while
the optimized build reached 11,050 MiB/s. For RGBA and PCM16, where the
old fallback already reused packed values, the gain was about 2.1×.

The independent **all-SIMD** schedule is now the ARM64 V8 default for
RGBA and stereo PCM16. It reached 18,028 and 18,101 MiB/s at 1 MiB.
JavaScriptCore selects it for those two and for grayscale and XOR. Its
RGBA and PCM16 rates reached 27,937 and 27,544 MiB/s. In direct pairs on
JavaScriptCore, mixed SIMD and GP reached 0.62–0.63× the independent
all-SIMD rate for RGBA and PCM16, and 0.98× for grayscale and XOR. Wago
keeps its original SIMD schedule. The mixed schedule remains opt-in.

The host ran on AC with a background VM and desktop activity. The reporter
checks both argument orders, the Wasm and input hashes, and the complete
220-row matrix. The defaults check compares each generated kernel body
with the selected measured schedule and rechecks native equivalence.
[Per-profile rates and ratios](results/arm64-words-summary.jsonl),
[raw receipts and host snapshot](results/arm64-words.tar.gz).

```sh
npm run build:transform
node corpora/prefix-carry/check-shapes.mjs
export AS_SIMD_PREFIX_SUITE=prefix-carry-words
root=build/prefix-carry-words
sh corpora/prefix-carry/run.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
AS_SIMD_STREAM_SWEEP_BYTES=65536 "$root/runner/wago" "$root/arm64/wago" build/twitter.min.json \
  check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 prefix-carry-words
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: packed prefix schedules' -- \
  sh corpora/prefix-carry/run.sh arm64 measure build/twitter.min.json "$root/runner/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
sh corpora/prefix-carry/run.sh arm64 defaults
```
