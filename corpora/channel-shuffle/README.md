# Packed byte routing for audio and pixels

Regular byte shuffles can interleave two channels, extract one channel
from a stereo stream, or split red and green samples out of RGBA.
With Wasm SIMD disabled, as-simd recognizes these lane indices in
ordinary `i8x16.shuffle` and generic `v128.shuffle` calls. It spreads
four bytes with two shift-and-mask stages or gathers every second or
fourth byte into contiguous words without allocating vector objects.
The operations run on unaligned inputs and
preserve live scratch and stores before a later memory trap.

## RGB24 lane loads and stores

The [RGB24 fixture](lane-memory.ts) packs and expands four pixels at a time.
Packing writes 12 bytes with two lane stores. Expansion reads exactly
12 bytes and writes a full RGBX vector. In the SIMD-free build the
transform keeps each intermediate in two GP words and lowers constant lane
loads and stores to scalar accesses of the original width. It preserves
the immediate memory offsets and the order of the two output stores.

Ordinary specialized and generic lane calls use the same lowering.
The boundary fixtures check integer lanes, floating-point lane bits,
unaligned access, overlapping buffers, effectful address evaluation,
and earlier writes when a later access traps.

```sh
npm run build:transform
root=build/lane-memory
sh corpora/channel-shuffle/lane-memory.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: RGB lane memory' -- \
  sh corpora/channel-shuffle/lane-memory.sh arm64 measure build/twitter.min.json "$root/runner/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
```

Set `AS_SIMD_WORD_LANE_MEMORY=0` to isolate the previous transform.
The harness uses plain SIMD, the direct polyfill, and an independent
[handwritten SWAR implementation](lane-memory-hand.ts) as controls.
Throughput counts input bytes in each direction.

On M4 Max, the 1 MiB RGBX spans gave these input rates. Each cell lists
automatic SWAR MiB/s, its ratio to the direct polyfill, and its ratio
to plain SIMD.

| Conversion | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| RGBX → RGB24 | 20,933 · 88× · 0.88× | 21,395 · 81× · 0.58× | 12,926 · 88× · 0.87× |
| RGB24 → RGBX | 16,309 · 130× · 0.89× | 15,650 · 105× · 0.56× | 11,233 · 136× · 0.97× |

The JavaScript polyfill ratios use separate directly paired runs.
Against handwritten SWAR, RGB24 expansion was within 3% on all three
engines. Packing matched handwritten throughput on Wago and reached
88–89% on the JavaScript engines. The host ran on battery with
background virtualization and desktop activity.
[Both sizes and all comparisons](lane-memory-results/arm64-summary.jsonl),
[raw samples and host snapshot](lane-memory-results/arm64.tar.gz).

### Reusing shuffle results across lane stores

If a captured vector is used exclusively by constant lane stores, the
transform derives its live output bytes from those stores. The packed
shuffle skips unused bytes while preserving evaluation of its inputs.
When a contiguous byte run from one source word crosses the output-word
boundary, the transform gathers it once and distributes the two parts
if that costs fewer operations than building the halves separately.

The 1 MiB RGBX → RGB24 kernel went from 15 to 11 shift-and-mask operations
per group. Its loop uses the same Wasm instructions as the handwritten
loop, with only the store alignment hints differing. At that size,
throughput in input MiB/s was:

| Engine | Prior automatic SWAR → combined | Combined vs. handwritten | Combined vs. plain SIMD |
| --- | ---: | ---: | ---: |
| V8 | 21,404 → 23,825 (1.11×) | 0.97× | 0.99× |
| JavaScriptCore | 20,849 → 23,827 (1.14×) | 1.01× | 0.68× |
| Wago | 13,429 → 13,363 (1.00×) | 1.02× | 0.88× |

Each JavaScript comparison uses its own paired run. The ARM64 V8 and
JavaScriptCore profiles now select the combined rewrite for lane-store
consumers. Wago keeps its previous schedule. The build matches the
selected profiles against the measured Wasm byte for byte. The
boundary fixtures cover a shuffle using two source vectors, a full
vector consumer, and a trapping load contributing only unused bytes.

Run the build and measure commands above with
`AS_SIMD_LANE_MEMORY_SUITE=lane-shuffle-share`, set
`root=build/lane-shuffle-share`, and build the Wago runner under that
directory. The build compares sharing alone with sharing plus
unused-byte elimination. Use `AS_SIMD_WORD_SHUFFLE_SHARE=0` to disable
both changes. The capture ran on battery with background virtualization
and desktop activity. [Both sizes and all comparisons](lane-shuffle-share-results/arm64-summary.jsonl),
[raw samples and host snapshot](lane-shuffle-share-results/arm64.tar.gz).

