# Widened SIMD arithmetic

The transform folds two identical integer widens followed by multiplication
into a widening multiply. It also folds an even/odd lane split, widen, and
add into a pairwise widening sum when both shuffles read the same vector.
The pass preserves the order of potentially trapping loads and rejects
mixed signedness or lane selections that differ from the fused instruction.

The four AssemblyScript kernels model signed PCM products, unsigned
fixed-point phase products, luminance pair sums, and stereo channel sums.
The handwritten source selects the fused SIMD instructions directly.

## Apple M4 Max

These are MiB/s of input at 1 MiB. Each cell gives plain SIMD /
as-simd with the new pass disabled / handwritten SIMD / automatic.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM products | 37,882 / 37,786 / 37,794 / **37,413** | 35,856 / 37,488 / 37,306 / **37,793** | 23,290 / 28,610 / 23,951 / **37,646** |
| Phase products | 27,122 / 27,029 / 37,855 / **37,870** | 26,153 / 26,441 / 36,828 / **37,648** | 18,393 / 21,426 / 24,272 / **36,384** |
| Luminance pair sums | 34,640 / 34,650 / 57,537 / **57,503** | 46,411 / 48,128 / 57,708 / **57,137** | 17,952 / 33,270 / 27,173 / **44,224** |
| Stereo pair sums | 30,691 / 34,547 / 57,408 / **57,494** | 44,943 / 48,721 / 59,115 / **57,583** | 17,891 / 33,103 / 27,338 / **43,788** |

Against the same transform profile with this pass disabled, the phase
products gained **40–70%** across the three runtimes. The pair sums
gained **66% on V8**, **18–19% on JavaScriptCore**, and **32–33% on
Wago**. On the JS engines, automatic throughput was within 3% of
handwritten SIMD. Wago's automatic builds also use the loop scheduler,
which is enabled in both the control and automatic builds.

Captured December 12, 2026 on AC power with a background VM, at
`d6cc1c3a`. Rates combine medians from both execution orders. The
report verifies module and payload digests. Both target builds pass a
scalar oracle and overlap and trap checks. ARM64 V8, JavaScriptCore,
and Wago now select the pass at `-O3` and produce the measured Wasm
byte for byte. [Raw samples](results/arm64)

## Reproduce

