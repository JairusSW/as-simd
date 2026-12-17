# 64-bit rotations in mixed SIMD and GP loops

The transform recognizes complementary shifts combined with OR or XOR when
both shifts take the same vector. In a GP iteration it emits a Wasm
`i64.rotl` for each lane. The vector iterations keep their original SIMD
operations. The matcher handles constant arguments to inlined shift helpers
when the temporary shift count has no other readers. Zero-distance
combinations, differing vector operands and live shift counts keep their
original behavior.

## Interleaving one vector with two GP words

`AS_SIMD_MIXED_PIPELINE=4` or `8` starts the next SIMD iteration between
the low and high GP computations of an eligible single-input rotate or
multiply chain. Both outputs commit in source order. The grouped loop
checks the complete memory spans and admits only forward-safe overlap.
Other address relationships and out-of-bounds spans use the original
order. `AS_SIMD_MIXED_PIPELINE_ORDER=serial` uses the same guard, loop
count and unroll width with the SIMD iteration after both GP words.

On M4 Max with Node 26.4.0, TurboFan kept the changed order in the native
ARM64 loop for `rotateScramble`. In the serial control, the second GP
word's load and rotate-XORs preceded the vector load. In the interleaved
loop, `ldr q`, `shl`, `ushr`, `orr`, and a vector `eor` followed the first
GP word's rotate-XORs and preceded the second GP word's load. The scalar
stores still preceded the staged vector store.
[Instruction excerpt and Wasm hashes](results/arm64-pipeline-codegen.txt).

The matched ARM64 run used the same guard and width in each serial and
interleaved pair. For the four-wide mixer at 1 MiB, input rates were:

| Runtime | Matched serial | Interleaved | Interleaved vs serial | Interleaved vs current default |
| --- | ---: | ---: | ---: | ---: |
| V8 | 18,999 MiB/s | 18,938 MiB/s | 0.997× | 1.005× |
| JavaScriptCore | 16,256 MiB/s | 16,578 MiB/s | 1.020× | 0.953× |
| Wago | 14,559 MiB/s | 15,026 MiB/s | 1.032× | 1.067× |

The JavaScript comparisons with the default use separate module pairs.
Wago's mixer gained 2.3–4.1% against the matched serial loop in the two
orders at 1 MiB, and about 2.5% at 64 KiB. Wago's eight-wide scramble
gained 5.2% against its serial control at 1 MiB, while the existing
default ran at 27,632 MiB/s against 20,702 for that interleaved schedule.
The four-wide hash rounds reached 2.27× plain SIMD on V8, 1.52× on
JavaScriptCore, and 1.98× on Wago at 1 MiB. All three existing defaults
ran the hash rounds faster.
The M4 Max was on AC power with an active background VM.
[Verified rates](results/arm64-pipeline.txt),
[samples and host snapshots](results/arm64-pipeline.tar.gz),
[build and input hashes](results/arm64-pipeline-manifest.txt).

The ARM64 Wago profile selects four-wide interleaving for single-input
mixers with exactly two fixed bit rotations, two multiplies, and two
logical right shifts. The grouped loop starts at 64 KiB. The mixer in
the corpus emits the same hot-loop instructions as the measured build.
Set `AS_SIMD_MIXED_PIPELINE=0` to select the previous profile. The
pipeline sweep uses that setting for its `auto` control.

### Masked fingerprints across SIMD and GP registers

The [RGB565 fixture](../masked-fingerprint.ts) selects the red and blue
fields from one input and the green fields from another, then applies
a 64-bit finalizer to the combined words. The transform recognizes the
ordinary `v128.bitselect` and the lane-wide arithmetic in a single
store loop. `AS_SIMD_MASKED_MIXER=vector` uses the shared SIMD selection
and extracts two words for the GP finalizer. With `words`, each lane
selects bits in GP registers before running the same arithmetic.