## Apple M4 Max

Each cell gives plain SIMD, the direct scalar polyfill, handwritten
scalar, and automatic scalar in MiB/s of input at 1 MiB.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Interleave low halves | 37,402 / 173 / 10,213 / **10,318** | 37,318 / 188 / 11,542 / **11,397** | 19,329 / 121 / 7,524 / **8,319** |
| Interleave high halves | 37,522 / 104 / 10,045 / **10,045** | 36,618 / 122 / 11,089 / **11,261** | 19,738 / 77 / 7,962 / **7,818** |
| Extract right stereo channel | 37,311 / 174 / 9,235 / **9,178** | 36,406 / 190 / 10,175 / **10,301** | 19,528 / 124 / 6,876 / **6,811** |
| Split red and green channels | 27,908 / 103 / 7,659 / **8,265** | 37,810 / 120 / 8,226 / **8,984** | 19,557 / 77 / 6,034 / **6,730** |

Relative to the previous optimized scalar build, the rewrite ran
**54–107× faster** at 1 MiB. It ranged from **1.8% below to 11.5%
above** handwritten scalar. Plain SIMD led all four operations.
The captured rounds used AC power and recorded background activity.
[Raw samples at 64 KiB and 1 MiB](results/arm64)

### Multiply to gather every fourth byte

The `mul` schedule isolates the two selected bytes within each word,
multiplies by `0x100000100`, then shifts the adjacent result bytes into
place. The other product terms lie below the result or beyond bit 63.
The same sequence handles red, green, blue, and alpha byte positions.

At 1 MiB on M4 Max, the packed multiply reached these MiB/s per input
span. Percentages compare against the packed shift-and-mask control.

| Engine | Red and green | Blue and alpha |
| --- | ---: | ---: |
| V8 | 8,772 (+8.6%) | 8,159 (+0.8%) |
| JavaScriptCore | 10,340 (+19.0%) | 10,204 (+17.8%) |
| Wago | 7,943 (+17.5%) | 7,818 (+14.1%) |

JavaScriptCore and Wago select the multiply at `-O3` on ARM64. They
gained 11–19% against the control across both sizes. V8 keeps the
shift-and-mask schedule because the blue-and-alpha result stayed
within 1% of the control. Plain SIMD led all three runtimes. The
host ran on AC power with an active VM and desktop processes.
[Raw samples for both sizes](results/stride-four/arm64).

On Ryzen Wago, the multiply reached **4,583 MiB/s** for red and green
and **4,577 MiB/s** for blue and alpha at 1 MiB. That was **6–12%** above
packed shifts and **19–21%** above handwritten SWAR. The AMD64 Wago
preset selects the multiply. V8 and JavaScriptCore use packed shifts.
[Ryzen samples](../results/ryzen-schedules/word-stride4-gather).

Use `AS_SIMD_CHANNEL_SUITE=word-stride4-gather` with the build and measure
commands below, and report from `build/word-stride4-gather/results/$arch`.
The control uses the existing packed shifts and masks. The automatic
variant selects the multiply only for a four-byte stride. Set
`AS_SIMD_WORD_BYTE_ROUTING=mul` to try it in another SIMD-free build or
`AS_SIMD_WORD_BYTE_ROUTING=1` to use the shift-and-mask schedule.

## Share both stereo outputs

When adjacent stores select the even and odd bytes of the same two
captured vectors, the compiler can split the channels together. Two
stages of masked swaps partition each word. Both stores reuse that
result in their original order. The rewrite keeps both source snapshots
and publishes each shuffle's scratch value before its store.

At 1 MiB on M4 Max, these are MiB/s per input span. Each cell gives
plain SIMD, separate packed shuffles, handwritten scalar, and the
automatic shared shuffle.

| Store order | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Left first | 10,810 / 5,372 / 5,705 / **5,556** | 16,156 / 5,695 / 6,174 / **6,082** | 7,691 / 4,435 / 5,093 / **5,027** |
| Right first | 10,909 / 5,313 / 5,656 / **5,606** | 17,277 / 5,736 / 6,192 / **6,024** | 7,966 / 4,526 / 5,102 / **5,203** |