Build the [stream runner](../stream-order#reproduce) from the current
source against Wago revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.
Use the [pinned Twitter fixture](../README.md#build-the-24-standalone-programs).

```sh
npm run build:transform
arch=arm64
sh corpora/widened-arithmetic/build.sh "$arch"
out=build/widened-arithmetic/results
export AS_SIMD_HALFWORD_SUITE=widened-arithmetic
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: widened SIMD arithmetic' -- \
  sh corpora/dot/measure-halfword.sh "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Set `AS_SIMD_WIDENED_ARITHMETIC=0` to disable the pass.
Set `AS_SIMD_WIDENED_ARITHMETIC=1` to test it on other targets.

## Coefficients that fit the original lane width

With `AS_SIMD_WIDENED_PRODUCTS_COEFFICIENTS=1`, the widening pass
repackages constant coefficients when their upper bits already match
the source lane's sign or zero extension. It also recognizes a
broadcast runtime coefficient widened from a matching 32-bit type.
The fused instruction evaluates the original operands in the same
order. A coefficient that needs more bits keeps the full-width
multiply.

The [fixture](coefficients.ts) checks signed PCM gains, unsigned phase
scaling, signed coordinate scaling with a loaded coefficient, and a
sequence factor that exceeds 32 bits. The build checks exact output,
overlap, and writes before traps. It verifies the relevant instruction
in each exported Wasm body.

```sh
arch=x64
out=build/widened-coefficients/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- env "PATH=$PATH" GOPATH="$(go env GOPATH)" GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -ec '
  npm run build:transform
  sh corpora/widened-arithmetic/build.sh "$1" widened-coefficients
  cp ../json-as/assembly/__benches__/payloads/twitter.min.json "$2/input.bin"
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner" corpora/stream-order/wago.go "$3"
' sh "$arch" "$out" "$revision"
atock -t bench -d 'as-simd: widened coefficients' -e 3m -- env "PATH=$PATH" \
  sh corpora/measure-paired-streams.sh "$out" widened-coefficients "$revision" auto
node --input-type=module - "$out" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const build = process.argv[2];
reportStreams(build + "/results", {
  build, profiles: ["plain", "control", "hand", "auto"],
  baselines: ["plain", "control", "hand"], candidates: ["auto"],
  kernels: ["pcmGains", "phaseScale", "coordinateScale", "sequenceScale"],
});
JS
```

## Signed halfword pair products

The widening pass also recognizes a sum of two signed halfword
products when both inputs are split into complementary even and odd
lanes. It replaces the shuffles, widens, multiplies and add with one
`i32x4.dot_i16x8_s` instruction. Constant coefficient pairs can be
repacked when each widened coefficient fits in a signed halfword.
The rewrite preserves the initial operand order and checks for writes
between the original local reads. The all-`-32768` pair wraps to
`0x80000000` in both forms.

Rates are 1 MiB input MiB/s on M4 Max. Each cell gives plain SIMD /
the same transform with widening fusion disabled / handwritten SIMD /
automatic. The JavaScript plain and handwritten results come from
separate pairs with a common control.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Stereo products | 14,084 / 14,149 / 36,661 / **37,041** | 21,802 / 21,716 / 37,263 / **36,476** | 7,534 / 19,208 / 22,620 / **26,710** |
| Weighted luminance pairs | 24,189 / 30,593 / 43,181 / **56,634** | 45,658 / 55,755 / 53,166 / **55,318** | 14,719 / 32,900 / 27,280 / **36,854** |
| Complex squared magnitude | 24,114 / 27,403 / 56,433 / **56,081** | 31,686 / 34,015 / 52,771 / **55,510** | 12,541 / 26,930 / 26,568 / **32,709** |

The stereo products gained **2.62× on V8**, **1.68× on JavaScriptCore**,
and **1.39× on Wago** against the same transform with the pass off.
The Wago profile combines this arithmetic fusion with its existing loop
scheduler. The smaller 64 KiB cases are included in the archive.

All three regular ARM64 profiles emit the dot through the existing
`-O3` widening pass. The checks cover independent scalar references,
coefficient range limits, mixed signedness, local writes, overlapping
buffers and writes before traps. The capture used AC power with an
active background VM and indexing. [Raw paired samples](results/arm64-paired-products.tar.gz).

```sh
npm run build:transform
arch=arm64
sh corpora/widened-arithmetic/build.sh "$arch" widened-paired-products
out=build/widened-paired-products/results
export AS_SIMD_HALFWORD_SUITE=widened-paired-products
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: paired DSP products' -- \
  sh corpora/dot/measure-halfword.sh "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

To verify the archived capture, extract it into `"$out"` in place of
the timing step and run the reporter against the rebuilt modules.

## Widening sums without Wasm SIMD

The ARM64 packed-arithmetic profile replaces lane-by-lane sums with
two masked 64-bit additions per vector. For signed inputs, it
recenters both operands and subtracts the bias with guard bits
between the widened lanes.

Each cell gives the previous and current SWAR rates in MiB/s
for 1 MiB on M4 Max.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Unsigned byte pairs | 9,208 / **28,044** | 8,690 / **29,221** | 5,249 / **16,201** |
| Signed byte pairs | 6,240 / **18,401** | 7,018 / **19,177** | 4,861 / **12,959** |
| Unsigned halfword pairs | 9,227 / **28,095** | 8,454 / **27,521** | 8,925 / **17,783** |
| Signed halfword pairs | 9,301 / **18,987** | 9,201 / **20,346** | 8,797 / **13,801** |

The automatic pass reached **1.57–3.36×** the previous SWAR
lowering. The automatic loops also exceeded the handwritten
SWAR loops using the same packed arithmetic. Native SIMD remained
faster on all four inputs.

In the complete zlib stored-block encoder, the same substitution
changed throughput by less than 1% on each runtime. This comparison
uses the same handwritten SIMD Adler implementation in both
SIMD-free builds. It reached 62.6 MiB/s on V8, 76.4 on JavaScriptCore,
and 50.7 on Wago. Independent zlib inflation verified the full
outputs across Adler chunk and DEFLATE stored-block boundaries.
For complete encoder timings with the grouped SIMD/GP schedules,
see the [zlib results](../zlib).

The standalone capture at `58ed3ca2` checked both buffer orders,
unaligned and overlapping accesses, writes before traps, and
fallback scratch values. V8, JavaScriptCore, and Wago measured the
same profile on AC power with an active background VM.
[Standalone samples](results/packed-arm64), [zlib samples](results/adler-arm64).

```sh
npm run build:transform
AS_SIMD_HALFWORD_SUITE=widened-words sh corpora/dot/build-halfword.sh arm64
sh corpora/widened-arithmetic/build-adler.sh arm64
out=build/widened-words/results
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: packed sums and zlib' -- sh -ec '
  AS_SIMD_HALFWORD_SUITE=widened-words sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$1" "$2" 1048576
  AS_SIMD_HALFWORD_SUITE=adler-pairwise sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json build/adler-pairwise/results "$2" 1048576
' sh "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/adler-pairwise/results
```

The SIMD-free ARM64 profile selects this rewrite at `-O3` with
`AS_SIMD_WORD_ARITHMETIC=1`. Use `AS_SIMD_WORD_PAIRWISE_SUMS=0`
to disable it or `1` to test it on another target.

## Keeping the complete zlib checksum in GP locals

Scalar lane extraction and four-lane wrapping sums can now read
the two packed words directly. The transform also distinguishes
locals with the same name in separate blocks, so a scalar in a
sibling block no longer forces the vector to stay a managed
object. The SIMD-free Adler loop then runs without allocating
vectors or calling portable lane-extraction wrappers.

At 1 MiB on M4 Max, complete encoder throughput in MiB/s was:

| Runtime | Previous SIMD fallback | Packed word locals | Handwritten SWAR | Native SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 62.5 | **3,569** | 7,467 | 14,588 |
| JavaScriptCore | 76.5 | **3,083** | 6,950 | 13,843 |
| Wago | 49.9 | **2,901** | 5,325 | 11,091 |

Removing the allocations improved the same SIMD-free encoder
**40–58×** across the three runtimes. The handwritten SWAR
checksum still ran **1.84–2.25×** as fast as the automatic
build. All variants passed independent zlib inflation checks
across checksum chunk and stored-block boundaries.

Captured December 12, 2026 at `cfa56c9e` on AC power with a
background VM. The ARM64 packed-arithmetic profile selects this
rewrite at `-O3` with `AS_SIMD_WORD_ARITHMETIC=1`. Its output
matches the measured Wasm byte for byte. Set
`AS_SIMD_WORD_SCALAR_READS=0` to disable the rewrite or `1`
to test it on another target. [Raw samples](results/adler-word-locals-arm64)

```sh
npm run build:transform
sh corpora/widened-arithmetic/build-adler.sh arm64 adler-word-locals
out=build/adler-word-locals/results
export AS_SIMD_HALFWORD_SUITE=adler-word-locals
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: zlib word locals' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

### Range-proven weighted dots

When the compiler can prove that the halfwords came from unsigned
byte widening or unsigned byte-pair sums, it checks whether each
pair's weighted result fits in 16 bits. For eligible nonnegative
coefficients, one 64-bit multiplication puts the two weighted
products in the same 16-bit field. The existing dot lowering
handles signed coefficients and pairs that can overflow.

On M4 Max at 1 MiB, the complete zlib encoder improved another
**11–13%** over the allocation-free build. Rates are MiB/s.

| Runtime | Packed word locals | With packed dots | Handwritten SWAR |
| --- | ---: | ---: | ---: |
| V8 | 3,522 | **3,992** | 7,663 |
| JavaScriptCore | 3,101 | **3,452** | 6,870 |
| Wago | 2,874 | **3,257** | 5,331 |

Captured December 12, 2026 at `68def65f` on AC power with a
background VM and Docker activity. The ARM64 packed-arithmetic
profile emits the measured Wasm byte for byte. Both target
builds passed the zlib inflation checks. The dot test verifies
the maximum eligible result of 65,535 and compares the signed
and overflowing cases with native SIMD.
[Raw samples](results/adler-bounded-dot-arm64)

To reproduce this run, use `adler-bounded-dot` in place of
`adler-word-locals` in the commands above. Use
`AS_SIMD_WORD_BOUNDED_DOT=0` to isolate the previous profile
or `1` to test the rewrite on another target.

## Quarter-weight interpolation

The transform recognizes unsigned widened `(3*a + b + 2) >> 2`
in both halves of a 16-byte vector. It computes the floor average
of both inputs, then takes the ceiling average of that result
and the heavier input. Complementing the inputs and output of
the inner rounded average gives the floor average exactly.
The resulting byte or halfword lanes require no widening,
multiplication, or narrowing. The matcher checks that both halves
read the same operands and that intervening writes cannot change
their values.

These 1 MiB M4 Max rates are MiB/s of the first input plane.
Each cell gives plain SIMD / handwritten SIMD / automatic SIMD.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 8-bit blend | 14,816 / 39,980 / **36,172** | 17,024 / 35,766 / **35,081** | 12,044 / 18,983 / **23,013** |
| 16-bit blend | 14,880 / 37,166 / **36,610** | 17,135 / 36,603 / **36,061** | 12,367 / 19,697 / **22,879** |

The new rule reached **1.85–2.46×** plain SIMD at 1 MiB.
Against the same transform with the rule disabled, throughput
increased **2.44×** on V8, **2.11–2.16×** on JavaScriptCore,
and **1.39–1.45×** on Wago. V8's 8-bit result was 9.5% below
handwritten at 1 MiB. The 16-bit V8 result and both JavaScriptCore
results were within 2% of handwritten. Wago was 16–21% faster
than handwritten. JavaScript rates come from separate paired
comparisons sharing a control. The host was on AC with a VM and
Spotlight indexing active. [Raw samples and host snapshot](results/weighted-average-arm64).

The ARM64 V8, JavaScriptCore, and Wago profiles select the rewrite
by default. Set `AS_SIMD_WEIGHTED_AVERAGE=0` to disable it.
The corpus checks every byte pair and 65,536 halfword pairs against
scalar rounding, as well as overlap and partial writes before traps.

```sh
npm run build:transform
sh corpora/widened-arithmetic/build.sh arm64 weighted-average
root=build/weighted-average
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
AS_SIMD_HALFWORD_SUITE=weighted-average python3 ~/benchmark-lock.py --wait --planned-minutes 3 \
  --owner 'as-simd: weighted interpolation' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$root/results" "$root/runner/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results"
```

## Unsigned 3:1 blends

The transform recognizes widened `(3*a + b + 2) >> 2` for unsigned
byte and halfword lanes. Native SIMD uses a floor average followed by a
ceiling average. The ARM64 SWAR profiles compute both averages in two
64-bit words with lane masks to prevent carries between lanes. The
transform accepts commuted adds and multiplies and checks that both
vector halves weight the same input. The two programs model 8-bit
and 16-bit luma blends.

These are MiB/s at 1 MiB on an M4 Max. The three numbers in each row
are the previous SWAR transform, the automatic packed SWAR pass, and
the automatic native SIMD pass. The JS native rates come from separate
pairs with plain SIMD.

| Runtime | Byte blend | Halfword blend |
| --- | ---: | ---: |
| V8 | 29 / 12,908 / 37,994 | 29 / 12,701 / 37,692 |
| JavaScriptCore | 36 / 14,809 / 44,854 | 36 / 14,738 / 37,320 |
| Wago | 25 / 10,120 / 21,202 | 25 / 10,188 / 21,338 |

At 1 MiB, packed SWAR was within 0.5% of or up to 3.8% faster than
handwritten SWAR. It reached 408–440× the previous SWAR code, which
boxed the widened intermediates. The packed multiply experiment was
29–38% slower than the two averages. Fused native SIMD reached
1.76–2.60× plain SIMD. The 64 KiB JavaScriptCore plain-SIMD byte
comparison varied substantially across pairs. The capture used AC
power with a background VM and active indexing.

The build checks all 65,536 byte pairs, 65,536 halfword edge and sampled
pairs, in-place and overlapping spans, and partial writes at a trap.
The ARM64 SWAR default matches the timed build byte for byte. The x64
build checks both opt-in schedules and retains its previous default.
[Rates](results/arm64-quarter-swar.jsonl) and [raw samples](results/arm64-quarter-swar.tar.gz).

```sh
npm run build:transform
sh corpora/widened-arithmetic/quarter-swar.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh build/quarter-swar/wago-build
python3 ~/benchmark-lock.py --wait --planned-minutes 8 --owner 'as-simd: packed 3:1 blends' -- \
  sh corpora/widened-arithmetic/quarter-swar.sh arm64 measure build/twitter.min.json build/quarter-swar/wago-build/wago
node corpora/saturating-mix/word-widened-mix-report.mjs arm64 build/twitter.min.json \
  build/quarter-swar/results/arm64 quarter-swar
```

Set `AS_SIMD_WORD_WEIGHTED_AVERAGE=0` to disable the SWAR fold,
`=1` to enable it, or `=multiply` for the packed multiply experiment.

### Signed crossfades and rounding

The same rewrite handles signed 8- and 16-bit samples and the four
integer biases in `(3*a + b + bias) >> 2`. The low bit selects
upward rounding for the inner average. The next bit selects upward
rounding for the outer average. Signed input is centered in the
unsigned lane range by flipping the sign bit, then flipped back after
both averages. This preserves the arithmetic shift for negative PCM
samples. The packed implementation uses an AND plus addition for a
floor average, and an OR plus subtraction for a ceiling average. It
masks the differences before shifting so adjacent lanes cannot
exchange bits.

Build the signed half-up blend with the commands below. Change
`AS_SIMD_QUARTER_BIAS` to `0`, `1`, or `3` to check the other
rounding modes, and use a separate build directory for each mode.
Set `AS_SIMD_QUARTER_SIGNED=0` for unsigned samples. The build runs a
scalar output check on every byte pair and 65,536 halfword pairs and
checks oversized and overlapping spans against plain SIMD.

At 1 MiB on M4 Max, automatic SIMD improved both signed blends in
both process orders. Rates count one input span, in MiB/s. Parentheses
compare against the same source compiled with plain SIMD or, for
SWAR, the previous SIMD-free optimizer.

| Runtime | 8-bit SIMD | 16-bit SIMD | 8-bit SWAR | 16-bit SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 22,047 (1.45×) | 22,276 (1.45×) | 11,248 (379×) | 11,154 (382×) |
| JavaScriptCore | 33,674 (1.95×) | 34,086 (1.97×) | 12,360 (343×) | 12,579 (344×) |
| Wago | 21,547 (1.75×) | 21,634 (1.74×) | 9,101 (370×) | 9,146 (366×) |

At that size, automatic SWAR reached 0.962–1.024× the separate
handwritten SWAR comparison across the three engines. The
packed-multiply experiment reached 0.64–0.76× the automatic SWAR
schedule. At `dc13e246`, the ARM64 defaults rebuilt to the measured SIMD
and automatic SWAR modules byte for byte.
[Raw receipts, manifest, and per-program rates](results/arm64-signed-crossfade.tar.gz).

```sh
export AS_SIMD_QUARTER_SIGNED=1 AS_SIMD_QUARTER_BIAS=2
export AS_SIMD_QUARTER_ROOT=build/quarter-signed
atock -t test -- sh -eu -c '
  npm run build:transform
  sh corpora/widened-arithmetic/quarter-swar.sh arm64 build
'
atock -t bench -d 'as-simd: signed 3:1 crossfades' -e 30m -- \
  sh corpora/widened-arithmetic/quarter-swar.sh arm64 measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
node corpora/saturating-mix/word-widened-mix-report.mjs arm64 build/twitter.min.json \
  "$AS_SIMD_QUARTER_ROOT/results/arm64" quarter-swar
```

### Mixed SIMD and GP tiles

`AS_SIMD_AVERAGE_PIPELINE=mixed2` lowers every second vector in a
four-vector tile to two packed words. `mixed4` lowers one vector per
tile. Both issue work for the next SIMD iteration before completing
the word stores. A word average masks the inter-lane boundaries before
shifting, and a complemented ceiling average becomes a floor average.
The guarded path requires a full in-bounds span and a forward-safe
destination. The regular path preserves the original iteration and
trap order for other spans.

The `simd` control uses the same span checks, tile width, and tail
with four SIMD iterations. The harness also builds the ordinary
runtime profile and the untransformed source. The rates from each
mixed schedule pair directly with the tile control on V8 and
JavaScriptCore. Wago rotates all five builds.

At 1 MiB, the mixed schedules reached **66–99%** of the matched
all-SIMD tiles on signed inputs. One packed iteration per tile came
within 1–2% on JavaScriptCore, and was slower on V8 and Wago.
Processing two packed iterations increased the Wasm memory instruction
count from 12 to 18 per tile, with the same total bytes transferred.
The mixed schedules remain opt-in.

The ARM64 V8 speed profile now selects the all-SIMD tile for signed
half-up crossfades of at least 64 KiB. All results below compare
directly against the same source compiled with plain SIMD, on M4 Max.
Rates are input MiB/s.

| Input | Buffer phase | Signed byte | Signed halfword |
| --- | ---: | ---: | ---: |
| 64 KiB | 0 | 29,161 (1.93×) | 29,680 (2.01×) |
| 64 KiB | 1 | 25,781 (1.73×) | 24,749 (1.66×) |
| 1 MiB | 0 | 34,582 (2.25×) | 34,570 (2.25×) |
| 1 MiB | 1 | 27,842 (1.86×) | 28,306 (1.88×) |

At aligned 1 MiB, the selected build reached **1.55×** the previous
V8 profile for both widths. With a one-byte offset it reached
**1.31×**. `AS_SIMD_AVERAGE_PIPELINE=0` restores the prior schedule.
[Experimental and selected-run receipts and module hashes](results/arm64-average-pipeline.tar.gz).

```sh
export AS_SIMD_QUARTER_PIPELINE=1 AS_SIMD_QUARTER_SIGNED=1
export AS_SIMD_QUARTER_ROOT=build/quarter-pipeline-signed
atock -t test -- sh -eu -c '
  npm run build:transform
  sh corpora/widened-arithmetic/quarter-swar.sh arm64 build
  sh corpora/json-as/digit-runs/build-wago.sh "$AS_SIMD_QUARTER_ROOT/runner"
'
atock -t bench -d 'as-simd: mixed interpolation tiles' -e 30m -- \
  sh corpora/widened-arithmetic/quarter-swar.sh arm64 measure build/twitter.min.json \
  "$AS_SIMD_QUARTER_ROOT/runner/wago"
node corpora/saturating-mix/word-widened-mix-report.mjs arm64 build/twitter.min.json \
  "$AS_SIMD_QUARTER_ROOT/results/arm64" quarter-pipeline
```

For the direct V8 comparison, export `AS_SIMD_QUARTER_QUALIFY_V8=1`
and time with `AS_SIMD_BUFFER_PHASE` set to `0` or `1`. Use
`quarter-v8-tile` as the reporter's suite and give it the corresponding
`results/arm64/phase-0` or `phase-1` directory.

### AMD64 crossfade comparisons

The AMD64 sweep adds the previous transform to the five tile profiles.
The JavaScript harness pairs the narrow SIMD fold and the all-SIMD
tile directly against both plain SIMD and the previous transform.
Wago rotates all six builds. The two mixed schedules also have direct
comparisons with the all-SIMD tile. Both process orders run at 1 KiB,
64 KiB, and 1 MiB, with vector-aligned buffers and with a one-byte offset.

On the Ryzen 9 5950X, the native narrowing fold improved every signed
and unsigned comparison against the previous profile in both process
orders. These are the two lane widths at 1 MiB with aligned buffers,
in input MiB/s. Parentheses compare directly with plain SIMD.

| Runtime | Unsigned | Signed |
| --- | ---: | ---: |
| V8 | 22,439–22,609 (3.01–3.03×) | 23,283–23,530 (3.27–3.34×) |
| JavaScriptCore | 21,116–22,131 (2.00–2.09×) | 22,803–23,602 (2.15–2.24×) |
| Wago | 18,044–18,097 (2.25×) | 17,507–17,639 (2.16–2.19×) |

At 1 MiB across both placements, the native fold reached
**1.31–1.77×** the previous V8 profile, **2.06–2.23×** the previous
JavaScriptCore profile, and **1.53–1.61×** the previous Wago profile.
At 1 KiB, Wago reached 1.12–1.15× plain SIMD. The extra all-SIMD
tile did not give a consistent gain and slowed offset buffers on
Wago. The mixed schedules remained below the matched all-SIMD
tile at 1 MiB.

The AMD64 V8, JavaScriptCore, and Wago speed profiles select the
native fold for the measured bias of two. Set
`AS_SIMD_WEIGHTED_AVERAGE=0` to restore the previous profile, or
`1` to try the fold for all four biases. All six default modules
match the timed binaries byte for byte. The 24-program cohort's
ARM64 and AMD64 modules also matched their archived hashes.
The captured runtimes were Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64` built with Go 1.27.1. The host snapshot recorded
background wasm.fyi processes.
[Raw receipts and per-program rates](results/ryzen-5950x-average-pipeline.tar.gz),
[module and payload hashes](results/ryzen-5950x-average-pipeline.json).

```sh
export AS_SIMD_QUARTER_PIPELINE=1 AS_SIMD_QUARTER_SIGNED=1
export AS_SIMD_QUARTER_ROOT=build/quarter-ryzen-signed
atock -t test -- sh -eu -c '
  npm run build:transform
  sh corpora/widened-arithmetic/quarter-swar.sh x64 build
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
    sh corpora/json-as/digit-runs/build-wago.sh build/quarter-ryzen-runner
'
```

To test unsigned samples, use `AS_SIMD_QUARTER_SIGNED=0` and a separate
build directory. Stage the modules, payload, harness, and Linux Wago
runner on the AMD64 host. Submit this from a directory that exists on
both machines, such as `/`.

```sh
atock --on remote -bg -t bench -d 'as-simd: AMD64 crossfades' -e 30m -- sh -eu -c '
  cd "$1"
  export AS_SIMD_QUARTER_ROOT="$2" AS_SIMD_QUARTER_PIPELINE=1 AS_SIMD_QUARTER_SIGNED="$3"
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    sh corpora/widened-arithmetic/quarter-swar.sh x64 measure build/twitter.min.json build/quarter-ryzen-runner/wago
  done
' sh "$REMOTE_BENCH_DIR" build/quarter-ryzen-signed 1
```

For each set of receipts, set `AS_SIMD_BUFFER_PHASE` to its captured
phase and run `node corpora/saturating-mix/word-widened-mix-report.mjs
x64 build/twitter.min.json DIR quarter-x64-pipeline` with the
matching module directory in `AS_SIMD_QUARTER_ROOT`.

## Rounded four-tap box filters

The two-row box filters use `(a + b + c + d + 2) >> 2` for each unsigned
byte or halfword. ARM64 speed profiles for V8, JavaScriptCore, and Wago
recognize the widened sum and compute three rounded SIMD averages.
The first two averages can each round up by half a unit. If the outer
average also rounds up, the transform subtracts one when either inner
average rounded up. It tests this condition from the operands' low bits.
The rule verifies that the two widened halves read the same four input
locals and preserves load and local-assignment order.

The table gives MiB/s per input row for 1 MiB on an M4 Max. Each arrow
compares the same as-simd profile with the rule off and on. Plain SIMD and
the control agreed within 1.1% in separate paired runs.

| Runtime | 8-bit filter | 16-bit filter |
| --- | ---: | ---: |
| V8 | 16,517 → 20,739 (1.26×) | 16,638 → 20,867 (1.25×) |
| JavaScriptCore | 11,853 → 22,689 (1.91×) | 11,963 → 22,967 (1.92×) |
| Wago | 9,375 → 11,154 (1.19×) | 9,295 → 11,202 (1.21×) |

The automatic SIMD rates were within 1% of the handwritten SIMD rates
at 1 MiB. The handwritten mixed loop alternates one vector operation
with two packed integer words. It reached about half the automatic
rate on the JS engines and 60–65% on Wago. The SIMD-free handwritten
packed sum was slower on all three engines. The M4 ran on AC with
a background VM and indexing.

The corpus checks rounding against a scalar oracle, including nonaligned
and overlapping rows and stores that trap. It also checks actual Wasm
opcodes and validates the integer-word variant with SIMD disabled.
`AS_SIMD_BOX_WINDOWS=0` reproduces the ARM64 SIMD schedule in this
capture. x64 was checked for correctness with the pass enabled. All nine ARM64
build profiles of the 24-program cohort also match the previously
qualified modules byte for byte.
[Rates](results/arm64-box-average.jsonl) · [Raw samples](results/arm64-box-average.tar.gz)

```sh
npm run build:transform
sh corpora/widened-arithmetic/box-average.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh build/box-average/wago-build
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: four-tap box filters' -- \
  sh corpora/widened-arithmetic/box-average.sh arm64 measure build/twitter.min.json build/box-average/wago-build/wago
node corpora/saturating-mix/word-widened-mix-report.mjs arm64 build/twitter.min.json \
  build/box-average/results/arm64 box-average
```

Set `AS_SIMD_BOX_AVERAGE=0` to isolate the pass or `=1` to try it on
other targets. The reporter also accepts the extracted sample archive.

### Reusing vertical pairs across horizontal windows

The rolling schedule groups the four taps by column. It calculates
each column's rounded two-row average and the XOR of its two inputs.
The next column's average and parity come from shuffling those same
two vectors across the block boundary. The rounded outer average and
its one-unit correction produce the exact original result.

This carries two vectors across tile boundaries and requires two
input loads per output vector after the initial pair. A checked
prefix proves the original spans are in bounds and later source
reads cannot observe earlier stores. It leaves at least one
original iteration to handle the edge and refresh any live locals.
The original loop also handles potentially trapping spans and
overlap in the other direction.

`AS_SIMD_BOX_WINDOWS=2` and `4` select the rolling tile widths.
The corpus pairs each against the previous optimized SIMD loop and
pairs the four-vector build directly against plain and handwritten
SIMD on the JavaScript engines. Wago rotates the five profiles.
Set `AS_SIMD_BOX_QUALIFY=1` and use a separate `AS_SIMD_BOX_ROOT`
to reproduce the selected 64 KiB cutoff. That suite adds the 1 KiB
control and uses `box-rolling-qualified` as the reporting suite.

The ARM64 V8 and Wago speed profiles select four-vector tiles at
64 KiB and above. At 1 MiB on M4 Max, throughput in input MiB/s
per row was:

| Runtime | Buffer phase | 8-bit filter | 16-bit filter |
| --- | ---: | ---: | ---: |
| V8 | 0 | 22,883 (1.40×) | 22,124 (1.40×) |
| V8 | 1 | 22,877 (1.40×) | 22,844 (1.42×) |
| Wago | 0 | 16,974 (1.83×) | 17,349 (1.87×) |
| Wago | 1 | 16,870 (1.85×) | 16,798 (1.80×) |

Each multiplier compares with plain SIMD. Against the previous
as-simd schedule at 1 MiB, V8 gained **12–16%** and Wago gained
**52–54%**. JavaScriptCore's rolling loop gained **4–7%** at 1 MiB,
while its 1 KiB cases lost **6–14%** even though the rolling path
was bypassed. JavaScriptCore keeps the previous default. Use
`AS_SIMD_BOX_WINDOWS=0` to disable the new V8 or Wago schedule.
The selected default modules match the measured Wasm byte for byte.
The 24-program corpus also rebuilt byte for byte on ARM64 and AMD64.
[Raw receipts, per-program results, and module hashes](results/arm64-box-windows.tar.gz).

```sh
export AS_SIMD_BOX_ROLLING=1
atock -t test -- sh -eu -c '
  npm run build:transform
  sh corpora/widened-arithmetic/box-average.sh arm64 build
  sh corpora/json-as/digit-runs/build-wago.sh build/box-rolling-wago
'
atock -t bench -d 'as-simd: rolling four-tap windows' -e 30m -- sh -eu -c '
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    sh corpora/widened-arithmetic/box-average.sh arm64 measure build/twitter.min.json build/box-rolling-wago/wago
    out="build/box-rolling/results/arm64/phase-$phase"
    node corpora/saturating-mix/word-widened-mix-report.mjs arm64 build/twitter.min.json "$out" box-rolling > "$out/summary.jsonl"
  done
'
```

### Ryzen four-tap comparison

The AMD64 suite pairs both tile widths against the untransformed
source, handwritten SIMD, and the previous as-simd default. It also
compares both tiles with the narrower arithmetic rewrite on its own.
The capture uses 1 KiB, 64 KiB, and 1 MiB per input row, with aligned
buffers and with a one-byte offset. Wago rotates all six modules.

On the Ryzen 9 5950X, V8 selects two-vector tiles and Wago selects
four-vector tiles at 64 KiB and above. JavaScriptCore selects the
narrow arithmetic rewrite by itself. The rolling variants lost to
that rewrite at both placements on JavaScriptCore.

At 1 MiB, rates below count input MiB/s per row. Each multiplier
compares directly with plain SIMD.

| Runtime | Buffer phase | 8-bit filter | 16-bit filter |
| --- | ---: | ---: | ---: |
| V8 | 0 | 20,169 (2.59×) | 20,014 (2.55×) |
| V8 | 1 | 13,122 (2.10×) | 16,098 (2.13×) |
| JavaScriptCore | 0 | 18,360 (2.64×) | 18,467 (2.66×) |
| JavaScriptCore | 1 | 13,553 (2.01×) | 13,787 (1.98×) |
| Wago | 0 | 12,731 (2.26×) | 11,723 (2.26×) |
| Wago | 1 | 11,768 (2.12×) | 12,070 (2.13×) |

The selected schedules beat the previous AMD64 profile in all 24
comparisons per runtime. At 1 MiB the gains against that profile
were **1.64–1.92× on V8**, **1.97–2.61× on JavaScriptCore**, and
**1.82–2.03× on Wago**. At 1 KiB Wago reached 1.10–1.14× plain
SIMD. The capture used Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64`. Host snapshots recorded background wasm.fyi processes.
All three shipping modules matched the timed Wasm byte for byte.
The original 24-program corpus also rebuilt byte for byte on
ARM64 and AMD64.
[Raw receipts and per-program results](results/ryzen-5950x-box-windows.tar.gz),
[module and payload hashes](results/ryzen-5950x-box-windows.json).

```sh
export AS_SIMD_BOX_ROLLING=1 AS_SIMD_BOX_QUALIFY=1 AS_SIMD_BOX_ROOT=build/box-ryzen
atock -t test -- sh -eu -c '
  npm run build:transform
  sh corpora/widened-arithmetic/box-average.sh x64 build
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
    sh corpora/json-as/digit-runs/build-wago.sh build/box-ryzen-wago
'
```

Stage the modules, payload, and harness on the AMD64 host, and place
the Linux runner at `./wago` in the benchmark directory. Submit the
capture from a working directory that exists on both machines.

```sh
atock --on remote -bg -t bench -d 'as-simd: Ryzen four-tap filters' -e 30m -- sh -eu -c '
  cd "$1"
  export AS_SIMD_BOX_ROLLING=1 AS_SIMD_BOX_QUALIFY=1 AS_SIMD_BOX_ROOT=build/box-ryzen
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    sh corpora/widened-arithmetic/box-average.sh x64 measure build/twitter.min.json ./wago
    out="$AS_SIMD_BOX_ROOT/results/x64/phase-$phase"
    node corpora/saturating-mix/word-widened-mix-report.mjs x64 build/twitter.min.json "$out" box-rolling-x64 > "$out/summary.jsonl"
  done
' sh "$REMOTE_BENCH_DIR"
```