The transform starts the next SIMD result between the GP lane
computations before Binaryen cleanup. In the measured ARM64 V8 code,
the SIMD multiply sequence runs ahead of the GP multiplies, and the
final SIMD shift and store follow them. The `control` mode uses the
same complete-span and overlap guard with SIMD for every block.
The build checks the generated loop and compares full output and
partial writes at traps with stock SIMD.

At 1 MiB on M4 Max, the faster schedule on each engine produced these
input rates relative to the guarded SIMD control. Each entry is in MiB/s.

| Runtime | Schedule | Aligned | Unaligned by one byte |
| --- | --- | ---: | ---: |
| V8 | GP mask | 11,295 → 20,050 (1.78×) | 11,417 → 19,378 (1.70×) |
| JavaScriptCore | SIMD mask | 11,852 → 17,675 (1.49×) | 11,300 → 16,650 (1.47×) |
| Wago | SIMD mask | 10,033 → 14,869 (1.48×) | 9,531 → 14,200 (1.49×) |

Against stock SIMD in separate pairs, the SIMD mask schedule reached
1.83–1.84× on V8, 1.46–1.49× on JavaScriptCore, and 1.47–1.50× on Wago.
Against the handwritten implementation it reached 1.26–1.27×, 1.06–1.07×,
and 1.13–1.14× respectively. The capture includes both placements at
64 KiB and 1 MiB. [Samples, Wasm hashes, and V8 instructions](results/arm64-masked-mixer.tar.gz).

The ARM64 profiles select those schedules at 64 KiB for two-input
constant-mask mixers with two word multiplications and three logical
right shifts. The default hot loops match the measured loops exactly,
and the 24-program corpus builds are byte-identical with the rule enabled
and disabled. Set `AS_SIMD_MASKED_MIXER=0` to disable the default.

```sh
arch=arm64
atock -t test -- sh -ec 'npm run build:transform
  sh corpora/alu-mix/masked-fingerprint.sh "$1" build
' sh "$arch"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh build/masked-mixer/wago-build corpora/stream-order/wago.go
atock -t bench -d 'as-simd: masked fingerprints' -e 2m -- \
  sh corpora/alu-mix/masked-fingerprint.sh "$arch" measure build/masked-mixer/wago-build/wago
node corpora/stream-cursors/report-tiles.mjs corpora/applications/buffers.ts "build/masked-mixer/$arch/results"
```

Set `AS_SIMD_BUFFER_PHASE=1` for the measurement and report commands
and read the unaligned samples from `results-phase1`.

#### Keeping the GP words in GP registers through the store

The `split` schedule alternates SIMD blocks with two GP words as before,
then commits each GP result with two 64-bit stores. M4 V8 emitted two
`str x` instructions for that block where the reassembled version
emitted a `str q`. The subsequent vector block still uses a SIMD
store. The bounds and overlap guard preserves the original store order
on unsafe spans. The `parallel` schedule separately tests independent
ANDs and an OR for the constant-mask selection.

The 1 MiB RGB565 fingerprint results below use the selected schedule
for each host and runtime. Throughput is MiB/s per input span in the
stock SIMD pair. Ranges against handwritten code cover both placements.

| Host | Runtime | Schedule | Aligned MiB/s | Unaligned MiB/s | vs. stock SIMD | vs. handwritten |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | Split | 20,251 | 19,727 | 1.97–2.01× | 1.37–1.38× |
| M4 Max | JavaScriptCore | SIMD mask | 17,729 | 17,068 | 1.48–1.49× | 1.05–1.06× |
| M4 Max | Wago | SIMD mask | 15,119 | 14,550 | 1.46–1.48× | 1.14× |
| Ryzen 5950X | V8 | Split | 10,226 | 9,434 | 1.85–1.91× | 1.45× |
| Ryzen 5950X | JavaScriptCore | SIMD mask | 5,993 | 5,846 | 1.39× | 1.06× |
| Ryzen 5950X | Wago | Split | 6,676 | 6,529 | 1.17–1.19× | 1.07–1.10× |