Across both sizes the new schedule gained **3–6% on V8**, **5–7% on
JavaScriptCore**, and **12–15% on Wago** over separate packed shuffles.
It stayed within **2.8%** of handwritten scalar. Both orders passed an
independent scalar oracle, including overlapping outputs, partially
completed writes at memory bounds, and scratch reads after a trap.
[Stereo samples at 64 KiB and 1 MiB](results/stereo/arm64)

### 16-bit PCM

For 16-bit lanes, a single masked swap separates the two channels in
each word. The same rewrite handles a vector load with a 16-byte
immediate offset. It uses scalar load immediates and preserves the
full address check, including when an offset crosses the 4 GiB boundary.

At 1 MiB on M4 Max, each cell gives plain SIMD, separate packed
shuffles, handwritten scalar, and fused scalar in MiB/s per input span.

| Store order | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Left first | 10,610 / 7,075 / 8,141 / **8,213** | 15,871 / 8,002 / 8,282 / **9,059** | 7,639 / 5,517 / 7,157 / **7,142** |
| Right first | 10,678 / 6,821 / 8,159 / **8,140** | 16,775 / 7,618 / 9,008 / **8,998** | 7,674 / 5,654 / 7,222 / **7,268** |

At 1 MiB, the fused build gained **16–19% on V8**, **13–18% on
JavaScriptCore**, and **about 29% on Wago** over the preceding scalar
schedule. Wago reached **94–95%** of plain SIMD. Across both sizes the
automatic throughput ranged from 3.6% below to 9.4% above handwritten
scalar. The ARM64 defaults emit the measured modules byte for byte.
[16-bit PCM samples at 64 KiB and 1 MiB](results/stereo16/arm64)

On Ryzen at 1 MiB, the shared halfword schedule gained **49–54%** on V8
and JavaScriptCore and **30–38%** on Wago over separate packed shuffles.
Each default emits the measured fused build. AMD64 byte stereo uses
separate packed shuffles. [Ryzen halfword samples](../results/ryzen-schedules/stereo-halfword-stores).

## Native SIMD stereo

The SIMD-enabled optimizer recognizes shuffles that select the same
half from every wider lane. It masks or shifts each input to put that
half in the low bits, then packs both inputs with an unsigned narrow.
The input range proves that saturation preserves the selected bytes.
The original operand order and memory operations are preserved.

At 1 MiB on M4 Max, Wago measured the following MiB/s per input span.

| Output and store order | Plain SIMD | Previous as-simd | Handwritten narrowing | Automatic narrowing |
| --- | ---: | ---: | ---: | ---: |
| Bytes, left first | 7,801 | 7,810 | 12,579 | **12,547** |
| Bytes, right first | 7,711 | 7,672 | 12,764 | **12,987** |
| Halfwords, left first | 7,723 | 7,688 | 12,481 | **12,778** |
| Halfwords, right first | 7,270 | 7,369 | 11,815 | **11,881** |

Across both sizes the automatic version reached **1.52–1.68× plain SIMD**
and ranged from 1.0% below to 2.4% above handwritten narrowing. Wago's
default now emits the measured module at `-O3`. On this V8 build, the
original input already emitted `uzp1` and `uzp2`. V8 and JavaScriptCore
retain their existing schedules. The M4 capture ran on AC power and
recorded background processes. [Native SIMD samples at both sizes](results/native-stereo/arm64)

AMD64 V8 and Wago also select native narrowing. At 1 MiB on Ryzen,
the four extraction loops gained **4–21%** on V8 and **9–15%** on
Wago against their previous schedules. JavaScriptCore keeps its previous
schedule. [Ryzen native stereo samples](../results/ryzen-schedules/native-stereo-shuffles).

## Native interleave on ARM64 Wago

The inverse rewrite recognizes alternating byte or halfword lanes
from the low or high halves of two vectors. It widens both inputs,
shifts the second into the upper position of each lane, and merges
them. A constant input, such as opaque alpha, can go directly into
its output positions.

At 1 MiB on M4 Max, Wago measured the following MiB/s per input span.

| Operation | Plain SIMD | Previous as-simd | Handwritten widening | Automatic widening |
| --- | ---: | ---: | ---: | ---: |
| Interleave low bytes | 20,654 | 19,372 | 21,015 | **25,968** |
| Interleave high bytes | 19,784 | 18,297 | 18,768 | **25,427** |
| Interleave low halfwords | 20,173 | 18,134 | 21,055 | **25,091** |
| Interleave high halfwords | 19,933 | 18,940 | 20,641 | **25,150** |
| Pack luma and opaque alpha | 24,834 | 30,575 | 25,575 | **35,486** |

