# Branchless first-lane search

The string-event and line-break programs sum the first matching byte position
in each 16-byte packet. The source checks whether any lane matches, then
counts trailing zeros in the bitmask. An empty packet contributes 16.

The ARM64 optimizer packs two complete byte flags into each byte of one
64-bit word. A signed shift maps the adjacent flags to `0`, `15`, `-16`,
or `-1`. Signed narrowing preserves those values, so `i64.ctz / 4` gives
the position. For the empty word, `i64.ctz(0)` is 64 and the same formula
returns 16. Halfword and word masks can narrow directly to the same packed
representation. The optimizer retains the original vector producer and
any observable vector-local write. It requires the miss value to equal
the number of lanes. The resulting loop uses the existing four-way unroller.

## M4 Max results

At 64 KiB, each cell gives plain SIMD → optimized throughput in MiB/s.
JavaScript ratios combine paired medians from opposite process orders.
Wago rates combine the median throughput from each rotated profile order.
The machine was on AC with active background virtualization.

| Runtime | String events | Line breaks |
| --- | ---: | ---: |
| V8 | 11,325 → 26,395 (2.35×) | 12,046 → 33,904 (2.81×) |
| JavaScriptCore | 15,571 → 26,068 (1.68×) | 17,396 → 32,546 (1.84×) |
| Wago | 12,948 → 22,890 (1.77×) | 13,888 → 27,463 (1.98×) |

The default builds were 1.27–2.10× as fast as the handwritten four-way
bitmask loop at 64 KiB. At 1 KiB, Wago gained about 11% over plain SIMD,
where the fixed host call cost accounts for more of each timed call.
The first capture includes the existing 32-bit bitmask sentinel and the
prior optimizer. It timed V8 with `i64.ctz` before the inline lowering
was added. [All sizes, raw timings, and host snapshots](results/arm64-packed).

### Inline counting on V8

On the tested ARM64 V8 build, TurboFan lowered `i64.ctz` to a helper
call. Since `(word - 1) & ~word` has one set bit for each trailing zero
in `word`, subtracting its leading-zero count from 64 returns the same
result, including 64 for an empty word. The ARM64 V8 profile emits this
form and its machine code uses inline `clz`.

At 64 KiB, the inline count improved throughput over the `i64.ctz`
schedule by 1.53× for string events and 1.85× for line breaks under
normal V8 tiering. Forced TurboFan showed 1.51× and 1.85×. The same
compiler output reached 3.84× plain SIMD on the 1 MiB line-break case
under normal tiering. [V8 tier comparisons and raw timings](results/arm64-v8-count).

## Reproduce

Use AssemblyScript 0.28.20 and the pretty Twitter JSON at json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58`. Build the [Wago stream runner](../stream-order#reproduce)
at revision `40aa8e2f4d6be40040bc2dca142cf85482c389a0` and set
`WAGO_RUNNER` to its output path. The build checks output equality and
compares the default ARM64 binaries byte for byte with their measured variants.
Set `AS_SIMD_PACKED_LANE_SENTINEL=0` for the prior optimizer or
`AS_SIMD_PACKED_LANE_COUNT=ctz` to keep `i64.ctz` in the V8 profile.

```sh
npm run build:transform
node transform/__tests__/shared-mask.test.mjs
mkdir -p build
payload=build/twitter.pretty.json
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.pretty.json > "$payload"
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/corpora/packed-lane/results
sh corpora/branch-masks/packed.sh build arm64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: branchless first lane' -- \
  sh corpora/branch-masks/packed.sh measure arm64 "$payload" "$out" "$WAGO_RUNNER" "$revision"
node corpora/branch-masks/report-packed.mjs arm64 "$payload" "$out" "$revision"
```

The V8 tier comparison uses the same build:

```sh
out=build/corpora/packed-lane/v8-results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 V8 inline lane count' -- \
  sh corpora/branch-masks/packed.sh measure-v8 arm64 "$payload" "$out"