Against the otherwise identical GP-word schedule with a SIMD store,
split stores gained about 2% on M4 V8 and 6–8% on Ryzen V8. On
Ryzen JavaScriptCore, using GP arithmetic on every block reached
1.54× stock on aligned inputs and 1.36× on unaligned inputs. The
alternating SIMD-mask schedule had the higher minimum across those
placements. Independent constant masks did not provide a consistent
gain across both architectures. The samples also cover 64 KiB at
aligned addresses.
[M4 samples and Wasm](results/arm64-masked-schedules.tar.gz) ·
[Ryzen samples and Wasm](results/x64-masked-schedules.tar.gz).

```sh
export AS_SIMD_MASKED_MIXER_CONSTANT_SWEEP=1
arch=arm64
atock -t test -- sh corpora/alu-mix/masked-fingerprint.sh "$arch" build
atock -t test -- sh corpora/alu-mix/masked-fingerprint.sh "$arch" qualify
capture=$(mktemp -d)
tar -xzf "corpora/alu-mix/rotations/results/$arch-masked-schedules.tar.gz" -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
AS_SIMD_MASKED_INPUT="$capture/input.bin" node corpora/alu-mix/report-masked-schedules.mjs \
  "$capture" "$capture/unaligned" 1 1048576
```

The explicit schedules also accept a third advancing input that supplies
the mask. The grouped loop checks the mask span and its overlap with the
destination along with the two color inputs. To reproduce, set
`AS_SIMD_MASKED_MIXER_RUNTIME=1` for the build and measurement and use
`build/masked-mixer-runtime/$arch/results` for the report. The runtime
fixture checks every output byte and the writes made before a bounds trap.

At 64 KiB, the runtime-mask comparison on M4 Max reached these rates.
Each speedup uses the corresponding stock SIMD build with the same
input placement.

| Runtime | Selected mask | Aligned MiB/s | Unaligned MiB/s |
| --- | --- | ---: | ---: |
| V8 | GP | 17,727 (1.73×) | 16,990 (1.71×) |
| JavaScriptCore | SIMD | 15,751 (1.39×) | 14,352 (1.35×) |
| Wago | SIMD | 8,240 (1.17×) | 11,475 (1.20×) |

At 1 MiB, these schedules ranged from 1.42–1.58× over guarded SIMD in
V8, 0.88–1.61× in JavaScriptCore, and 1.05–1.23× in Wago. The batches
ran on AC power with an active background VM. The optimized modules
passed the same mask oracle for both deployment targets, and all three
previous ARM64 constant-mask default modules rebuilt byte for byte.
[Raw timings and V8 instructions](results/arm64-masked-mixer-runtime.tar.gz).

### GP arithmetic on every block

`AS_SIMD_MASKED_MIXER=all-vector` keeps the mask selection in SIMD and
uses GP arithmetic for both lanes on every block. `all-words` computes
the selection in GP registers as well. The four-block guard and vector
stores are the same as in the alternating comparison.

At 256 KiB on M4 Max, the preferred schedule for each runtime reached
these input rates and direct ratios against stock SIMD:

| Runtime | Schedule | Aligned MiB/s | Unaligned MiB/s |
| --- | --- | ---: | ---: |
| V8 | Alternating, GP select | 18,411 (1.77×) | 17,799 (1.77×) |
| JavaScriptCore | GP arithmetic on every block, SIMD select | 18,251 (1.57×) | 17,652 (1.58×) |
| Wago | Alternating, SIMD select | 12,095 (1.19×) | 12,205 (1.22×) |

JavaScriptCore’s all-vector profile also reached at least 1.51× stock
SIMD at 64 KiB. At 1 MiB its throughput fell below the alternating
schedule in both placements. Set `AS_SIMD_MASKED_MIXER_ALL_GP=1`
along with `AS_SIMD_MASKED_MIXER_RUNTIME=1` to reproduce the sweep.
Use `build/masked-mixer-runtime-all/$arch/results` for the aligned report.
[Samples, hashes, and emitted loops](results/arm64-masked-mixer-runtime-all.tar.gz).