Across both sizes, the four dynamic interleaves gained **22–29%**
over plain SIMD and **30–39%** over the prior as-simd schedule.
Luma-plus-alpha packing gained **36–43%** over plain SIMD. All five
generated kernels exceeded their handwritten versions by **18–39%**.
The Wago default matches the measured Wasm. V8 and JavaScriptCore
retain their existing schedules. [Native interleave samples](results/native-interleave/arm64)

## Extract red or alpha from RGBA

Two shuffles select alternate bytes from four input vectors. A third
shuffle selects alternate bytes again to assemble 16 red or alpha
samples. The transform recognizes this tree and isolates the desired
byte in each 32-bit pixel before packing the four vectors with unsigned
narrowing. It retains the original order and width of all four loads.
The corpus checks the complete output against a byte-at-a-time oracle,
including block tails, overlapping buffers, and stores before a trap.

On M4 Max at 1 MiB, automatic narrowing reached the following rates
in MiB/s of RGBA input. Percentages compare against the existing as-simd
schedule in the same run.

| Engine | Red | Alpha |
| --- | ---: | ---: |
| V8 | 90,978 (−5.4%) | 90,184 (−2.3%) |
| JavaScriptCore | 87,453 (−0.5%) | 87,155 (−1.3%) |
| Wago | 41,155 (−0.1%) | 40,580 (−1.6%) |

At 64 KiB, V8 and JavaScriptCore ran 38–39% slower than their existing
schedules. Wago stayed within 2% at both sizes. The rewrite remains
opt-in on ARM64. The M4 was on AC power with VM and desktop activity recorded
in the samples. [Raw samples for both sizes](results/native-quad/arm64).

On Ryzen at 1 MiB, V8 reached **67,586 MiB/s** for red and
**67,761 MiB/s** for alpha, up **51%** and **13%** from its earlier
schedule. Wago reached **54,020 MiB/s** and **54,783 MiB/s**, up **14%**
and **39%**. The AMD64 V8 and Wago defaults emit the measured fusion.
JavaScriptCore keeps the previous path.
[Ryzen RGBA samples](../results/ryzen-schedules/native-quad-channels).

## Reproduce

Use the [pinned benchmark input](../README.md#build-the-24-standalone-programs)
and [Wago runner](../stream-order#reproduce). Set `arch=x64` on AMD64.

```sh
npm run build:transform
arch=arm64
sh corpora/channel-shuffle/run.sh "$arch" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed channel shuffles' -- \
  sh corpora/channel-shuffle/run.sh "$arch" measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "build/channel-shuffle/results/$arch"
```

At `-O3` the ARM64 and AMD64 V8, JavaScriptCore, and Wago profiles
select packed byte routing in SIMD-free builds. Set
`AS_SIMD_WORD_BYTE_ROUTING=0` to disable it or `1` to select packed shifts.

Export `AS_SIMD_CHANNEL_SUITE=stereo-byte-stores` for the stereo
build and timing commands. Read its receipts from
`build/stereo-byte-stores/results/$arch`. The ARM64 profiles also select
the shared stereo schedule at `-O3`. Set `AS_SIMD_WORD_STEREO_STORES=0`
to retain separate shuffles, `1` to share byte and halfword shuffles,
or `16` to share halfword shuffles only.

For 16-bit PCM, set `AS_SIMD_CHANNEL_SUITE=stereo-halfword-stores` and
use the receipt directory `build/stereo-halfword-stores/results/$arch`.

For the SIMD-enabled experiment, use
`AS_SIMD_CHANNEL_SUITE=native-stereo-shuffles` and
`build/native-stereo-shuffles/results/$arch`. Set
`AS_SIMD_CHANNEL_NARROW=0` to disable narrowing, or `1` to enable
it on another target or runtime.

For native interleave, use `AS_SIMD_CHANNEL_SUITE=native-channel-interleave`
and `build/native-channel-interleave/results/$arch`. Set
`AS_SIMD_CHANNEL_WIDEN=0` to disable widening or `1` to enable it
on another target or runtime.

For RGBA channel extraction, use `AS_SIMD_CHANNEL_SUITE=native-quad-channels`
and `build/native-quad-channels/results/$arch`. Set
`AS_SIMD_QUAD_CHANNELS=1` to try the combined narrowing sequence or
`0` to keep separate shuffles.