node corpora/branch-masks/report-packed.mjs arm64 "$payload" "$out" v8-tiers
```

Extract the results archive into the output directory to replay the reported
rates. The reporter verifies the input and module hashes and the Wago revision.
## Streaming comparison masks

[The AssemblyScript fixture](stream.ts) covers conditional luma blending,
signed PCM envelopes, unsigned depth clipping, and counter differences.
In a SIMD-free build, a guarded packed loop reads each input once per
word and computes the lane comparison and output without vector scratch
storage. When the mask picks one of the compared inputs, the optimizer
reduces the expression to an extremum. A borrow entering a lane can
change the choice only on a tie, where either input gives the same result.

In a native SIMD build, a conditional rounded average becomes an average
with the nearer minimum or maximum. At equality the mean equals the
unmodified pixel. The selected instruction sequence matches the
[handwritten blend](stream-hand.ts).

At 1 MiB on M4 Max, the ranges below cover both address placements. The
first two columns compare SIMD-free builds with the previous optimizer.
The right column compares the native blend with stock SIMD.

| Runtime | PCM envelope, MiB/s | Depth clipping, MiB/s | Native luma blend, MiB/s |
| --- | ---: | ---: | ---: |
| V8 | 13,364–14,154 (1.60–1.67×) | 13,043–14,179 (1.39–1.45×) | 36,038–37,848 (0.94–1.00×) |
| JavaScriptCore | 14,092–14,174 (1.65–1.84×) | 13,520–14,304 (1.34–1.37×) | 34,362–42,138 (1.00–1.07×) |
| Wago | 11,100–11,377 (1.65–1.73×) | 10,298–11,102 (1.34–1.42×) | 24,304–26,477 (1.30–1.36×) |

The Ryzen 9 5950X comparison used the same two address placements,
pinning the benchmark to logical CPU 2. These rates are for the native
luma blend relative to plain SIMD.

| Runtime | 64 KiB, MiB/s | 1 MiB, MiB/s |
| --- | ---: | ---: |
| V8 | 26,216–33,872 (1.52×) | 22,872–23,061 (1.04–1.29×) |
| JavaScriptCore | 29,029–33,797 (1.83–2.09×) | 22,140–24,112 (1.25–1.41×) |
| Wago | 17,045–18,695 (1.88–2.20×) | 11,319–11,341 (1.40–1.67×) |

On Ryzen, Wago gained 37–38% over the previous native optimizer at
64 KiB and 13–21% at 1 MiB. [Ryzen measurements](results/streams/x64.tar.gz).

All three ARM64 engine profiles select the SIMD-free halfword extrema.
On AMD64, V8 and Wago select both signed and unsigned halfword extrema.
JavaScriptCore selects signed halfword extrema. Across both measured
sizes and alignments on Ryzen, the signed PCM envelope reached
1.52–1.84× the previous fallback on V8, 1.34–1.42× on JavaScriptCore,
and 1.45–1.70× on Wago. The unsigned depth map reached 1.37–1.57×
on V8 and 1.42–1.65× on Wago.

The direct shipping comparison confirms the two extrema choices. It
also puts V8's packed luma blend at 1.15–1.42× the previous AMD64
fallback across both sizes and placements, so that profile selects it
for unsigned bytes. [Ryzen packed measurements](results/shipped/predicate-maps-x64.tar.gz).

ARM64 and AMD64 Wago select the native byte blend. Both placements and sizes favored
those choices relative to the previous profiles. The other packed
comparison maps remain opt-in through `AS_SIMD_WORD_PREDICATE_STREAM=1`.
Use `AS_SIMD_MASKED_AVERAGE=1` to try the native blend rule on additional
profiles and halfword lanes. Either option accepts `0` to disable its rule.

```sh
arch=arm64
out=build/word-predicate-maps
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
atock -t build -- env GOTOOLCHAIN=go1.27.4 sh -ec '
  npm run build:transform
  sh corpora/branch-masks/stream.sh "$1" build
  sh corpora/json-as/digit-runs/build-wago.sh "$2/runner"
' sh "$arch" "$out"
atock -t bench -d 'as-simd: conditional blends' -- \
  sh corpora/branch-masks/stream.sh "$arch" measure build/twitter.min.json "$out/runner/wago"