The ARM64 profiles select these runtime-mask schedules for spans of
64–256 KiB per input. At both ends of that range, the builds check
output, overlaps, and trap prefixes against stock SIMD. The default
hot loops match the measured loops and the previous constant-mask and
24-program application modules rebuild byte for byte.

To inspect the native instruction order without timing the code, set
`dir="$AS_SIMD_ROTATE_ROOT/arm64-v8"` after building and run this for the
guarded serial and interleaved modules.

```sh
for mode in serial4 pipeline4; do
  node --no-liftoff --no-wasm-lazy-compilation --print-wasm-code \
    -e 'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))' "$dir/$mode.wasm" \
    > "$dir/$mode.asm"
done
```

```sh
npm run build:transform
export AS_SIMD_ROTATE_ROOT=build/rotate-pipeline AS_SIMD_ROTATE_PIPELINE_SWEEP=1
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json \
  > build/twitter.min.json
for engine in v8 jsc wago; do
  sh corpora/alu-mix/rotations/build.sh arm64 "$engine"
done
sh corpora/json-as/digit-runs/build-wago.sh "$AS_SIMD_ROTATE_ROOT/wago-runner" corpora/stream-order/wago.go
out="$AS_SIMD_ROTATE_ROOT/results"
python3 ~/benchmark-lock.py --wait --planned-minutes 2 --owner 'as-simd: interleaved GP and SIMD rotations' -- \
  sh corpora/alu-mix/rotations/measure.sh arm64 build/twitter.min.json "$out" "$AS_SIMD_ROTATE_ROOT/wago-runner/wago"
node corpora/alu-mix/rotations/report.mjs arm64 build/twitter.min.json "$out" "" wago
```

## Byte-shuffle rotations

The ARM64 V8, JavaScriptCore, and Wago profiles recognize fixed byte
shuffles and swizzles that rotate each 64-bit lane independently.
The two lanes may rotate by different distances. The transform requires
a single effective input and keeps the original expression when ignoring
an operand could discard an effect. Set `AS_SIMD_MIXED_BYTE_ROTATES=0`
to isolate the rule. Set it to `1` to test the original opt-in schedule
and use the matcher in fused map loops that share a SIMD load.

The byte-rotation corpus uses left rotates of 24 bits and right rotates
of 16 bits. V8 uses GP arithmetic and a SIMD store in the bulk loop.
JavaScriptCore uses GP arithmetic for the multiply chains. Wago alternates
SIMD and GP for the mixer and uses a vector store for the hash rounds.
JavaScriptCore and Wago keep the shuffle-only bulk loop in SIMD. Tests
cover independent masks, cross-lane controls, out-of-range swizzle indices,
live locals, overlap, and traps.

| Runtime | Mixer plain → default | Hash rounds plain → default | Permutation plain → default |
| --- | ---: | ---: | ---: |
| V8 | 9,412 → 18,126 | 7,539 → 19,847 | 13,157 → 33,837 |
| JavaScriptCore | 11,676 → 18,879 | 8,755 → 22,329 | 47,842 → 53,197 |
| Wago | 7,797 → 15,808 | 6,140 → 16,538 | 14,584 → 35,860 |

Rates are MiB/s per input span at 1 MiB on M4 Max. V8 rates come from
the plain-versus-GP and GP-versus-GP-with-vector-store pairs. The latter
pair gained 3–7% from the vector store at 1 MiB and 10–13% at 64 KiB.
GP and handwritten V8 rates were within 1% in their direct comparison
at 1 MiB. JavaScriptCore beat the handwritten mixer and hash rounds by
13% and 19% at 1 MiB. Wago's corresponding gains were 22% and 9%.
All three default binaries matched the measured profiles byte for byte.
The 24-program application modules also rebuilt byte for byte with the
byte-rotate rules enabled and disabled in the tested ARM64 profiles.
The December 13, 2026 batch used AssemblyScript 0.28.20, Node 26.4.0,
Bun 1.4.0, and Wago `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.
It also covers 1 KiB and 64 KiB. The host ran on AC power with an
active VM and compiler activity. [Raw samples](results/arm64-byte-rotates.tar.gz),
[paired rates](results/arm64-byte-rotates.txt).

In SIMD-free builds, fixed shuffles that rotate an entire 64-bit word
lower to one `i64.rotr` per rotated word. Each output word can pick a
different input word and rotation distance. The two-word code-shape
fixture goes from ten Wasm bitwise instructions to two rotates.
`AS_SIMD_WORD_SHUFFLE_ROTATES=0`
restores the grouped masked shifts for comparison.

```sh
npm run build:transform
export AS_SIMD_ROTATE_ROOT=build/rotate-bytes AS_SIMD_ROTATE_BYTES=1 AS_SIMD_ROTATE_MEMORY_SWEEP=1
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json \
  > build/twitter.min.json
for engine in v8 jsc wago; do
  sh corpora/alu-mix/rotations/build.sh arm64 "$engine"
done
sh corpora/json-as/digit-runs/build-wago.sh "$AS_SIMD_ROTATE_ROOT/wago-build"
WAGO_STREAM_RUNNER="$AS_SIMD_ROTATE_ROOT/wago-build/wago"
out="$AS_SIMD_ROTATE_ROOT/receipts"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: ARM64 byte rotations' -- \
  sh corpora/alu-mix/rotations/measure.sh arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/alu-mix/rotations/report.mjs arm64 build/twitter.min.json "$out" "" wago
```

The build's `control` profile keeps the byte matcher disabled. Its `auto`
profile explicitly enables the opt-in matcher. The default V8 build
matches `gp-store`, and the default JavaScriptCore and Wago builds
match `auto`.

## Shift-and-rotate scheduling

The x64 V8 and Wago profiles schedule eligible rotating multiply chains in
both register classes. V8 uses GP for the whole unrolled group when the
expression has three or more multiplies. JavaScriptCore uses GP for all
eligible rotate chains. The ordinary tail preserves vector-local and
memory behavior. Set `AS_SIMD_MIXED_ROTATES=0` to isolate the rule or use
`mixed` or `gp` to select a schedule explicitly.

## Runtime rotate counts

The ARM64 V8, JavaScriptCore, and Wago profiles recognize complementary
64-bit shifts with a shared runtime count in an eligible SIMD loop.
The GP schedule folds an OR of the shifted words into a rotate. If a
shift assigns its count to a local, each half starts from the original
scalar state. After the store, the optimizer publishes the count
updates for later instructions in the original function.
Set `AS_SIMD_MIXED_VARIABLE_ROTATES=0` to isolate the scheduling change
or `1` to try it on another supported profile.
WebAssembly reduces both distances modulo 64, including zero and
negative counts. XOR is excluded because it can clear a lane when both
masked shifts are zero. [WebAssembly integer operations](https://webassembly.github.io/spec/core/exec/numerics.html#op-irotl).

At 64 KiB on M4 Max, the parameterized mixer reached the following
MiB/s. Each JavaScript comparison uses its own paired samples.

| Runtime | Previous optimizer → automatic | Handwritten mix → automatic |
| --- | ---: | ---: |
| V8 | 7,821 → 15,296 (1.96×) | 14,126 → 15,276 (1.08×) |
| JavaScriptCore | 8,992 → 18,065 (2.01×) | 13,976 → 17,803 (1.27×) |
| Wago | 7,267 → 10,592 (1.46×) | 9,909 → 10,592 (1.07×) |

The V8 permutation improved by 1.45× over the previous optimizer.
This first capture predates support for the compiler-generated count
assignment in the hash-round fixture. [Initial paired samples](results/arm64-variable).

The follow-up capture measured the two hash rounds after adding support
for the count assignment. The default profiles rebuild the measured
automatic modules byte for byte.

| Runtime | Previous optimizer → automatic | Handwritten mix → automatic |
| --- | ---: | ---: |
| V8 | 6,854 → 19,250 (2.81×) | 11,440 → 19,295 (1.69×) |
| JavaScriptCore | 7,119 → 18,592 (2.61×) | 11,004 → 18,285 (1.66×) |
| Wago | 6,201 → 9,672 (1.56×) | 8,257 → 9,672 (1.17×) |

The 24-program application modules rebuilt byte for byte with the new
rule on and off in each ARM64 profile. The count tests cover overlapping
addresses, source and destination traps, and count locals read after
the store. Both captures ran on AC with background VM and desktop
activity. [Follow-up receipts and summary](results/arm64-variable-count-writes).

```sh
npm run build:transform
export AS_SIMD_ROTATE_ROOT=build/rotate-variable AS_SIMD_ROTATE_VARIABLE=1
for engine in v8 jsc wago; do
  sh corpora/alu-mix/rotations/build.sh arm64 "$engine"