node corpora/branch-masks/stream-report.mjs "$out/$arch" build/twitter.min.json
atock -t test -- sh corpora/branch-masks/stream.sh "$arch" verify-default
```

The build checks stock SIMD, the direct polyfill, optimized SWAR, and
handwritten and automatic SIMD against the same inputs. The trap tests
check overlap, tails, and preceding writes. The timing report checks
input and module hashes, both execution orders, and all samples before
computing rates. [M4 Max measurements](results/streams/arm64.tar.gz).

The measured default functions match the selected candidate bodies.
All nine profiles of the 24-program application cohort match their
pre-change Wasm hashes on both architectures.

## Positive lane differences

[The delta fixture](delta.ts) computes one-sided changes for images,
audio, and counters. Before folding, the kernel subtracts corresponding
lanes and clears the result wherever the first input is smaller. Equal
inputs already produce zero, so either comparison convention works.
In SIMD-free code, one guarded subtraction supplies the lower result
bits and the borrow flags. Signed comparisons reverse the meaning of the
two input sign bits, and the positive distance still fits the unsigned
lane. Native SIMD uses unsigned saturating subtraction for bytes and
halfwords, or a lane maximum followed by subtraction for the other forms.

At 1 MiB on M4 Max, the native Wago results were as follows. The ranges
cover both alignments and are relative to plain SIMD.

| Kernel | as-simd MiB/s | vs. plain SIMD |
| --- | ---: | ---: |
| Byte brightening | 25,714–28,453 | 1.34–1.43× |
| Positive PCM distance | 25,021–26,861 | 1.26–1.31× |
| Unsigned counter increase | 23,189–24,106 | 1.25–1.28× |
| Signed counter increase | 23,038–24,255 | 1.09–1.13× |

For byte brightening, Wago gained 11–19% over the previous optimizer
across both sizes and alignments. The new packed operation gained
5–25% over a grouped SWAR implementation that computes the mask and
subtraction separately, across all four kernels and three runtimes.
The automated checks exhaust all byte pairs, cover signed endpoints
and wider inputs, and verify output and trap behavior.

The ARM64 Wago profile selects the measured native byte, signed halfword,
and 32-bit forms. ARM64 V8, JavaScriptCore, and Wago select the same lane
forms in SIMD-free builds. AMD64 V8 and Wago also select all four
measured packed forms. AMD64 JavaScriptCore selects unsigned bytes and
signed halfwords. To try every supported native form, set
`AS_SIMD_POSITIVE_DELTA=1`. Add `AS_SIMD_WORD_PREDICATE_STREAM=1`
to try the additional packed forms.

The table below compares the new packed delta with the shipping optimizer
at `02c58a59`. Each ratio range covers 64 KiB, 1 MiB, and both address
placements. Throughput measures one input stream.

| M4 Max runtime | Brightening | Positive PCM | Unsigned counter | Signed counter |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.40–1.51× | 1.48–1.72× | 1.08–1.30× | 1.07–1.31× |
| JavaScriptCore | 1.36–1.48× | 1.53–1.65× | 1.04–1.25× | 1.03–1.25× |
| Wago | 1.27–1.35× | 1.37–1.44× | 1.34–1.42× | 1.36–1.42× |

This packed build reached 25–48% of the corresponding stock SIMD
throughput. The native build uses the independent native selection above.
[Packed delta measurements](results/shipped/positive-deltas-arm64.tar.gz).

The same direct comparison on Ryzen 9 5950X produced these ratios
against the shipping SIMD-free profile:

| Runtime | Brightening | Positive PCM | Unsigned counter | Signed counter |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.58–1.87× | 1.79–2.16× | 1.32–1.51× | 1.30–1.48× |
| JavaScriptCore | 1.10–1.15× | 1.25–1.34× | 0.80–0.85× | 0.94–1.08× |
| Wago | 1.62–1.74× | 1.59–1.65× | 1.51–1.67× | 1.64–1.72× |

The optimized packed PCM path reached 4,960–5,213 MiB/s on V8,
4,080–4,350 on JavaScriptCore, and 3,933–4,246 on Wago.
[Ryzen packed delta measurements](results/shipped/positive-deltas-x64.tar.gz).

The selected native functions match the measured Wasm bodies. The
default build passed the 24-program oracle and kept all nine deployment
profiles byte-identical on each target.

For these captures, export `AS_SIMD_DELTA_CORPUS=1` and use the build
and measurement commands above with `out=build/word-positive-deltas`.
Pass `delta` after the payload argument to `stream-report.mjs`.
[M4 Max measurements](results/deltas/arm64.tar.gz).

To reproduce the shipping-baseline comparisons, build at `02c58a59` with
`AS_SIMD_SHIPPED_COMPARE=1`. The build directories are
`build/word-predicate-maps-shipped` and `build/word-positive-deltas-shipped`.
Pass `stream shipped` or `delta shipped` after the payload when reporting.
[Companion compare-and-select measurements](results/shipped/predicate-maps-arm64.tar.gz).

## Clipped color and stereo offsets

[The AssemblyScript fixtures](channel-bias.ts) use ordinary saturating
addition, subtraction, and clipping on interleaved RGBA and PCM samples.
Each channel can have its own constants. The transform tracks each lane's
translation and the images of its two domain endpoints. It emits a single
saturating operation when those values permit one. For the other measured
chains it moves the clamp before a single wrapping addition. It preserves
the original input read even when every output lane becomes constant.

The build exhaustively checks every byte and halfword in every channel
against a scalar reference. The transform test also compares generated
signed and unsigned chains and checks that trapping loads leave the
destination intact.

Use `AS_SIMD_CHANNEL_BIAS=1` to enable the native rule. The benchmark
build uses `AS_SIMD_CHANNEL_BIAS_CORPUS=1` with `stream.sh` and
`out=build/channel-bias`. Pass `channel-bias` after the payload to
`stream-report.mjs`. Run the transform test directly with
`node transform/__tests__/channel-bias.test.mjs`.

At 1 MiB on M4 Max, the gains over stock SIMD included:

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Color knee | 1.56–1.92× | 1.02–1.16× | 1.46–1.53× |
| Stereo offset | 1.58–1.62× | 1.03–1.11× | 1.41–2.15× |

The two figures cover aligned and one-byte-shifted input and output.
In the comparison that isolated the fold by exposing constants in
both builds, some placements slowed down. The rule remains opt-in.
Set `AS_SIMD_CHANNEL_DEFAULT_CAPTURE=1` with the channel-bias corpus
to compare the engine-selected candidate directly with the shipping
profile. [M4 Max raw measurements](results/channel-bias/arm64.tar.gz).

The direct M4 Max comparison against the shipping transform covered
both placements and both buffer sizes. The selected candidate reached
0.89–1.31× on V8, 0.98–1.35× on JavaScriptCore, and 1.00–1.07× on
Wago. The largest V8 variation came from tint. The candidate remains
opt-in. [Direct comparison samples](results/channel-bias/default-arm64.tar.gz).

### Masks after clipping

When a clipped result is used only for a comparison, the input cutoff
can absorb the channel bias. Channels that never cross their cutoff
produce a constant mask. This removes the arithmetic and clamp from
the comparison, with one final bitwise operation when needed to set
constant lanes. Even a fully constant mask still evaluates the source
load.

Use `AS_SIMD_CHANNEL_THRESHOLDS=1` to enable the native rule. Set
`AS_SIMD_CHANNEL_THRESHOLD_CORPUS=1` for the RGBA highlights and PCM
detectors in `stream.sh`, and use `channel-threshold` as the corpus
argument to the reporter. The transform test verifies both operand
orders, strict and inclusive comparisons, and traps.

The M4 Max run measured the four ordered comparison kernels at 64 KiB
and 1 MiB, with aligned and one-byte-shifted buffers. The control build
exposes the channel constants and runs the existing optimizer. All
rates count one input stream.

| Runtime | Versus stock SIMD | Versus exposed-constant control | Optimized MiB/s at 1 MiB |
| --- | ---: | ---: | ---: |
| V8 | 1.80–3.17× | 0.96–1.41× | 40,502–59,670 |
| JavaScriptCore | 0.99–2.12× | 0.97–1.78× | 51,990–57,365 |
| Wago | 1.37–2.20× | 0.97–1.55× | 37,865–54,531 |

These captures cover ordered comparisons. The equality rule below was
added after the modules for this run were built.
[Raw samples and module hashes](results/channel-threshold/arm64.tar.gz).

Channel equality and inequality use the same analysis. When the clipped
label is reached at only one input value, the transform adjusts the
label and keeps a single equality test. Labels on a clipping rail
become ordered comparisons. When channels need different interval
shapes, a wrapping translation and an unsigned comparison test the
whole vector. The rule applies when it reduces the instruction count.
The transform test covers every byte value and exercises signed and
unsigned halfword boundaries.

Build the [RGBA and PCM label fixtures](channel-label.ts) with plain,
handwritten, automatic native, and SIMD-free variants. The packed rule
recognizes nested comparisons against literal byte or halfword vectors
and uses the same input intervals as the native rule. The check compares the
compiled function bodies with loop unrolling disabled and checks
unaligned and overlapping buffers with both automatic variants.

```sh
out=build/channel-label-check
mkdir -p "$out"
asc=./node_modules/.bin/asc
entry=corpora/branch-masks/channel-label.ts
"$asc" "$entry" --config none -O3 --enable simd -o "$out/plain.wasm"
"$asc" corpora/branch-masks/channel-label-hand.ts --config none -O3 --enable simd -o "$out/hand.wasm"
AS_SIMD_CHANNEL_THRESHOLDS=1 AS_SIMD_CHANNEL_BIAS=0 \
  "$asc" "$entry" --config none -O3 --enable simd --transform ./transform -o "$out/auto.wasm"