done
out="$AS_SIMD_ROTATE_ROOT/receipts"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: variable rotate schedules' -- \
  sh corpora/alu-mix/rotations/measure.sh arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/alu-mix/rotations/report.mjs arm64 build/twitter.min.json "$out" "" wago
```

## Throughput

Rates are MiB/s of input at 64 KiB on Hub's Ryzen 7 7800X3D. The programs
apply a 64-bit rotate mixer, two XXH64-style rounds, and a rotate/XOR
permutation independently to each word. The rates combine medians from
fresh processes with opposite module orders.

| Engine and program | Plain SIMD | Automatic | Speedup |
| --- | ---: | ---: | ---: |
| V8 rotate mixer | 6,504 | 11,410 | 1.75× |
| V8 hash rounds | 4,754 | 11,809 | 2.48× |
| V8 rotate/XOR permutation | 15,528 | 28,038 | 1.81× |
| JavaScriptCore rotate mixer | 4,472 | 9,304 | 2.08× |
| JavaScriptCore hash rounds | 4,027 | 11,842 | 2.94× |
| JavaScriptCore rotate/XOR permutation | 14,231 | 22,213 | 1.56× |
| Wago rotate mixer | 7,858 | 9,310 | 1.18× |
| Wago hash rounds | 5,967 | 9,083 | 1.52× |
| Wago rotate/XOR permutation | 13,525 | 20,970 | 1.55× |

Against the previous transform, the automatic hash rounds reached
1.89× on V8, 2.93× on JavaScriptCore, and 1.49× on Wago. Against the
handwritten four-way GP loop, the corresponding ratios were 1.01×, 1.00×,
and 1.19×. Small differences near parity are sensitive to the background
game and desktop activity recorded in the Hub samples. The new rule
leaves the prior x64 V8 and Wago schedule for the rotate/XOR permutation
in place. The existing 24-program application module was byte-identical
with the rotate rule enabled and disabled across the three x64 profiles.

An earlier M4 capture explored forced mixed schedules. The ARM64 defaults
below use a larger sweep that also compares pure GP arithmetic, SIMD loads,
and SIMD stores.
[V8 samples](../../results/hub-rotate-chains-node-plain-auto-forward.jsonl),
[JavaScriptCore samples](../../results/hub-rotate-chains-bun-plain-auto-forward.jsonl),
[Wago samples](../../results/hub-rotate-chains-wago-forward.jsonl),
[M4 V8 samples](../../results/arm64-rotate-chains-node-plain-mixed-forward.jsonl),
[M4 JavaScriptCore samples](../../results/arm64-rotate-chains-bun-plain-mixed-forward.jsonl).

## ARM64 defaults and memory scheduling

The ARM64 V8 profile alternates SIMD and GP iterations for the rotate mixer
and rotate/XOR permutation. JavaScriptCore runs rotating multiply chains in
GP registers and packs the finished pair for one SIMD store. V8 and Wago use
that same store schedule for the multiply-heavy rounds. Wago alternates
SIMD and GP iterations for the mixer. JavaScriptCore and Wago retain their
prior schedules for the permutation without multiplies.

The single SIMD store snapshots both source words before writing and checks
the full output span. A second experiment reads the two GP words from one
SIMD load. Use `AS_SIMD_MIXED_WORD_MEMORY=load|store|both` to force these
memory schedules, or `AS_SIMD_MIXED_WORD_MEMORY=0` to keep separate GP loads
and stores within the chosen loop schedule. `AS_SIMD_MIXED_ROTATES=0`
isolates the entire rotation rule. The input may be unaligned or overlap
the destination. Shared memories keep their original order.

Paired plain SIMD → default throughput in MiB/s at 64 KiB on an M4 Max.
Both timing batches ran on AC with a background VM. Wago uses separately
rotated variant order and checks each requested input length.

| Runtime | Rotate mixer | Hash rounds | Rotate/XOR permutation |
| --- | ---: | ---: | ---: |
| V8 | 8,455 → 18,014 (2.13×) | 6,902 → 19,329 (2.80×) | 21,628 → 37,209 (1.72×) |
| JavaScriptCore | 10,049 → 16,933 (1.68×) | 7,858 → 19,120 (2.43×) | 33,925 → 33,790 (1.00×) |
| Wago | 8,157 → 15,580 (1.91×) | 6,899 → 15,352 (2.23×) | 24,581 → 25,321 (1.03×) |

Compared with the same GP arithmetic and two GP stores, one SIMD store
improved hash rounds by 9% in V8, 7% in JavaScriptCore, and 19% in Wago.
Using SIMD for both loads and stores was slower than using SIMD only for
stores in all three hash-round comparisons. The default hash rounds were
7–21% faster than the handwritten four-way GP loop. At 1 KiB, Wago's
throughput includes a larger share of runner call overhead, and the mixer
and hash rounds gained 16% and 19%. [Raw timings and all sizes](results/arm64-memory).

V8's ARM64 machine code contains GP `ror` and `mul` alongside SIMD shifts
inside the same unrolled mixer loop. The hash-round loop uses GP `ror` and
`madd` followed by a `str q` for each finished pair. The disassembly shows
which instructions the engine selected. Throughput measures their combined
effect, and the capture has no per-cycle issue counters.

## Reproduce

Use [AssemblyScript 0.28.20 and the pinned Twitter input](../../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../../stream-order#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. The corpus checks unaligned and
overlapping spans, observable writes before traps, and main-loop tails.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  sh corpora/alu-mix/rotations/build.sh x64 "$engine"
done
node transform/__tests__/mixed-lanes.test.mjs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: fused 64-bit rotates' -- \
  sh corpora/alu-mix/rotations/measure.sh x64 build/twitter.min.json build/rotate-chains/results "$WAGO_RUNNER"
node corpora/alu-mix/rotations/report.mjs x64 build/twitter.min.json build/rotate-chains/results '' wago
```