AS_SIMD_CHANNEL_THRESHOLDS=1 AS_SIMD_CHANNEL_BIAS=0 AS_SIMD_UNROLL=0 \
  "$asc" "$entry" --config none -O3 --enable simd --transform ./transform -o "$out/fold.wasm"
for mode in 0 1; do
  AS_SIMD_CHANNEL_THRESHOLDS=$mode \
    "$asc" "$entry" --config none -O3 --disable simd --transform ./transform -o "$out/swar-$mode.wasm"
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/swar-$mode.wasm"
done
node corpora/branch-masks/check-channel-label.mjs "$out"
```

The throughput harness includes the stock and handwritten SIMD builds,
the optimized native build, the plain polyfill, and both packed builds
with the label fold disabled and enabled. It measures V8,
JavaScriptCore, and Wago at both buffer sizes and alignments.

The M4 Max capture measured these multipliers across both input sizes
and alignments. The packed comparison below uses the same optimizer
with the label fold disabled as its baseline.

| Runtime | RGBA native vs. stock | PCM native vs. stock | RGBA packed vs. control | PCM packed vs. control |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.81–3.26× | 2.36–3.95× | 1.44–1.45× | 1.01–1.07× |
| JavaScriptCore | 1.06–1.99× | 1.19–1.60× | 1.31–1.34× | 1.10–1.12× |
| Wago | 1.44–1.57× | 1.49–1.69× | 1.69–1.75× | 1.10–1.12× |

The packed builds reached 456–699 MiB/s. The captured Wasm still
allocates a managed vector for each iteration's input. The native builds
reached 29,684–100,346 MiB/s across the measured pairs. The runner
produced all 88 raw files before an in-flight edit invalidated the
shell script's closing syntax. The standalone reporter verified all
120 paired rows, and a rebuild with the matched flags produced
byte-identical optimized packed modules.
[Raw samples and module hashes](results/channel-label/arm64.tar.gz).

The newer packed streaming pass follows immutable locals from the load
through clipping and comparison. It computes groups in `i64` words and
also lowers the ordered tail, so overlap and boundary cases avoid vector
allocation. The check requires both packed kernels to compile without
function calls. The historical capture above predates this streaming pass.

The follow-up M4 Max capture uses named clipping stages in both kernels
and a separate handwritten SIMD file. Packed throughput across both
sizes and placements was:

| Runtime | RGBA MiB/s | PCM MiB/s | Optimized packed vs. stock SIMD, both kernels |
| --- | ---: | ---: | ---: |
| V8 | 10,920–11,636 | 10,886–11,928 | 0.49–0.78× |
| JavaScriptCore | 11,954–12,592 | 10,572–10,674 | 0.23–0.26× |
| Wago | 6,297–6,473 | 6,752–7,279 | 0.27–0.33× |

The rates use the matched packed-control pair. The ratios use the
separate stock-SIMD pair. The allocating packed control reached
approximately 50–79 MiB/s. The earlier capture used a different source
shape, so the two archived runs are independent comparisons.
[Streaming samples and module hashes](results/channel-label/arm64-streams.tar.gz).

```sh
export AS_SIMD_CHANNEL_LABEL_CORPUS=1
arch=arm64
input=build/twitter.min.json
runner=build/channel-label-runner
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$input"
atock -t build -- sh corpora/branch-masks/stream.sh "$arch" build
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner"
atock -t bench -d "as-simd: clipped channel labels" -- \
  sh corpora/branch-masks/stream.sh "$arch" measure "$input" "$runner/wago"
node corpora/branch-masks/stream-report.mjs "build/channel-label/$arch" "$input" channel-label
```