To verify the archived Hub samples, replace the final three arguments to
the reporter with `corpora/results hub-rotate-chains- wago`. For M4, select
`arm64` when building the V8 and JavaScriptCore profiles and when running
the measurement and reporting scripts. Use `corpora/results arm64-rotate-chains-`
to verify the archived M4 samples.

For the ARM64 memory sweep at 1 KiB, 64 KiB, and 1 MiB, rebuild the Wago
runner at `40aa8e2f4d6be40040bc2dca142cf85482c389a0` and run:

```sh
export AS_SIMD_ROTATE_MEMORY_SWEEP=1
export WAGO_STREAM_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/rotate-chains/memory-results
for engine in v8 jsc wago; do
  sh corpora/alu-mix/rotations/build.sh arm64 "$engine"
done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: rotate memory sweep' -- \
  sh corpora/alu-mix/rotations/measure.sh arm64 build/twitter.min.json "$out" "$WAGO_RUNNER"
node corpora/alu-mix/rotations/report.mjs arm64 build/twitter.min.json "$out" '' wago
```

Extract the ARM64 memory archive into the results directory to replay
the measurements against the rebuilt Wasm. The reporter verifies every
input length, module hash, payload hash, and Wago revision.

To inspect the V8 machine code on ARM64, compile the same module with
TurboFan and print the resulting code:

```sh
node --no-liftoff --no-wasm-lazy-compilation --print-wasm-code \
  -e 'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))' \
  build/rotate-chains/arm64-v8/auto.wasm
```
