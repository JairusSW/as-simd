# Fusing pointwise SIMD passes

These AssemblyScript kernels apply a saturated adjustment followed by a
limit, a luma adjustment followed by a threshold, and a floating-point
gain followed by a bias. The original code writes a complete intermediate
buffer and then updates it in place. The transform passes each intermediate
vector directly from the first calculation to the second. Floating-point
multiply and add retain their original rounding steps.

The pass recognizes adjacent counted loops with the same destination and
trip count. It matches pointwise expressions containing up to two vector
loads per pass. It checks complete spans in private Wasm32 memory and
keeps the original loops when an access could trap or fusion could change
what an overlapping input reads. Fewer than eight vectors use the original path. Set
`AS_SIMD_MAP_FUSION=0` to isolate the rule.

The build compares full memory contents and return values for disjoint,
in-place, and overlapping buffers, including exact boundaries and
traps after partial writes. A second fixture checks the loop indices and
offsets that remain live after the pair.

## Direct indexed word chains

The [word-chain source](chains.ts) uses named byte offsets for PCM mixing,
luma masking, and floating-point blending. The
[direct-index builder](build-direct-index.mjs) derives the equivalent source
with `usize(i) << 4` inlined at each load and store. It builds named and
direct forms with fusion enabled and disabled for ARM64 and AMD64 V8,
JavaScriptCore, and Wago profiles. All 24 modules validate with SIMD disabled.
The direct and named Wasm modules differ in bytes, so the source comparison
uses paired timing runs instead of assuming identical code generation.

On M4 Max at 1 MiB, the direct form produced these rates. Each rate is the
geometric mean of opposite module orders, with nine samples per order. The
runner checked exact outputs before timing. `alias` writes to the first input.

| Runtime | Placement | PCM control → fused MiB/s | Luma control → fused MiB/s | Float control → fused MiB/s |
| --- | --- | ---: | ---: | ---: |
| V8 | Separate | 3,122 → 3,034 (0.97×) | 4,470 → 6,380 (1.43×) | 3,707 → 3,471 (0.94×) |
| V8 | Alias | 3,188 → 3,210 (1.01×) | 5,635 → 6,887 (1.22×) | 3,753 → 3,715 (0.99×) |
| JavaScriptCore | Separate | 3,105 → 3,122 (1.01×) | 4,951 → 6,766 (1.37×) | 3,615 → 3,923 (1.09×) |
| JavaScriptCore | Alias | 3,303 → 3,310 (1.00×) | 5,442 → 7,043 (1.29×) | 3,800 → 3,896 (1.03×) |

The direct source measured within 1.7% of the named source across all 12
auto-fused cells. PCM is near parity against the unfused control, and the
float result varies by runtime. The run had a concurrent Apple Virtualization
VM and elevated system load; the small differences should not be treated as
stable wins. Wago profiles were built and validated, but not timed here.

At commit `466081d3`, the AMD64 default left word-map fusion disabled. A
forced-fusion candidate on the Ryzen 9 5950X gave these paired V8 rates at 1 MiB:

| Placement | PCM control → forced MiB/s | Luma control → forced MiB/s | Float control → forced MiB/s |
| --- | ---: | ---: | ---: |
| Separate | 967 → 1,076 (1.11×) | 1,797 → 2,210 (1.23×) | 765 → 664 (0.87×) |
| Alias | 1,314 → 1,285 (0.98×) | 2,529 → 2,797 (1.11×) | 1,037 → 847 (0.82×) |

The 5950X host had background wasm.fyi processes. These results rule out
unconditional AMD64 V8 fusion: the luma chain gains, while the float chain
regresses substantially. [Raw samples and modules](qualification-results/direct-index-arm64-x64.tar.gz).

The AMD64 V8 speed profile now selects only chains of three or four stages
whose largest generated stage has at most eight scalar steps and whose total
has at most 16. Two-stage chains keep their original loops because they save
less memory traffic for the same guard cost. This general cost gate excludes
the expanded floating-point chain while retaining the short integer chains.
When a chain writes multiple destinations, it also retains a two-input
saturating stage's packed stream schedule instead of moving that stage into
a guarded fallback.
Explicit `AS_SIMD_WORD_MAP_FUSION=1` still forces the old broad rule.

The paired 5950X V8 run of the new default against `AS_SIMD_WORD_MAP_FUSION=0`
gave these 1 MiB rates. The benchmark checked exact outputs before timing.
The float function body matches the control body in the emitted Wasm.
Across all 24 corpus builds, only the two AMD64 V8 auto modules changed from
the preceding build; ARM64, AMD64 JavaScriptCore and Wago, and all explicit
controls remained byte identical.

| Placement | PCM control → auto MiB/s | Luma control → auto MiB/s | Float control → auto MiB/s |
| --- | ---: | ---: | ---: |
| Separate | 1,139 → 1,202 (1.05×) | 2,145 → 2,565 (1.20×) | 789 → 790 (1.00×) |
| Alias | 1,166 → 1,221 (1.05×) | 2,190 → 2,618 (1.20×) | 1,030 → 1,033 (1.00×) |

[Selective AMD64 modules, raw samples, runner, and fixture](qualification-results/direct-index-selective-x64.tar.gz).
The sample host also had background wasm.fyi processes. Each comparison pairs
both module orders and nine samples per order.

To reproduce with AssemblyScript 0.28.21, Node 26.4.0, Bun 1.4.0, and the
Twitter fixture from json-as commit `6714ad630d129b00c2d8f9d9964daf49fd88419a`:

```sh
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
atock -t build -- npm run build:transform
atock -t build -- node corpora/map-fusion/build-direct-index.mjs
atock -t test -- sh -ec 'for wasm in build/map-direct-index/*.wasm; do wasm-tools validate --features all,-simd,-relaxed-simd "$wasm"; done'
atock -t bench -d 'as-simd: direct-index word chains' -e 5m -- \
  sh corpora/map-fusion/measure-direct-index.sh build/map-direct-index build/twitter.min.json
node corpora/map-fusion/report-direct-index.mjs build/map-direct-index build/twitter.min.json
```

For the AMD64 experiment, compile the direct source again with forced fusion:

```sh
AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=v8 AS_SIMD_WORD_MAP_FUSION=1 \
  node_modules/.bin/asc build/map-direct-index/chains.ts --config none \
  --disable simd -O3 --exportRuntime --use HANDWRITTEN=0 \
  --transform ./transform -o build/map-direct-index/x64-v8-forced-direct.wasm
```

The archive contains that forced module, the source, input, runner, raw
samples, and [5950X measurement script](measure-direct-index-x64.sh). Copy
and extract it to the host. Run the script in one `atock --on remote -t bench`
hold, passing the extraction directory as its argument. The reporter above
verifies the module and input hashes and summarizes the paired results.

For the selective build, the [measurement script](measure-selective-x64.sh)
in its archive uses the same paired orders and placements. After extracting
the archive on AMD64, run it through one `atock --on remote -t bench` hold with
the extraction directory as its argument. Run
`node corpora/map-fusion/report-selective-x64.mjs <extraction>/map-direct-index <extraction>/twitter.min.json`
to verify and summarize the capture.

### Two-output feedback chains

The [feedback corpus](feedback-chains.ts) writes both a main buffer and a
side buffer across three stages. It covers bitwise feedback, two-input
unsigned saturation, and floating-point blending. An initial AMD64 V8 build
fused the saturating case but lost 5–7% when the side buffer exactly aliased
the main buffer, in two independent paired captures. Its guarded fallback
had displaced the existing packed saturation loop. The cost gate now leaves
that function's body identical to the unfused control while still fusing the
bitwise chain. The float body is also identical to control.

At 1 MiB on the 5950X, the corrected default measured as follows. Each rate
combines nine samples in each module order. The runner checked output bytes
before timing; the differential test separately compared all memory, including
the side buffer.

| Placement | Bitwise control → auto MiB/s | Saturating control → auto MiB/s | Float control → auto MiB/s |
| --- | ---: | ---: | ---: |
| Separate | 3,887 → 4,345 (1.12×) | 1,131 → 1,129 (1.00×) | 1,287 → 1,281 (1.00×) |
| Alias | 4,693 → 4,689 (1.00×) | 1,456 → 1,453 (1.00×) | 1,160 → 1,161 (1.00×) |

The [archive](qualification-results/feedback-chains-x64.tar.gz) contains the
portable Wasm, WAT, source, fixture, runner, and raw samples. Build and check
the corpus with `atock -t test -- node corpora/map-fusion/check-feedback-chains.mjs`.
After extracting the archive on AMD64, run
`corpora/map-fusion/measure-feedback-x64.sh <extraction>` through one
`atock --on remote -t bench` hold. The
[reporter](report-feedback-x64.mjs) verifies its input and module hashes.

### Byte-stride map loops

The [byte-stride corpus](byte-stride-chains.ts) uses `usize` offsets that
advance by 16 while comparing against a byte length. The transform now
recognizes that induction in ordinary pointwise maps, including the nested
load addresses. It fuses only when the byte length is a multiple of 16 and
at most `0xfffffff0`; other lengths, wrap-sensitive bounds, unsafe aliases,
and potentially trapping spans retain the original loops. The
[differential check](check-byte-stride.mjs) compares all memory and traps
against an unfused build, and compares aligned byte-stride luma to its
counted-vector counterpart.

At 1 MiB, with `-O3` and SIMD disabled, the fused byte-stride luma chain
measured as follows. Each comparison pairs nine samples in both module
orders. `Alias` writes to the first input.

| Host and runtime | Separate control → auto MiB/s | Alias control → auto MiB/s |
| --- | ---: | ---: |
| M4 Max V8 | 5,938 → 7,065 (1.19×) | 6,518 → 7,213 (1.11×) |
| M4 Max JavaScriptCore | 5,360 → 7,130 (1.33×) | 5,882 → 7,273 (1.24×) |
| Ryzen 9 5950X V8 | 1,963 → 2,891 (1.47×) | 2,128 → 3,163 (1.49×) |

The AMD64 V8 cost gate kept the expanded float chain unfused; its rates
were within 0.4% of control. ARM64 V8 fused it and measured 4–5% faster.
The JavaScriptCore profile fused it and measured 9–10% faster. On ARM64 Wago,
the float chain lost 23% when writing to its first input, so the default now
keeps byte-stride float and expanded chains unfused. Explicit fusion remains
available with `AS_SIMD_WORD_MAP_FUSION=1`.

The pinned Wago revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`
measured the current default at 1 MiB. Each rate uses nine paired samples in
both module orders. The runner checks the full allocation for exact equality
before timing. The ARM64 float function body is identical to control; its
apparent timing differences reflect run variation. The AMD64 control and auto
modules are byte identical for this corpus.

| Host and Wago kernel | Separate control → auto MiB/s | Alias control → auto MiB/s |
| --- | ---: | ---: |
| M4 Max counted luma | 3,093 → 6,063 (1.96×) | 3,087 → 6,055 (1.96×) |
| M4 Max byte luma | 4,509 → 6,229 (1.38×) | 4,895 → 6,288 (1.28×) |
| M4 Max byte float, same body | 3,216 → 3,253 | 1,991 → 2,244 |
| Ryzen 9 5950X byte luma, same module | 1,038 → 1,035 | 1,280 → 1,272 |

[Modules, raw samples, prior ARM64 regression, fixture, and scripts](qualification-results/byte-stride-chains-arm64-x64.tar.gz).

```sh
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
atock -t build -- npm run build:transform
atock -t build -- sh corpora/map-fusion/build-byte-stride.sh build/byte-stride
atock -t test -- node corpora/map-fusion/check-byte-stride.mjs
atock -t bench -d 'as-simd: byte-stride maps' -e 4m -- \
  sh corpora/map-fusion/measure-byte-stride.sh build/byte-stride build/twitter.min.json arm64 'node bun'
```

To replay the 5950X results, extract the archive on that host and run the
measurement script with `byte-stride` as the build directory, `twitter.min.json`
as input, `x64` as target, and `node` as its runtime under one
`atock --on remote -t bench` hold. Copy its `x64-node-*.jsonl` results to
`build/byte-stride/results` on the Mac, then run
`node corpora/map-fusion/report-byte-stride.mjs build/byte-stride build/twitter.min.json`
to verify module and input hashes and summarize all three runtimes.

To reproduce Wago, build the [Go runner](byte-stride-wago.go) with the pinned
Wago checkout using `corpora/json-as/digit-runs/build-wago.sh`, then run
`measure-byte-stride-wago.sh RUNNER build/byte-stride build/twitter.min.json
arm64 RESULTS REVISION` under `atock -t bench`. Use `x64` and
`atock --on remote -t bench` on the 5950X. Run
`node corpora/map-fusion/report-byte-stride-wago.mjs build/byte-stride
build/twitter.min.json RESULTS` to verify hashes and summarize samples.

### AMD64 Wago word-map selection

The AMD64 Wago speed profile now fuses single-output integer word maps.
It leaves expanded float stages and multi-output feedback loops on their
original schedule. The choice uses the candidate's stage operations, cost,
and destination count; it does not inspect kernel names or source paths.
`AS_SIMD_WORD_MAP_FUSION=0` disables the rule, while `=1` forces broad fusion.

On a Ryzen 9 5950X with pinned Wago revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`, 1 MiB output and nine
paired samples in each module order, the selected default measured:

| Source and kernel | Separate control → auto MiB/s | Alias control → auto MiB/s |
| --- | ---: | ---: |
| Byte-stride counted luma | 1,604 → 2,280 (1.42×) | 1,591 → 2,254 (1.42×) |
| Byte-stride luma | 1,308 → 2,178 (1.67×) | 1,579 → 2,394 (1.52×) |
| Direct indexed PCM | 1,195 → 1,343 (1.12×) | 876 → 1,177 (1.34×) |
| Direct indexed luma | 1,190 → 2,039 (1.71×) | 1,212 → 2,075 (1.71×) |

The same modules were remeasured at smaller sizes, with 16 MiB processed
per sample so every run had comparable timing work. The runner checked full
memory equality at each size.

| Size and kernel | Separate speedup | Alias speedup |
| --- | ---: | ---: |
| 64 KiB byte-stride luma | 1.53× | 1.52× |
| 64 KiB direct indexed luma | 1.26× | 2.03× |
| 256 KiB byte-stride luma | 1.65× | 1.80× |
| 256 KiB direct indexed luma | 1.28× | 1.28× |

The float bodies match control. A forced byte-stride float fusion lost 10%
with aliased output. The initial multi-output selection improved disjoint
feedback but lost 7% on aliased XOR feedback and 13% on aliased threshold
feedback. The final feedback auto module is byte identical to control.
Adding a runtime disjointness guard retained the separate-buffer gains
(1.37× XOR, 1.18× threshold), but the aliased threshold fallback still ran
at 0.81× control. Reversing the branch produced byte-identical Wasm.
The default therefore keeps the original feedback functions at top level.
The Wago runner checked complete memory equality before timing; the
[differential checks](check-wago-word-chains.mjs) also cover named and direct
offsets, short bounds, aliases, partial writes, and trapping prefixes.

[Modules, raw samples, fixture, source, and reporter](qualification-results/wago-x64-word-selection.tar.gz).
After extracting, run `node corpora/map-fusion/report-wago-x64-selection.mjs
ROOT/byte/control.wasm ROOT/byte/auto.wasm ROOT/twitter.min.json
ROOT/byte/results` and substitute `chains` or `feedback` paths and suite names
for the other captures. Build [the Go runner](byte-stride-wago.go) from the
pinned Wago checkout with `corpora/json-as/digit-runs/build-wago.sh`; measure
each pair in both module orders under one `atock --on remote -t bench` hold.
Set `AS_SIMD_LENGTH=65536` or `262144` to replay the smaller sizes and pass
the same length as the reporter's final argument. The archive stores those
samples under `ROOT/sweep/LENGTH/byte` and `ROOT/sweep/LENGTH/chains`.

## Constant byte maps inside one loop

At `-O3`, a byte permutation can absorb surrounding constant bit masks
within one SIMD expression. The transform tracks the source byte and the
preserved and flipped bits for every output lane. It reuses a single
captured input and requires a lower operation count after accounting for
adjacent swizzles that the existing optimizer already combines. A load or
call still executes even when the output becomes constant.

The default emits a strict single-table swizzle. In the first M4 trial, a
two-input shuffle that supplied constant lanes cut the operation count but
slowed the camera and preview loops by up to 48% on V8. The single-table
schedule kept the camera loop at parity and improved the two rewritten
loops. These paired measurements used 64 KiB inputs and report MiB/s.

| M4 Max runtime | Stereo PCM before | Stereo PCM after | Alpha preview before | Alpha preview after |
| --- | ---: | ---: | ---: | ---: |
| V8 | 52,744 | 55,739 | 54,929 | 58,163 |
| JavaScriptCore | 56,890 | 63,393 | 57,136 | 62,343 |
| Wago | 28,465 | 29,767 | 30,296 | 31,595 |

The same run compares stock SIMD and an independent handwritten SIMD loop
at 64 KiB and 1 MiB. The build compares full memory contents for all profiles
on overlapping, unaligned, and trapping spans.
[ARM64 rates and samples](byte-map-expression-results/arm64).

The Ryzen 9 5950X guest pinned the run to CPU 2. At 64 KiB the same
single-table schedule produced these rates in MiB/s.

| Ryzen runtime | Stereo PCM before | Stereo PCM after | Alpha preview before | Alpha preview after |
| --- | ---: | ---: | ---: | ---: |
| V8 | 22,758 | 28,867 | 26,991 | 28,449 |
| JavaScriptCore | 32,504 | 37,044 | 32,559 | 36,151 |
| Wago | 15,338 | 18,401 | 17,617 | 18,468 |

Stereo PCM improved by 27.1% on V8 and 23.3% on Wago at 1 MiB.
Both rewritten loops exceeded the handwritten reference on all three
runtimes at both sizes. The camera loop emitted identical instructions in
both builds on both hosts. Its 64 KiB JavaScriptCore timings on Ryzen varied
between module orders, so they provide no evidence of a camera optimization.
[AMD64 rates and samples](byte-map-expression-results/x64).

The full transform regression suite passed. The native default and
SIMD-free modules for the 24-program cohort matched the preceding build
byte for byte, and the portable module validated with SIMD disabled.

Use AssemblyScript 0.28.21 and the Twitter input from json-as commit
`05a114f0f7223ee59513ea6c56a856933496fa58`. Build the
[Wago stream runner](../stream-order#reproduce) at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
arch=arm64
export AS_SIMD_MAP_BUILD_DIR=build/byte-map-expressions AS_SIMD_MAP_SUITE=channel-chain
root=$AS_SIMD_MAP_BUILD_DIR
mkdir -p "$root/prior"
git archive eb59c985 transform/lib transform/package.json | tar -xf - -C "$root/prior"
atock -t build -- npm run build:transform
atock -t build -- sh corpora/map-fusion/build-byte-map-expressions.sh \
  "$arch" "./$root/prior/transform/lib/index.js"
atock -t bench -d 'as-simd: byte-map expressions' -e 3m -- \
  sh corpora/map-fusion/measure.sh "$arch" "$TWITTER_PAYLOAD" "$root/results/$arch" "$WAGO_STREAM_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs "$TWITTER_PAYLOAD" "$root/results/$arch"
```

### Adjacent passes with unequal bounds

The common-prefix schedule applies both pointwise operations while both
passes cover the current vector. It then resumes each original loop at
the first unfused vector. The full-span guard covers both source and
destination extents and excludes aliases that could let the reordered
second pass affect later reads. The original loops handle shorter spans,
unsafe overlap, and possible traps. The fused path restores each loop's
final index and byte offset, including a scratch offset shared across
both passes.

The corpus models luma blending inside an image, a PCM sidechain limiter
over a track with a shorter active mix, and floating-point gain and bias
over different extents. `AS_SIMD_MAP_COMMON_PREFIX=ordered` uses one
vector per fused iteration. `grouped` processes four vectors per
iteration before its one-vector tail.

At 1 MiB, with the shorter pass ending 17 vectors earlier, the
selected native schedules measured these ranges across all three
kernels. Both module orders contribute to each comparison.

| Host | Runtime | Default schedule | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | --- | ---: | ---: |
| M4 Max | V8 | Ordered | 1.71–1.96× | 1.00–1.01× |
| M4 Max | JavaScriptCore | Ordered | 1.68–1.97× | 0.98–0.99× |
| M4 Max | Wago | Grouped | 2.24–2.26× | 1.29–1.37× |
| Ryzen 5950X | V8 | Ordered | 1.50–1.80× | 1.01–1.07× |
| Ryzen 5950X | JavaScriptCore | Grouped | 1.51–1.77× | 0.96–0.99× |
| Ryzen 5950X | Wago | Grouped | 2.17–2.66× | 1.28–1.42× |

The Wago PCM limiter reached **32,504 MiB/s** on M4 and
**19,386 MiB/s** on Ryzen. These measurements use aligned input
placement. The compiler enables the schedule for the named
runtime and target profiles in speed builds. Set
`AS_SIMD_MAP_COMMON_PREFIX=0` to disable this rewrite.
[M4 Wasm and samples](prefix-arm64.tar.gz) · [Ryzen Wasm and samples](prefix-ryzen.tar.gz).

```sh
arch=arm64
atock -t test -d 'as-simd: qualify map prefixes' -- env "PATH=$PATH" sh -ec '
  npm run build:transform
  sh corpora/map-fusion/prefix.sh "$1" build build/twitter.min.json
  sh corpora/map-fusion/prefix.sh "$1" runner
' sh "$arch"
atock -t bench -d 'as-simd: unequal map bounds' -e 3m -- \
  env "PATH=$PATH" AS_SIMD_BUN="$(command -v bun)" sh corpora/map-fusion/prefix.sh "$arch" measure
node corpora/map-fusion/prefix.mjs report "build/map-prefix/$arch"
```

#### One Wasm build for both hosts

Speed builds with no target or runtime configured use the four-vector
schedule. Setting only `AS_SIMD_TARGET=portable` selects the same
schedule. The five portable Wasm modules had identical SHA-256 hashes
on both hosts. The table shows grouped schedule ratios across luma,
PCM and gain/bias at 1 MiB, with both module orders sampled.

| Host | Runtime | Aligned vs. stock | Unaligned vs. stock | Unaligned vs. handwritten |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.72–1.97× | 1.31–1.54× | 0.79–0.82× |
| M4 Max | JavaScriptCore | 1.72–2.00× | 1.62–1.70× | 0.95–1.02× |
| M4 Max | Wago | 2.21–2.28× | 1.93–2.04× | 1.18–1.34× |
| Ryzen 5950X | V8 | 1.66–1.72× | 1.56–1.61× | 0.99–1.14× |
| Ryzen 5950X | JavaScriptCore | 1.48–1.73× | 1.36–1.70× | 0.98–1.04× |
| Ryzen 5950X | Wago | 2.31–3.02× | 1.81–2.00× | 1.07–1.23× |

In the aligned run, the shorter pass ends 17 vectors early. In the
unaligned run, buffers start one byte after a 64-byte boundary and
the shorter pass ends 16,384 vectors early, leaving a quarter of the
longer pass outside the fusion. The ordered schedule was faster on M4
V8 with this placement (1.53–1.84× stock), and remains the default for
that named profile. The grouped schedule had a higher minimum speedup
across the six host and runtime combinations. Both archives include
ordered and grouped samples at each placement and tuned builds for
the unaligned case.
[M4 portable and unaligned capture](prefix-portable-arm64.tar.gz) ·
[Ryzen portable and unaligned capture](prefix-portable-ryzen.tar.gz).

```sh
capture=$(mktemp -d)
tar -xzf corpora/map-fusion/prefix-portable-arm64.tar.gz -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
node corpora/map-fusion/prefix.mjs report "$capture/portable" "$capture/portable/results" 17 0 65536 1048576
node corpora/map-fusion/prefix.mjs report "$capture/portable" "$capture/portable/unaligned" 16384 1 1048576
```

#### Three or four passes with unequal bounds

The same rewrite now handles up to four adjacent passes over one
destination. The fused loop runs through the smallest bound and then
resumes the original passes in order. Each auxiliary input gets its
own bounds check, and any overlap with a later pass is checked against
the widest destination span. The corpus covers three-stage luma and
four-stage PCM with independently sized passes and live loop locals.

At 1 MiB with buffers offset by one byte, the table shows the
four-vector portable schedule in MiB/s and its speedup over stock
SIMD. The luma chain fuses the first 75% of the full span. The PCM
chain fuses the first 62.5%.

| Host | Runtime | Three-stage luma | Four-stage PCM |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 27,694 (1.67×) | 24,676 (2.04×) |
| M4 Max | JavaScriptCore | 33,637 (2.02×) | 28,305 (2.16×) |
| M4 Max | Wago | 28,977 (2.33×) | 24,142 (2.37×) |
| Ryzen 5950X | V8 | 21,447 (2.31×) | 15,615 (2.01×) |
| Ryzen 5950X | JavaScriptCore | 22,171 (1.90×) | 17,638 (2.21×) |
| Ryzen 5950X | Wago | 8,880 (2.52×) | 8,609 (1.65×) |

Compared with handwritten fusion on unaligned buffers, the portable
build ranged from 0.80–1.32× on M4 and 0.80–1.43× on Ryzen. In the
aligned 1 MiB run, Ryzen Wago PCM reached 1.18× stock and 0.62×
handwritten SIMD. The two captures use identical portable modules and
include both schedules and both measurement orders.
[M4 multi-stage capture](prefix-chain-arm64.tar.gz) ·
[Ryzen multi-stage capture](prefix-chain-ryzen.tar.gz).

```sh
export AS_SIMD_MAP_PREFIX_CHAIN=1
atock -t test -d 'as-simd: qualify unequal map chains' -- env "PATH=$PATH" sh -ec '
  npm run build:transform
  sh corpora/map-fusion/prefix.sh portable build build/twitter.min.json
  sh corpora/map-fusion/prefix.sh portable qualify
  sh corpora/map-fusion/prefix.sh portable runner
'
capture=$(mktemp -d)
tar -xzf corpora/map-fusion/prefix-chain-arm64.tar.gz -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
node corpora/map-fusion/prefix.mjs report "$capture" "$capture/unaligned" 16384 1 1048576
```

#### Staging loads across a four-vector group

Portable speed builds stage the loads for each four-vector group
when fusing three or four unequal passes. For the PCM chain, the
grouped Wasm body issues two vector loads before the first arithmetic
instruction. The staged body issues all eight. The guard proves that
later inputs are disjoint from the destination and that an earlier
store cannot change a later load in the group.

The 1 MiB Wago measurements show MiB/s followed by the speedup
over unstaged four-vector fusion in the same capture.

| Host | Placement | Luma | PCM |
| --- | --- | ---: | ---: |
| M4 Max | Aligned | 36,022 (1.14×) | 24,896 (1.10×) |
| M4 Max | Unaligned | 31,098 (1.10×) | 26,105 (1.10×) |
| Ryzen 5950X | Aligned | 18,960 (1.05×) | 13,118 (1.03×) |
| Ryzen 5950X | Unaligned | 8,582 (1.01×) | 8,009 (1.01×) |

V8 and JavaScriptCore measured 0.98–1.02× the unstaged schedule.
Carrying one byte offset across the staged loop reached 1.10–1.15×
unstaged on M4 Wago, and 0.85–0.94× in the aligned Ryzen Wago run.
The repeated Ryzen aligned PCM capture shows meaningful run-to-run
variation. The unchanged unstaged module measured 5,520 MiB/s in the
earlier archive and 12,686 MiB/s in this one. In the new unaligned
capture, staged Wago PCM reached 1.65× stock and 0.84× handwritten
SIMD. The named runtime profiles emit different Wasm, so the default
selection here applies to portable builds.
[M4 paired schedules](prefix-layouts-arm64.tar.gz) ·
[Ryzen paired schedules](prefix-layouts-ryzen.tar.gz).

To replay, extract either archive into an empty directory and run
`AS_SIMD_MAP_PREFIX_CHAIN=1 AS_SIMD_MAP_PREFIX_LAYOUTS=1 node corpora/map-fusion/prefix.mjs report "$capture" "$capture/unaligned" 16384 1 1048576`,
where `capture` is the extraction directory.

#### Fusing the right edge of a multi-pass pipeline

Portable builds also fuse a second region when at least two passes
share the last pass's bound. That region starts after all the other
passes have ended. The rewrite runs the intervening ranges in their
original order and then forwards vectors between the remaining passes.
If another pass reaches the last bound or beyond it, the additional
region is empty. The original memory checks cover both regions.
Set `AS_SIMD_MAP_PREFIX_SUFFIX=0` to use prefix fusion alone.

In the 1 MiB unaligned PCM fixture, the mix ends at 75% of the track.
The track gain and floor are fused over the remaining quarter. Rates
are input MiB/s from the corresponding paired comparison. The
handwritten suffix variant implements the same two fused regions.

| Host | Runtime | MiB/s in stock pair | vs. stock | vs. prefix only | vs. handwritten suffix |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 27,350 | 2.32× | 1.13× | 0.91× |
| M4 Max | JavaScriptCore | 32,378 | 2.61× | 1.17× | 1.01× |
| M4 Max | Wago | 29,991 | 3.01× | 1.16× | 1.43× |
| Ryzen 5950X | V8 | 22,124 | 2.71× | 1.42× | 1.40× |
| Ryzen 5950X | JavaScriptCore | 20,572 | 2.63× | 1.20× | 1.19× |
| Ryzen 5950X | Wago | 15,291 | 3.05× | 2.53× | 3.47× |

Ryzen Wago reached 1.59× the faster of the two handwritten versions.
The aligned 1 MiB runs, where the mix ends 17 vectors early, ranged
from 0.98× to 1.62× the prefix-only version. These results use the
same portable Wasm on both hosts.
[M4 suffix samples](prefix-suffix-arm64.tar.gz) ·
[Ryzen suffix samples](prefix-suffix-ryzen.tar.gz).

```sh
export AS_SIMD_MAP_PREFIX_CHAIN=1 AS_SIMD_MAP_PREFIX_LAYOUTS=suffix
capture=$(mktemp -d)
tar -xzf corpora/map-fusion/prefix-suffix-arm64.tar.gz -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
node corpora/map-fusion/prefix.mjs report "$capture" "$capture/unaligned" 16384 1 1048576
```

## Three- and four-pass pipelines

The chain suite fuses PCM mixing, attenuation and clipping, luma
adjustment, blending and thresholding, and floating-point blending, bias
and clipping. The luma pipeline reads its second image during blending.
That image must be disjoint from the destination for fusion to take effect
because the original blending pass runs after the first pass has written
the complete destination. The live-variable fixture checks the final
indices and offsets and compares partial writes when that second input
crosses a memory boundary.

At 1 MiB, each arrow shows plain SIMD → automatic fusion in MiB/s of input.
Both module orders contribute to each result.

| Host and engine | PCM mix | Luma mask | Float blend |
| --- | ---: | ---: | ---: |
| Ryzen V8 | 8,507 → 31,016 | 9,644 → 26,785 | 5,543 → 8,008 |
| Ryzen JavaScriptCore | 8,617 → 25,434 | 11,376 → 28,685 | 6,678 → 8,156 |
| Ryzen Wago | 5,839 → 22,425 | 7,757 → 19,555 | 4,646 → 9,124 |
| M4 V8 | 10,957 → 34,954 | 15,236 → 36,883 | 10,876 → 27,455 |
| M4 JavaScriptCore | 12,208 → 36,676 | 15,435 → 36,671 | 12,739 → 37,446 |
| M4 Wago | 9,617 → 26,087 | 11,057 → 27,631 | 8,124 → 23,170 |

At 1 MiB, the new optimizer reached 2.11–2.52× the prior optimizer for
Ryzen PCM mix and 2.36–2.55× for Ryzen luma masking. Ryzen float blending
reached 1.22× plain SIMD in JavaScriptCore and 1.44× in V8. In separately
paired 1 MiB runs across both hosts, automatic fusion reached 0.98–1.60×
the handwritten four-vector schedule. The prior optimizer is pinned to
`50545724465e08c1a59f806867f41a6cb0099418`.
[Ryzen V8](../results/x64-map-chain-node-plain-forward-1048576.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-chain-bun-plain-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-map-chain-wago-forward-1048576.jsonl),
[M4 V8](../results/arm64-map-chain-node-plain-forward-1048576.jsonl),
[M4 JavaScriptCore](../results/arm64-map-chain-bun-plain-forward-1048576.jsonl),
[M4 Wago](../results/arm64-map-chain-wago-forward-1048576.jsonl).

## Masked luma and PCM maps

The optimizer fuses pointwise sequences containing `v128.bitselect`.
When a stage reads the previous output more than once, the fast loop
keeps that intermediate in a vector local and evaluates its producer
once. The recognizer accepts either operand order in the loop bound
and address addition. The memory guards retain the original loops for
alias-sensitive or potentially trapping spans.

```sh
npm run build:transform
dir=build/map-masked-check
mkdir -p "$dir"
for mode in 0 1; do
  AS_SIMD_MAP_FUSION="$mode" AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 \
    node_modules/.bin/asc corpora/map-fusion/masked.ts --config none -O3 \
      --enable simd --transform ./transform -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
done
node corpora/map-fusion/check-masked.mjs "$dir/0.wasm" "$dir/1.wasm" "$dir/1.wat"
```

The two AssemblyScript kernels each compile to a guarded fused loop.
The check also includes an intermediate read twice, displaced overlaps,
unaligned buffers, and partial writes before memory traps.

At 1 MiB on M4 Max, the geometric mean of the two measurement orders
gave the following rates in MiB/s of input. The host ran on AC power
with background VM and desktop activity. [Raw samples](qualification-results/arm64).

| Runtime | Luma, plain → fused | PCM, plain → fused | Fused vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 15,438 → 37,736 | 15,381 → 36,286 | 1.00× / 1.00× |
| JavaScriptCore | 15,810 → 37,958 | 16,096 → 37,188 | 0.99× / 1.00× |
| Wago | 12,253 → 17,648 | 11,990 → 18,277 | 1.00× / 1.03× |

At 64 KiB, the fused rates were 2.13–2.19× plain SIMD on V8,
2.80–2.92× on JavaScriptCore, and 1.42–1.54× on Wago. The
JavaScriptCore version also reached 1.14–1.23× the handwritten loop
at that size. The handwritten implementation uses one-vector iterations.

### Fusing exact in-place inputs

The ARM64 V8, JavaScriptCore, and Wago profiles fuse the masked luma
and PCM maps when a later input equals the output pointer. The first
pass still reads the original vector. A later pass reads the current
intermediate from a vector local when its input pointer equals the
output. The original passes handle shifted overlaps and spans that
could trap. Set `AS_SIMD_MAP_EXACT_INPUTS=0` to restore the previous
schedule, or `1` to try other eligible maps.

The `masked-exact-inputs` suite tests both input positions and the
case where all pointers are equal. Its handwritten reference
implements exact aliasing of the first input. The benchmark checks
and times the overwritten input buffer.

These are the initial M4 Max results at 1 MiB with the destination equal
to the first input. The JavaScript MiB/s column comes from the direct
plain-SIMD pair. The load schedule below builds on this comparison.

| Runtime | Map | MiB/s | vs. previous transform | vs. plain SIMD | vs. handwritten in-place SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Luma | 39,981 | 2.05× | 2.04× | 0.99× |
| V8 | PCM | 43,896 | 2.49× | 2.46× | 1.21× |
| JavaScriptCore | Luma | 41,697 | 2.12× | 2.15× | 0.94× |
| JavaScriptCore | PCM | 40,821 | 2.12× | 2.11× | 0.94× |
| Wago | Luma | 20,810 | 1.62× | 1.69× | 1.07× |
| Wago | PCM | 20,797 | 1.63× | 1.69× | 1.07× |

The exact in-place paths gained 1.58–2.13× over the prior profile at
64 KiB. All disjoint pairs at both sizes reached at least the control
rate in this capture. The two-map Wasm modules grew by 1.1–1.2 KiB.
All three shipped builds match the timed candidates byte for byte.
[Wasm and raw timings](qualification-results/masked-exact-inputs-arm64/arm64.tar.gz),
[hashes](qualification-results/masked-exact-inputs-arm64/sha256.txt),
[in-place results](qualification-results/masked-exact-inputs-arm64/first-input.jsonl),
[disjoint results](qualification-results/masked-exact-inputs-arm64/disjoint.jsonl).

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    sh corpora/map-fusion/build.sh "arm64-$engine" masked-exact-inputs
  done
  sh corpora/json-as/digit-runs/build-wago.sh build/map-masked-exact-inputs/runner corpora/stream-order/wago.go
'
root=build/map-masked-exact-inputs
atock -t bench -d 'as-simd: exact in-place masked maps' -e 4m -- \
  env AS_SIMD_MAP_SUITE=masked-exact-inputs sh corpora/map-fusion/measure.sh \
    arm64 build/twitter.min.json "$root/results" "$root/runner/wago" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json "$root/results"
```

Set `AS_SIMD_MAP_ALIAS_PLACEMENT=disjoint` for the disjoint
measurement and its report, using a separate receipts directory.

#### Scheduling native exact-alias loops

The ARM64 V8, JavaScriptCore, and Wago profiles stage descending
loads in four-vector groups for exact-alias masked maps. The
transform matches the reused vector arithmetic whether it is
inside the store expression or in an earlier local assignment.
Inputs proved equal to the destination share its cursor. If both
inputs equal the destination, the fused map can reuse a single
input load. Use `AS_SIMD_EXACT_MAP_LOADS=0` and
`AS_SIMD_EXACT_MAP_CURSORS=0` for the previous schedule.

These M4 Max results are for 1 MiB with the first input equal to
the destination. JavaScript MiB/s comes from the pair against
plain SIMD.

| Runtime | Map | MiB/s | vs. previous in-place profile | vs. plain SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Luma | 40,088 | 1.01× | 2.10× | 1.00× |
| V8 | PCM | 45,988 | 1.06× | 2.59× | 1.27× |
| JavaScriptCore | Luma | 44,511 | 1.09× | 2.23× | 1.02× |
| JavaScriptCore | PCM | 45,814 | 1.08× | 2.30× | 1.02× |
| Wago | Luma | 35,330 | 1.79× | 3.36× | 1.94× |
| Wago | PCM | 35,706 | 1.81× | 2.91× | 1.87× |

At 64 KiB, the combined schedule gained 65–66% on Wago and
34–56% on JavaScriptCore. On V8 it gained 3% on luma and 30% on
PCM. Disjoint results stayed within 2.3% of their controls across
both sizes. The two-map Wasm modules grew by 1.6–2.0 KiB.
All three shipped builds match the timed combined candidates byte for byte.
[Wasm and both timing orders](qualification-results/masked-exact-loads-arm64/arm64.tar.gz),
[hashes](qualification-results/masked-exact-loads-arm64/sha256.txt),
[combined in-place results](qualification-results/masked-exact-loads-arm64/combined-first-input.jsonl),
[combined disjoint results](qualification-results/masked-exact-loads-arm64/combined-disjoint.jsonl).

Build `masked-exact-loads` to compare the schedules with the
existing exact-alias profile. Set `AS_SIMD_MAP_SHARE_EXACT_CURSORS=0`
to measure load staging on its own.

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    sh corpora/map-fusion/build.sh "arm64-$engine" masked-exact-loads
  done
'
root=build/map-masked-exact-loads
atock -t bench -d 'as-simd: native exact-alias loads' -e 4m -- \
  env AS_SIMD_MAP_SUITE=masked-exact-loads sh corpora/map-fusion/measure.sh \
    arm64 build/twitter.min.json "$root/results" "$WAGO_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json "$root/results"
```

#### AMD64 exact-alias profiles

The Ryzen comparison uses the same source and first-input alias as
the ARM64 comparison. It tests exact-input fusion alone, then
shared cursors with descending loads in two-vector groups or
end-relative four-vector groups. The three builds use the same
plain, handwritten, and prior-profile Wasm.

On the Ryzen 9 5950X, V8 selects exact-input fusion alone.
JavaScriptCore and Wago also stage four vectors and share the
destination cursor. At 1 MiB with the destination equal to the
first input, the selected schedules measured:

| Runtime | Map | MiB/s | vs. plain SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| V8 | Luma | 22,981 | 2.42× | 1.75× |
| V8 | PCM | 30,201 | 2.70× | 1.50× |
| JavaScriptCore | Luma | 24,456 | 1.99× | 1.26× |
| JavaScriptCore | PCM | 30,498 | 2.37× | 1.43× |
| Wago | Luma | 16,819 | 2.67× | 1.65× |
| Wago | PCM | 20,960 | 2.94× | 1.66× |

Wago's selected schedule reached 2.47–2.69× the previous transform
at 1 MiB. In the disjoint measurements, none of the selected
profiles fell more than 1% below the control across both sizes.
The selected defaults match the timed AMD64 binaries byte for byte.
[Linux AMD64 Wasm, input, host, and raw timing receipts](qualification-results/masked-exact-maps-ryzen/ryzen-5950x.tar.gz),
[hashes](qualification-results/masked-exact-maps-ryzen/sha256.txt),
[exact fusion summary](qualification-results/masked-exact-maps-ryzen/exact-first-input.jsonl),
[four-vector summary](qualification-results/masked-exact-maps-ryzen/4e-first-input.jsonl).

```sh
atock -t build -d 'as-simd: AMD64 exact-alias maps' -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    AS_SIMD_MAP_BUILD_DIR=build/ryzen-exact-maps/exact \
      sh corpora/map-fusion/build.sh "x64-$engine" masked-exact-inputs
    for schedule in 2r 4e; do
      AS_SIMD_MAP_EXACT_LOAD_MODE="$schedule" AS_SIMD_MAP_BUILD_DIR="build/ryzen-exact-maps/$schedule" \
        sh corpora/map-fusion/build.sh "x64-$engine" masked-exact-loads
    done
  done
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/json-as/digit-runs/build-wago.sh \
    build/ryzen-exact-maps/wago-runner corpora/stream-order/wago.go
'
```

Stage the `exact`, `2r`, and `4e` module directories, the Linux
Wago runner, the pinned Twitter input, and the measurement scripts
on the Ryzen host. Use one `atock --on remote -t bench` reservation
for both placements and sizes. Pass `x64` to the measurement
script, set `AS_SIMD_MAP_BUILD_DIR` to each staged profile, and set
`AS_SIMD_MAP_SUITE` to `masked-exact-inputs` for `exact` or
`masked-exact-loads` for either grouped schedule.

#### Exact in-place inputs without SIMD

`AS_SIMD_WORD_MAP_EXACT_INPUTS=1` enables exact in-place forwarding
in packed-word map groups with a single output. The transform records
pointer equality once. For a later read through an aliased input, it
uses the two words just produced for the output. The original
disjointness and bounds checks still send shifted overlaps and
potentially trapping spans to the original passes.

The ARM64 V8, JavaScriptCore, and Wago speed profiles dispatch on
pointer equality once per call for the measured masked luma and PCM
patterns. Each grouped loop then forwards the packed words using fixed
input choices. Set `AS_SIMD_WORD_MAP_EXACT_INPUTS=0` to restore the
previous schedule, or `static` to try other eligible word maps.

With the destination equal to the first input, the M4 Max results
at 1 MiB were:

| Runtime | Luma MiB/s | Luma vs. prior SWAR | PCM MiB/s | PCM vs. prior SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 5,474 | 1.15× | 4,335 | 1.09× |
| JavaScriptCore | 6,844 | 1.20× | 4,711 | 1.09× |
| Wago | 4,266 | 1.24× | 3,395 | 1.16× |

The MiB/s columns on the JavaScript engines come from the direct
plain-SIMD pairs. Across 64 KiB and 1 MiB, disjoint calls stayed
within 1.2% of the prior SIMD-free profile. The dynamic per-vector
select version lost 4–14% on the disjoint pairs at 1 MiB. Static
dispatch added about 3.8 KiB to the two-map Wasm modules.
At 1 MiB the specialized builds reached 23–35% of hardware SIMD
throughput. All three defaults match the timed static candidates
byte for byte.
[Wasm and raw timings](qualification-results/masked-word-exact-inputs-arm64/arm64.tar.gz),
[hashes](qualification-results/masked-word-exact-inputs-arm64/sha256.txt),
[in-place results](qualification-results/masked-word-exact-inputs-arm64/static-first-input.jsonl),
[disjoint results](qualification-results/masked-word-exact-inputs-arm64/static-disjoint.jsonl).

The `masked-word-exact-inputs` suite uses the same luma and PCM
operations in expressions the packed-word transform can lower.
It validates the candidate with Wasm SIMD disabled and compares
both protected overlap cases and independent buffers against
ordinary AssemblyScript SIMD. Build it with:

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    AS_SIMD_MAP_WORD_EXACT_MODE=static sh corpora/map-fusion/build.sh "arm64-$engine" masked-word-exact-inputs
  done
'
root=build/map-masked-word-exact-inputs
atock -t bench -d 'as-simd: exact in-place SWAR maps' -e 4m -- \
  env AS_SIMD_MAP_SUITE=masked-word-exact-inputs sh corpora/map-fusion/measure.sh \
    arm64 build/twitter.min.json "$root/results" "$WAGO_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json "$root/results"
```

Use a Wago runner built from the same source as the native exact-alias
suite. Set `AS_SIMD_MAP_ALIAS_PLACEMENT=disjoint` for the disjoint sweep
and its report. The dynamic version is selected with
`AS_SIMD_MAP_WORD_EXACT_MODE=1`.

### Scheduling reused SIMD inputs

The fused luma and PCM maps read each input vector once and reference
it in both the arithmetic and the mask. Set `AS_SIMD_GROUPED_LOCALS=2`
or `4` to group that many iterations of the native loop. Append `r`
to issue each stream's loads in descending address order. The transform
checks all participating memory spans and forward overlap before moving
loads ahead. Vector local updates and stores keep their original
iteration order, including updates that carry a value to the next
iteration or out of the loop.

The ARM64 Wago speed profile selects four iterations with descending
loads for the masked byte average and saturated PCM mix patterns.
Set `AS_SIMD_GROUPED_LOCALS=0` to restore the prior schedule. The
JavaScript profiles retain their previous schedules.

| Wago on M4 Max | Input | MiB/s | vs. single-pass control | vs. handwritten SIMD | vs. plain two-pass SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| Masked luma | 64 KiB | 23,811 | 1.17× | 1.57× | 2.19× |
| Masked PCM | 64 KiB | 23,888 | 1.17× | 1.44× | 2.16× |
| Masked luma | 1 MiB | 26,962 | 1.20× | 1.60× | 2.34× |
| Masked PCM | 1 MiB | 26,782 | 1.19× | 1.52× | 2.34× |

At 1 MiB, four forward iterations gained 5–7% over the Wago control,
and two forward iterations gained 8–12%. Descending four-iteration
groups lost 2–4% on V8 at 1 MiB. On JavaScriptCore they gained 9% on
the luma map at 1 MiB, with the PCM map within 2% of control.
[Wasm and both timing orders](qualification-results/masked-locals-arm64/arm64.tar.gz),
[hashes](qualification-results/masked-locals-arm64/sha256.txt),
[descending four-iteration results](qualification-results/masked-locals-arm64/4r.jsonl).

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    AS_SIMD_MAP_LOCAL_WIDTH=4r sh corpora/map-fusion/build.sh arm64-$engine masked-locals
  done
'
atock -t bench -d 'as-simd: grouped masked maps' -e 4m -- \
  env AS_SIMD_MAP_SUITE=masked-locals sh corpora/map-fusion/measure.sh \
    arm64 build/twitter.min.json build/map-masked-locals/results "$WAGO_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json build/map-masked-locals/results
```

Set `AS_SIMD_MAP_LOCAL_WIDTH=2` or `4` when building to test the
forward-load schedules.
The matched control and candidate both start from the same single-pass
AssemblyScript loop. The plain build measures the original two-pass
source and the handwritten build measures the guarded one-pass source.
[AssemblyScript source](masked.ts).

#### Scheduling the automatically fused loop

The ARM64 Wago speed profile uses one shared end-relative offset for the
three streams when the optimizer fuses a masked luma or PCM map from
two passes. The grouped loop checks the entire span and runs the
remaining vectors in the original fused loop. The `masked-fused-loads`
suite gives the two-pass source to both transformed builds. Its Wago
control uses the previous descending-load schedule, and its candidate
uses `AS_SIMD_GROUPED_LOCALS=4e`. The oracle also checks the
untransformed two-pass source.

| Wago on M4 Max | Input | MiB/s | vs. previous fused schedule | vs. handwritten SIMD | vs. plain two-pass SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| Masked luma | 64 KiB | 27,843 | 1.12× | 1.73× | 2.43× |
| Masked PCM | 64 KiB | 27,838 | 1.14× | 1.65× | 2.45× |
| Masked luma | 1 MiB | 32,086 | 1.15× | 1.87× | 2.67× |
| Masked PCM | 1 MiB | 33,046 | 1.16× | 1.77× | 2.69× |

At 4 KiB the Wago gains were 4% on both maps. The V8 PCM variant
gained 56% over its control at 4 KiB and lost 14% at 64 KiB.
At 1 MiB both V8 maps were within 2% of their controls. The
JavaScriptCore results were within 5% of their controls across all
three sizes. Both JavaScript engines retain their previous schedules.
The shipped Wago build matches the measured candidate byte for byte.
[Wasm and both timing orders](qualification-results/masked-fused-loads-arm64/arm64.tar.gz),
[hashes](qualification-results/masked-fused-loads-arm64/sha256.txt),
[summary](qualification-results/masked-fused-loads-arm64/summary.jsonl).

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    sh corpora/map-fusion/build.sh arm64-$engine masked-fused-loads
  done
'
atock -t bench -d 'as-simd: loads in automatically fused masked maps' -e 4m -- \
  env AS_SIMD_MAP_SUITE=masked-fused-loads sh corpora/map-fusion/measure.sh \
    arm64 build/twitter.min.json build/map-masked-fused-loads/results "$WAGO_RUNNER" 4096 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json build/map-masked-fused-loads/results
```

## Fusing in-place stages with SIMD disabled

The packed-word optimizer can carry intermediate versions of a destination through a chain. A stage can consume the previous version in the same iteration, and only the final version of each destination is stored. Exact in-place inputs stay on the fused path when all reads of their original contents occur by the first write. Partial overlaps, aliases that expose a write to a subsequent external read, and potentially trapping spans use the original loops.

With AssemblyScript 0.28.20 and the ARM64 V8 profile, the fused loop in each of the three chain kernels uses four `i64.load` instructions for its two input vectors and two `i64.store` instructions for its output vector. The differential test also covers a chain that publishes an intermediate version to a second destination.

At 1 MiB on M4 Max, the geometric means of the forward and reverse median rates were as follows. Each cell shows prior SWAR → fused SWAR in MiB/s of input. The benchmarks ran on AC power with background VM activity. [Raw M4 samples](word-chain-results/arm64).

| Engine | PCM mix | Luma mask | Float blend |
| --- | ---: | ---: | ---: |
| V8 | 3,017 → 2,667 | 4,550 → 6,415 | 3,853 → 4,031 |
| JavaScriptCore | 3,040 → 2,782 | 5,182 → 6,780 | 3,671 → 3,967 |
| Wago | 1,932 → 1,991 | 3,310 → 4,260 | 2,012 → 1,941 |

The luma chain gained 29–41% at 1 MiB and 17–21% at 64 KiB over prior SWAR. The 1 MiB fused SWAR rates were 0.21–0.43× plain SIMD and 0.07–0.18× handwritten SIMD across the three chains.

The default ARM64 V8 and JavaScriptCore profiles keep four-stage in-place
chains with signed saturating arithmetic separate. This retains the
original loop structure for the PCM chain, which slowed down in the
measured fused build. Set `AS_SIMD_WORD_MAP_FUSION=1` to force fusion.

The 1 MiB Ryzen 7 7800X3D run used Node 26.10.0, Bun 1.3.14 and Wago. The JavaScript snapshots recorded light desktop and network activity. [Raw Ryzen samples](word-chain-results/x64).

| Engine | PCM mix | Luma mask | Float blend |
| --- | ---: | ---: | ---: |
| V8 | 1,484 → 1,480 | 2,841 → 3,343 | 933 → 824 |
| JavaScriptCore | 1,512 → 1,689 | 3,242 → 3,537 | 906 → 788 |
| Wago | 1,257 → 1,473 | 2,250 → 2,952 | 1,178 → 1,346 |

On Ryzen, Wago gained **14–31%** at 1 MiB and **15–31%** at 64 KiB. The JavaScript engines gained on luma at both sizes and lost 12–13% on 1 MiB float blending. The fused scalar paths reached 0.12–0.39× plain SIMD at 1 MiB. The captures used prior SWAR at `d012ead9` and fused SWAR at `5b70dd2d`. Build from `1f936802` to verify the archived hashes with the measured transform and harness.

### Constant bounds in fused SWAR

The `word-uniform` suite forces packed map fusion and compares the
constant min/max and unsigned saturation rules separately and together.
At 1 MiB on M4, enabling both gave these rates in MiB/s against the
same fused loops with both rules off:

| Runtime | PCM | Luma | Float |
| --- | ---: | ---: | ---: |
| V8 | 2,693 → 2,867 | 6,563 → 6,921 | 3,995 → 3,994 |
| JavaScriptCore | 2,749 → 2,960 | 6,643 → 7,034 | 3,928 → 3,926 |
| Wago | 1,990 → 2,224 | 4,640 → 5,167 | 1,954 → 1,949 |

The paired results show 5–12% gains on the integer chains and roughly
steady float performance. Each rule remains opt-in independently.
[Component and combined samples](qualification-results/arm64).

### Reusing inputs across fused map stages

The fused loop saves a vector at its first use and reuses it when another
stage reads the same address. The differential test checks both operand
orders, overlapping buffers, and memory traps. It also checks that only two
loads remain in a fused loop whose stages originally loaded the inputs three
times in total.

Binaryen already emits two vector loads for both masked corpus kernels. Making
reuse explicit earlier changes which loop schedule as-simd selects on
JavaScriptCore. With the same Twitter JSON payload on M4 Max, the paired
throughput ratios against `5f8706b5` were:

| Buffer | Masked luma | Masked PCM |
| --- | ---: | ---: |
| 64 KiB | 1.099× | 1.131× |
| 1 MiB | 1.001× | 1.028× |
| 4 MiB | 0.999× | 0.982× |

The run used Bun 1.4.0 on AC power with background VM activity. The masked
JSC build and the application runner below reproduce the comparison by
passing the old and new `auto.wasm` files in both orders.
[Paired samples](qualification-results/arm64/load-reuse).

```sh
arch=arm64
for suite in masked word-uniform; do
  for engine in v8 jsc wago; do
    sh corpora/map-fusion/build.sh "$arch-$engine" "$suite"
  done
done
out=build/map-qualification/results
atock -t bench -d 'as-simd: masked maps and constant SWAR arithmetic' -e 10m -- \
  sh -ec 'for suite in masked word-uniform; do
    AS_SIMD_MAP_SUITE="$suite" sh corpora/map-fusion/measure.sh "$1" "$2" "$3" "$4" 65536 1048576
  done' sh "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/map-fusion/report.mjs build/twitter.min.json "$out"
```

```sh
npm run build:transform
node transform/__tests__/word-map-fusion.test.mjs
arch=arm64
for engine in v8 jsc wago; do
  sh corpora/map-fusion/build.sh "$arch-$engine" word-chain
done
atock -t bench -d 'as-simd: in-place SWAR chains' -e 10m -- \
  env AS_SIMD_MAP_SUITE=word-chain sh corpora/map-fusion/measure.sh "$arch" build/twitter.min.json \
    build/map-word-chain/results "$WAGO_STREAM_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json build/map-word-chain/results
```

## Nonnegative float clamps on x64

After fusion, the float blend adds a bias and then clamps each lane to
`[+0, 1]`. The x64 profile uses pseudo-minimum and pseudo-maximum with
the input as the first operand for this shape. For a general clamp to
`[+0, positive constant]`, adding positive zero after the clamp restores
strict signed-zero and quiet-NaN behavior. When the input comes from
adding a finite nonzero bias, the addition has already quieted NaNs and
cannot produce negative zero. The rewrite preserves numeric results and
the permitted NaN classes. NaN payload selection can differ.
[Wasm SIMD semantics](https://github.com/WebAssembly/simd/blob/main/proposals/simd/SIMD.md),
[Wasm numeric semantics](https://webassembly.github.io/spec/core/exec/numerics.html).

At 1 MiB on the Ryzen 7 7800X3D, each arrow compares throughput in
MiB/s from two opposite module orders. The JavaScript engines used a
separate process pair for each baseline. Wago measured plain SIMD and
the fusion control in the same interleaved batch.

| Engine | Plain SIMD → automatic | Fusion only → automatic | Handwritten → automatic |
| --- | ---: | ---: | ---: |
| V8 | 5,175 → 19,286 | 8,242 → 19,855 | 9,575 → 20,892 |
| JavaScriptCore | 6,307 → 19,700 | 8,278 → 20,343 | 21,265 → 21,470 |
| Wago | 4,758 → 16,534 | 9,142 → 16,534 | 14,737 → 16,653 |

From 64 KiB to 4 MiB, the clamp reached 3.69–3.87× plain SIMD in V8,
3.09–3.21× in JavaScriptCore, and about 3.46–3.48× in Wago. At 64 bytes
the fusion guard kept the separate loops. Throughput stayed within 2%
of plain SIMD in V8 and Wago and was about 5% lower in JavaScriptCore.
[V8 plain SIMD](../results/x64-map-clamp-node-plain-forward-1048576.jsonl),
[JavaScriptCore plain SIMD](../results/x64-map-clamp-bun-plain-forward-1048576.jsonl),
[Wago plain SIMD and fusion control](../results/x64-map-clamp-wago-forward-1048576.jsonl),
[V8 handwritten](../results/x64-map-clamp-node-hand4-forward-1048576.jsonl),
[JavaScriptCore handwritten](../results/x64-map-clamp-bun-hand4-forward-1048576.jsonl),
[Wago handwritten](../results/x64-map-clamp-wago4-forward-1048576.jsonl).

## Fusing a map with output statistics

The reduction fixtures mix PCM and report its peak, blend luma and sum the
output intensities, and blend and bias a float buffer before summing it.
The transform recognizes an adjacent counted reduction over the completed
destination. The accumulator starts with a constant vector and has one
load from that destination per iteration. The fused loop keeps the store
and feeds the computed vector directly into the accumulator, removing
the reload. It preserves the order of floating-point additions and
restores the final loop cursors. Alias-sensitive inputs and spans that
could trap use the original passes.

The portable, x64 and ARM64 profiles use a four-vector group and a tail loop. The grouped
schedule preserves the accumulator's dependencies, including all the
original rounding steps. Set `AS_SIMD_MAP_REDUCTION=0` to isolate the rule,
`1` to generate the regular fused loop, or `4` to generate the explicit
four-vector schedule. The build checks that the x64 and ARM64 defaults match
the measured four-vector binary and that the handwritten binary is
distinct from plain SIMD.

At 1 MiB on the AC-powered M4 Max, each arrow shows plain SIMD → automatic
in MiB/s. Background VM and desktop activity appeared in the host snapshots.

| Runtime | PCM mix and peak | Luma blend and sum | Float blend and sum |
| --- | ---: | ---: | ---: |
| V8 | 16,491 → 29,720 | 12,815 → 19,758 | 11,208 → 25,056 |
| JavaScriptCore | 16,628 → 29,780 | 16,641 → 29,860 | 12,147 → 24,497 |
| Wago | 14,076 → 26,337 | 11,972 → 23,982 | 8,749 → 22,987 |

At 1 MiB, the generated loop matched the four-vector handwritten
implementation within 3% in both JavaScript engines and reached
1.03–1.28× handwritten in Wago. At 64 bytes the original map and
reduction still run separately. The automatic float case there was
about 16% slower than the handwritten JavaScriptCore loop, which can
enter its fused loop at that size. [M4 V8](../results/arm64-map-reduction4-node-plain-forward-1048576.jsonl),
[M4 JavaScriptCore](../results/arm64-map-reduction4-bun-plain-forward-1048576.jsonl),
[M4 Wago](../results/arm64-map-reduction4-wago-forward-1048576.jsonl).

At 1 MiB on Ryzen, the same comparison gave these rates.

| Runtime | PCM mix and peak | Luma blend and sum | Float blend and sum |
| --- | ---: | ---: | ---: |
| V8 | 18,524 → 34,316 | 14,320 → 23,890 | 7,271 → 19,743 |
| JavaScriptCore | 15,342 → 33,786 | 11,552 → 17,737 | 8,821 → 19,944 |
| Wago | 11,936 → 22,412 | 8,850 → 13,390 | 6,803 → 16,549 |

At 1 MiB, automatic throughput was within 3% of handwritten or faster
across the nine Ryzen comparisons. Wago luma blending reached 1.42× plain
SIMD at 64 KiB and 1.51× at 1 MiB. At 64 bytes, JavaScriptCore was
6–11% slower than plain SIMD and stayed within about 3% of the prior
transform. [Ryzen V8](../results/x64-map-reduction4-node-plain-forward-1048576.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-reduction4-bun-plain-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-map-reduction4-wago-forward-1048576.jsonl).

## Computing two output statistics in one pass

The statistics suite writes a mixed PCM stream while computing its peak
and counting samples with magnitude at least 32,767. Its luma pipeline
computes the sum and counts bright pixels, and its float pipeline computes
the sum and counts lanes above a threshold. The original programs each
use three passes.

The optimizer can append independent reductions to the same fused loop.
The sum or peak remains in a vector accumulator and the count uses a SIMD
lane mask and an integer population count. Each statistic observes vectors
in the original order. If a later reduction reads an earlier accumulator,
it stays in its original pass. The group also keeps the original passes
for possibly trapping spans or forward overlap.

On ARM64 the default narrows four halfword or word sign masks using signed
saturation, preserving each lane's sign. One population count handles
the four-vector group. The x64 and portable profiles count each vector
separately. Set `AS_SIMD_MAP_EXTRA_REDUCTIONS=0` to keep
only the original vector reduction, `1` for per-vector counts, or `pack`
to try the packed schedule on another target.

At 1 MiB, the arrows show plain SIMD → automatic in MiB/s of input.

| Host and engine | PCM peak and near-clip count | Luma sum and bright pixels | Float sum and threshold count |
| --- | ---: | ---: | ---: |
| Ryzen V8 | 10,065 → 23,138 | 9,023 → 20,319 | 7,093 → 18,878 |
| Ryzen JavaScriptCore | 9,582 → 25,446 | 7,870 → 16,334 | 8,271 → 18,809 |
| Ryzen Wago | 7,656 → 17,429 | 5,823 → 11,265 | 6,720 → 15,055 |
| M4 V8 | 9,998 → 26,403 | 8,244 → 16,788 | 8,476 → 23,835 |
| M4 JavaScriptCore | 9,265 → 23,469 | 9,209 → 14,106 | 9,514 → 24,007 |
| M4 Wago | 7,925 → 17,068 | 9,786 → 18,574 | 7,198 → 20,257 |

Across 64 KiB, 1 MiB and 4 MiB, the defaults delivered 1.54–2.98× plain
SIMD. At 1 MiB, they matched or beat the handwritten four-vector loops,
with the largest gains around 70% for floating-point statistics in Ryzen
V8 and M4 Wago. In the direct packed comparison at 1 MiB, packing gained
23–32% for PCM and 16–43% for floats on M4. On Ryzen the same schedules
ranged from a 3% loss to a 3% gain. At 64 bytes, the automatic guard uses
the original separate passes. The M4 JavaScriptCore variants were
15–18% slower than the handwritten fused loop at that size.
[Ryzen V8](../results/x64-map-statistics-node-plain-forward-1048576.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-statistics-bun-plain-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-map-statistics-wago-forward-1048576.jsonl),
[M4 V8](../results/arm64-map-statistics-packed-node-plain-forward-1048576.jsonl),
[M4 JavaScriptCore](../results/arm64-map-statistics-packed-bun-plain-forward-1048576.jsonl),
[M4 Wago](../results/arm64-map-statistics-packed-wago-forward-1048576.jsonl).

Ryzen V8 emitted vector arithmetic and scalar `popcntl` for all three
functions. The static instruction counts cover each whole function
including fallback paths. [Native V8 instruction counts](../results/x64-map-statistics-v8-native.json).

### Batching byte predicate counts

`AS_SIMD_MAP_EXTRA_REDUCTIONS=batch` accumulates byte predicates in
SIMD byte lanes for up to 128 vectors at a time. A full-lane comparison
mask can be subtracted directly. Other byte masks contribute their
high bits, extracted with a lane shift. Each batch ends with one
horizontal sum. Partial groups use the original population count.
This leaves the halfword and word mask packing available alongside
the byte schedule.

The `statistics-batch` suite compares the batched build against the
existing packed schedule, plain SIMD, and handwritten fusion. It
checks counts on both sides of the batch boundary, arbitrary
byte signs, overlaps, and partial writes before traps.

At 1 MiB on M4 Max, the luma kernel measured the following rates in
MiB/s of input. The JavaScript speeds against plain, packed, and
handwritten code each come from their own pair.

| Engine | Packed | Batched | vs plain SIMD | vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 16,771 | 19,758 | 2.47× | 1.32× |
| JavaScriptCore | 14,040 | 29,293 | 3.27× | 2.13× |
| Wago | 19,090 | 21,158 | 2.14× | 1.26× |

The gains over the packed schedule persisted at 64 KiB and 4 MiB.
The halfword and float statistics reuse their existing packed rules.
The host ran on AC power with a background VM and Docker activity.
[Paired samples](statistics-batch-results/arm64).

```sh
npm run build:transform
for engine in v8 jsc wago; do
  sh corpora/map-fusion/build.sh "arm64-$engine" statistics-batch
done
out=build/map-statistics-batch/results
atock -t bench -d 'as-simd: fused byte statistics' -e 10m -- \
  env AS_SIMD_MAP_SUITE=statistics-batch sh corpora/map-fusion/measure.sh \
  arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" 65536 1048576 4194304
node corpora/map-fusion/report.mjs build/twitter.min.json "$out"
```

### Batching byte sums with predicate counts

The ARM64 V8, JavaScriptCore, and Wago speed profiles select
`AS_SIMD_MAP_EXTRA_REDUCTIONS=batch-sum`. When the original code
widens pairs of bytes to halfwords and then to words on each
iteration, the transform accumulates the pairs in halfword lanes
and widens once per batch. Up to 128 unsigned pairs fit in
`0..65280`. Signed pairs fit in `-32768..32512`. The flush adds into
the original wrapping word lanes, and recurrences that read their
own accumulator still use their original order.

At 1 MiB on M4 Max, luma measured the following in MiB/s of input.
The baseline is the prior byte count schedule, built from the same
source. The gains persisted at 64 KiB and 4 MiB.

| Engine | Batched counts | Batched counts and sums | vs counts | vs plain SIMD | vs handwritten |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 19,681 | 29,724 | 1.51× | 3.61× | 2.01× |
| JavaScriptCore | 28,710 | 33,959 | 1.18× | 3.74× | 2.48× |
| Wago | 21,743 | 22,538 | 1.04× | 2.29× | 1.32× |

The run used AC power with a background VM and concurrent test
activity. Use the commands above with `statistics-sum` in the build,
sweep, and output directory. The tests include dense signed and
unsigned sums across batch boundaries, a recurrence with a live
accumulator, and trapping memory spans. [Paired samples](statistics-sum-results/arm64).

The single-output PCM peak uses one accumulator by default. The
`statistics-split` suite compared two and four independent min/max
accumulators against this schedule at 64 KiB and 1 MiB. PCM
throughput stayed within 1.5% across all three ARM64 runtimes.
Set `AS_SIMD_MAP_SPLIT_EXTREMA` to `2` or `4` and
`AS_SIMD_MAP_BUILD_DIR` to a separate directory per width when
building, timing, and reporting this suite.
[Two- and four-chain samples](extrema-results/arm64).

### Scheduling fused map and reduction loops

`AS_SIMD_MAP_REDUCTION_LOADS=end` uses one end-relative offset for the
inputs and output of a four-vector statistics group.
`AS_SIMD_MAP_REDUCTION_LOADS=staged-end` also issues each input stream's
loads in descending address order before the four maps. The forward
alias and span checks already required for fusion make these early
loads safe. Both schedules keep the stores, reductions, and batch
flushes in their original order, including the strict float sum.

The `carry` and `staged-carry` experiments compute the start and stop
byte offsets once per reduction batch. Each four-vector group advances
one offset by 64 bytes. At batch exit the transform restores the
remaining vector count that the outer reduction and tail already use.
Set `AS_SIMD_MAP_LOAD_CONTROL=staged-end` when building these
experiments to compare against the previous staged schedule.

ARM64 Wago selects staged loads for a saturated PCM mix with peak
and rail counts, a byte luma blend with sum and counts, and a
floating-point blend with sum and counts. Set
`AS_SIMD_MAP_REDUCTION_LOADS=0` for the previous schedule. V8 and
JavaScriptCore keep their existing schedules.

| Wago on M4 Max, 1 MiB | MiB/s | vs. previous fused build | vs. handwritten SIMD | vs. plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| PCM mix, peak, and rail count | 20,157 | 1.17× | 1.58× | 2.54× |
| Luma blend, sum, and count | 29,065 | 1.26× | 1.67× | 2.86× |
| Float blend, strict sum, and count | 22,139 | 1.08× | 1.83× | 3.08× |

Shared addressing alone gained 7–9% on Wago at 1 MiB. Staged loads
with shared addressing improved all three kernels at 64 KiB as
well. Both JavaScript engines stayed within 2% of their matched
controls across the two sizes. The shipped Wago build matches the
timed staged-load candidate byte for byte.
[Archived Wasm and raw timings](qualification-results/statistics-loads-arm64/arm64.tar.gz),
[hashes](qualification-results/statistics-loads-arm64/sha256.txt),
[staged-load results](qualification-results/statistics-loads-arm64/staged-end.jsonl).

The `statistics-loads` fixture builds the existing and experimental
schedules with the same reductions. It compares the output bytes and
statistics with the original separate-loop source, including overlap,
tails, traps, and live accumulators.

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  for schedule in end staged-end; do
    export AS_SIMD_MAP_LOAD_SCHEDULE="$schedule"
    export AS_SIMD_MAP_BUILD_DIR="build/map-statistics-loads-$schedule"
    for engine in v8 jsc wago; do
      sh corpora/map-fusion/build.sh "arm64-$engine" statistics-loads
    done
  done
'
root=build/map-statistics-loads-staged-end
atock -t bench -d 'as-simd: staged loads in fused statistics' -e 4m -- \
  env AS_SIMD_MAP_SUITE=statistics-loads AS_SIMD_MAP_BUILD_DIR="$root" \
  sh corpora/map-fusion/measure.sh arm64 build/twitter.min.json "$root/results" "$WAGO_RUNNER" 65536 1048576
AS_SIMD_MAP_BUILD_DIR="$root" node corpora/map-fusion/report.mjs build/twitter.min.json "$root/results"
```

#### Carrying the byte offset through the batch

Moving the block-to-byte shift out of the group kept the staged-load
build within 2.5% of the matched control across the three ARM64 runtimes
at 64 KiB and 1 MiB. These are the 1 MiB Wago results against the shipped
staged-load schedule.

| Workload | Carried offset with staged loads, MiB/s | Change |
| --- | ---: | ---: |
| PCM mix, peak, and rail count | 19,498 | −2.5% |
| Luma blend, sum, and count | 28,088 | 0.0% |
| Float blend, strict sum, and count | 23,813 | −0.9% |

With the carried offset and ordinary loads, Wago lost 10–13% on PCM,
11–12% on luma, and 2–4% on float across the two sizes. The experiments
remain opt-in. The default builds still match the previous binaries
byte for byte.
[Wasm and raw timings](qualification-results/statistics-carried-offsets-arm64/arm64.tar.gz),
[hashes](qualification-results/statistics-carried-offsets-arm64/sha256.txt),
[staged-carry results](qualification-results/statistics-carried-offsets-arm64/staged-carry.jsonl),
[carry results](qualification-results/statistics-carried-offsets-arm64/carry.jsonl).

Use `AS_SIMD_MAP_LOAD_SCHEDULE=staged-carry` or `carry` and
`AS_SIMD_MAP_LOAD_CONTROL=staged-end` in the build above. Set
`AS_SIMD_MAP_BUILD_DIR` to a separate directory for each schedule.

### Counting predicates with SIMD and packed integer arithmetic

The `statistics-mixed-counts` suite compares three counting
schedules for the fused luma map, sum, and threshold count.
`AS_SIMD_MAP_COUNT_SCHEDULE=simd` counts all four vectors in SIMD,
`mixed` alternates SIMD and packed integer counting, and `gp`
counts both words of every vector in integer registers. The map and
sum use SIMD in all three builds, and all three use 124-vector batches.
The packed byte counters receive at most two hits per vector, so each
lane holds at most 248 before the batch is reduced.

At 1 MiB on M4 Max, both packed alternatives lost against the
matched SIMD count. The rates are relative to the separate
all-SIMD control in each pair.

| Runtime | Alternating SIMD and GP | GP count for every vector |
| --- | ---: | ---: |
| V8 | 0.875× | 0.696× |
| JavaScriptCore | 0.955× | 0.670× |
| Wago | 0.651× | 0.438× |

The same ordering held at 64 KiB. In the Wago Wasm, the mixed luma
group contains two byte comparisons and four lane extracts. The
all-SIMD control contains four byte comparisons and zero lane
extracts in that group. The measurements compare whole schedules.
The shipped profile keeps the SIMD count.
[Wasm and both timing orders](qualification-results/statistics-mixed-counts-arm64/arm64.tar.gz),
[hashes](qualification-results/statistics-mixed-counts-arm64/sha256.txt),
[mixed results](qualification-results/statistics-mixed-counts-arm64/mixed.jsonl),
[GP results](qualification-results/statistics-mixed-counts-arm64/gp.jsonl).

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  for schedule in mixed gp; do
    export AS_SIMD_MAP_COUNT_CANDIDATE="$schedule"
    export AS_SIMD_MAP_BUILD_DIR="build/map-statistics-counts-$schedule"
    for engine in v8 jsc wago; do
      sh corpora/map-fusion/build.sh "arm64-$engine" statistics-mixed-counts
    done
  done
'
atock -t bench -d 'as-simd: mixed predicate counting' -e 4m -- sh -eu -c '
  export AS_SIMD_MAP_SUITE=statistics-mixed-counts
  for schedule in mixed gp; do
    export AS_SIMD_MAP_BUILD_DIR="build/map-statistics-counts-$schedule"
    out="$AS_SIMD_MAP_BUILD_DIR/results"
    sh corpora/map-fusion/measure.sh arm64 build/twitter.min.json "$out" "$1" 65536 1048576
    node corpora/map-fusion/report.mjs build/twitter.min.json "$out"
  done
' sh "$WAGO_RUNNER"
```

## Throughput

MiB/s of input at 64 KiB. Each result combines both module orders. The
same deterministic payload supplies bytes to each kernel.

| Host and engine | PCM adjustment and limit | Luma adjustment and threshold | Float gain and bias |
| --- | ---: | ---: | ---: |
| Ryzen V8 | 16,469 → 23,583 | 14,092 → 21,064 | 15,366 → 23,565 |
| Ryzen JavaScriptCore | 17,914 → 51,632 | 16,317 → 39,695 | 17,484 → 48,314 |
| Ryzen Wago | 12,732 → 28,882 | 11,627 → 23,355 | 12,552 → 26,970 |
| M4 V8 | 25,959 → 52,550 | 25,488 → 57,443 | 25,232 → 46,161 |
| M4 JavaScriptCore | 28,235 → 101,693 | 28,193 → 105,150 | 27,991 → 103,116 |
| M4 Wago | 16,704 → 31,304 | 16,773 → 31,308 | 16,824 → 31,526 |

Each arrow compares plain SIMD with automatic fusion. At 1 MiB, the
automatic build was 1.52–1.56× plain SIMD in Ryzen V8, 2.21–2.66× in
Ryzen JavaScriptCore, and 2.10–2.31× in Ryzen Wago. In the 64-byte V8
cases, the ARM64 float pipeline was 6% slower than the transform control.
The guard skipped fusion at that size.
[Ryzen V8](../results/x64-map-fusion-node-plain-forward-65536.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-fusion-bun-plain-forward-65536.jsonl),
[Ryzen Wago](../results/x64-map-fusion-wago-forward-65536.jsonl),
[M4 V8](../results/arm64-map-fusion-node-plain-forward-65536.jsonl),
[M4 JavaScriptCore](../results/arm64-map-fusion-bun-plain-forward-65536.jsonl),
[M4 Wago](../results/arm64-map-fusion-wago-forward-65536.jsonl).

Against the explicitly four-vector handwritten loop, automatic throughput
on Ryzen was 0.96–1.02× across the three engines and both large sizes.
On M4 at 64 KiB it was 1.00–1.01× on V8, 1.04–1.05× on JavaScriptCore,
and 1.02–1.04× on Wago. At 1 MiB on M4, JavaScriptCore PCM lost 6%
and gain plus bias gained 14%. [Ryzen V8](../results/x64-map-fusion-node-hand4-forward-65536.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-fusion-bun-hand4-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-map-fusion-wago4-forward-1048576.jsonl),
[M4 V8](../results/arm64-map-fusion-node-hand4-forward-65536.jsonl),
[M4 JavaScriptCore](../results/arm64-map-fusion-bun-hand4-forward-1048576.jsonl),
[M4 Wago](../results/arm64-map-fusion-wago4-forward-65536.jsonl).

## Reproduce

Use AssemblyScript 0.28.20, the pinned Twitter fixture from the
[corpus setup](../README.md#build-the-24-standalone-programs), and the
[Wago stream runner](../stream-order#reproduce) built at
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=x64
for engine in v8 jsc wago; do
  sh corpora/map-fusion/build.sh "$arch-$engine"
done
atock -t bench -d 'as-simd: pointwise map fusion' -e 10m -- \
  sh corpora/map-fusion/measure.sh "$arch" build/twitter.min.json \
    build/map-fusion/results "$WAGO_STREAM_RUNNER" 64 1024 65536 1048576
atock -t bench -d 'as-simd: handwritten four-vector maps' -e 10m -- \
  env AS_SIMD_MAP_HAND4=1 sh corpora/map-fusion/measure.sh "$arch" build/twitter.min.json \
    build/map-fusion/results "$WAGO_STREAM_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json build/map-fusion/results
```

Set `arch=arm64` on Apple Silicon. The reporter verifies the input and
module digests before calculating the rates from the raw samples.

For the chain suite, pass `chain` as the second argument to `build.sh`
and set `AS_SIMD_MAP_SUITE=chain` in both measurement commands. Use
`build/map-chain/results` as the results directory. The chain capture
also measures 4 MiB in both batches.

For the x64 float clamp comparison, use `clamp` as the second build
argument, `AS_SIMD_MAP_SUITE=clamp` in both measurement commands, and
`build/map-clamp/results` as the results directory. Add 4 MiB to both
batches. The fusion control uses `AS_SIMD_FLOAT_CLAMP=0`. The handwritten
module is an independent four-vector loop compiled without the transform.

Pass `reduction4` as the second build argument to compare plain SIMD,
the handwritten four-vector loop, the regular automatic fusion and the
automatic four-vector fusion. Set `AS_SIMD_MAP_SUITE=reduction4` for the
first measurement command and use `build/map-reduction4/results` as the
results directory. Run 64, 1024, 65536, 1048576 and 4194304 bytes in that
one batch.

Use `statistics` to compare separate passes, the handwritten four-vector
loop, automatic fusion of the vector statistic alone and automatic fusion
of both statistics. Use `statistics-packed` to compare the packed masks
against the generated loop that counts each vector separately. Pass either
name as the second build argument and as `AS_SIMD_MAP_SUITE` for one
measurement batch. The corresponding results directories are
`build/map-statistics/results` and `build/map-statistics-packed/results`.

Capture the Ryzen V8 instruction counts under the host lock with
`node corpora/alu-mix/native-instructions.mjs build/map-statistics/x64-v8/auto.wasm`.

## Channel conversion pipelines

The [channel fixtures](channel-chains.ts) turn camera BGRA into opaque
ARGB, convert stereo PCM to offset binary while changing byte and
channel order, and generate an inverse-alpha preview. Each ordinary
SIMD program writes the destination three times. The existing map
fusion pass already removes the intermediate stores and reloads on
checked spans.

The optimizer tracks each output byte's original source, the bits
to keep, and the bits to flip. `AS_SIMD_MAP_BYTE_PERMUTATIONS=1` uses
a two-input shuffle that can supply constant bytes directly.
`swizzle` uses a single-input swizzle with a constant bitwise
operation where needed. `shuffle` starts with an in-range fixed
shuffle and clears constant lanes before applying the final bits.
The compiler can turn the fixed shuffle back into a swizzle.
The original passes still handle spans that
could trap and overlap that could change a read.

The tests compare the plain, handwritten, fused, and composed builds.
A separate fixture checks partial masks, constant inputs to a shuffle,
live loop indices, overlapping spans, and writes before a trap.
Another check exercises both lowerings on 128 generated compositions,
with 256 byte input patterns per composition.

The single-input schedule is the ARM64 JavaScriptCore and Wago speed
default. Rates below are MiB/s of input at 1 MiB on M4 Max. Parentheses
give the ratio against the already-fused build.

| Operation | JavaScriptCore | Wago |
| --- | ---: | ---: |
| Camera to opaque ARGB | 55,304 (1.00×) | 41,304 (1.01×) |
| Stereo to offset binary | 57,558 (1.01×) | 41,682 (1.06×) |
| Inverse-alpha preview | 57,276 (1.00×) | 41,626 (1.07×) |

At 64 KiB, JavaScriptCore gained 34% on stereo and inverse alpha.
The 1 MiB builds reached **3.16–3.24× plain SIMD** across the two
engines. The two-input shuffle reduced the number of Wasm operations
but ran at only 0.49–0.67× the fused control on V8's two color maps
and 0.51–0.61× on Wago. V8 keeps its previous default. The
single-input experiment improved stereo and inverse alpha by 8–10%
at 64 KiB on V8 and was within 1.5% of the control at 1 MiB.
Set `AS_SIMD_MAP_BYTE_PERMUTATIONS=0` to isolate the composition rule.
[Both sets of timing receipts and summaries](qualification-results/channel-chains-arm64.tar.gz)

```sh
export AS_SIMD_MAP_SUITE=channel-chain
runner=build/map-channel-chain/runner
out=build/map-channel-chain/results
atock -t build -- npm run build:transform
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
atock -t test -- sh -eu -c '
  node corpora/map-fusion/check-byte-map-chains.mjs
  for candidate in 1 swizzle; do
    export AS_SIMD_MAP_BYTE_CANDIDATE="$candidate"
    export AS_SIMD_MAP_BUILD_DIR=build/map-channel-chain
    if [ "$candidate" = swizzle ]; then export AS_SIMD_MAP_BUILD_DIR=build/map-channel-swizzle; fi
    for engine in v8 jsc wago; do
      sh corpora/map-fusion/build.sh "arm64-$engine" channel-chain
    done
  done
'
atock -t bench -d 'as-simd: native channel conversion pipelines' -e 4m -- sh corpora/map-fusion/measure.sh arm64 build/twitter.min.json "$out" "$runner/wago" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json "$out"
```

Set `AS_SIMD_MAP_BUILD_DIR=build/map-channel-swizzle` and
`out="$AS_SIMD_MAP_BUILD_DIR/results"` for the single-input capture.
To replay either archived capture, pass its extracted results
directory to the same reporter.

### Packed channel pipelines without SIMD

`AS_SIMD_WORD_BYTE_MAP_CHAIN=2|4|8` composes successive indexed maps
over the same destination in a SIMD-free speed build. Each output word
uses the original input directly. The packed route can reverse two
32-bit channels, replicate a byte in each channel, or group shifted
fields across both input words. Literal shuffles can use either the
lane-specific namespaces or `v128.shuffle<T>`, including a vector
temporary referenced by both inputs. The same pass accepts parameterized
block ranges and byte cursors with a stride of 16. Potential overlap and
traps use one packed loop per original pass, in the original order.
Byte bounds that can wrap the cursor use packed passes with the original
cursor and bound. The ordered
path checks the high word before changing any byte of a failing
vector store. Shared-memory builds retain the original code.

The `word-channel-chain` suite uses the same source as the native suite.
It compares plain SIMD, a [handwritten packed loop](channel-chains-word-hand.ts),
the previous SIMD-free path, and the generated packed loop. The build
validates the SIMD-free modules and checks disjoint, overlapping, and
trapping calls against the native build.

The ARM64 V8, JavaScriptCore, and Wago speed profiles select four
vectors per group. At 1 MiB on M4 Max, rates below are MiB/s of input.
Each row shows the automatic throughput and its ratios to plain SIMD,
the handwritten packed loop, and the previous SIMD-free transform.

| Runtime | Operation | MiB/s | vs. plain SIMD | vs. handwritten SWAR | vs. previous SWAR |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Camera to opaque ARGB | 16,418 | 1.35× | 1.27× | 13.12× |
| V8 | Stereo to offset binary | 16,495 | 1.34× | 1.30× | 12.91× |
| V8 | Inverse-alpha preview | 26,544 | 1.86× | 1.16× | 18.09× |
| JavaScriptCore | Camera to opaque ARGB | 15,563 | 0.87× | 1.33× | 11.11× |
| JavaScriptCore | Stereo to offset binary | 17,311 | 0.95× | 1.47× | 12.42× |
| JavaScriptCore | Inverse-alpha preview | 28,812 | 1.57× | 1.26× | 3.13× |
| Wago | Camera to opaque ARGB | 10,374 | 0.81× | 1.47× | 32.29× |
| Wago | Stereo to offset binary | 10,556 | 0.86× | 1.54× | 33.37× |
| Wago | Inverse-alpha preview | 17,906 | 1.45× | 1.85× | 29.02× |

Eight vectors improved the 64 KiB V8 inverse-alpha rate by 8%.
At 1 MiB, all three runtimes stayed within 4% of the four-vector
throughput. The four-vector module is about 1.9 KiB smaller.
Set `AS_SIMD_WORD_BYTE_MAP_CHAIN=0` to disable the pass.
[Raw timings, Wasm binaries, and both summaries](qualification-results/word-channel-chains-arm64.tar.gz).

```sh
export AS_SIMD_MAP_SUITE=word-channel-chain
export AS_SIMD_MAP_WORD_CHANNEL_WIDTH=4
runner=build/map-channel-chain/runner
out=build/map-word-channel-chain/results
atock -t build -- npm run build:transform
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
atock -t test -- sh -ec '
  for engine in v8 jsc wago; do
    sh corpora/map-fusion/build.sh "arm64-$engine" word-channel-chain
  done
'
atock -t bench -d 'as-simd: packed channel pipelines' -e 10m -- sh corpora/map-fusion/measure.sh arm64 build/twitter.min.json "$out" "$runner/wago" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json "$out"
```

For the eight-vector capture, set `AS_SIMD_MAP_WORD_CHANNEL_WIDTH=8`
and use a separate `AS_SIMD_MAP_BUILD_DIR`. Set
`AS_SIMD_WORD_REPLICATE_MASK=0` when rebuilding either archived
ARM64 capture from a checkout that includes the [coefficient fold](#folding-the-mask-into-the-swar-multiplier).
To replay the archived
four-vector results, extract the archive, point `AS_SIMD_MAP_BUILD_DIR`
at its `4` directory, and pass `4/results` to the reporter.

### Ryzen 9 5950X

The x64 speed profiles select four vectors for SWAR. For native SIMD,
V8 and JavaScriptCore select the swizzle schedule, and Wago selects the
fixed-shuffle schedule. The table gives input MiB/s at 1 MiB. The
native ratio compares with the existing fused-SIMD implementation.
The SWAR ratio compares with the handwritten packed loop.

| Runtime | Operation | Native MiB/s | vs. prior fused SIMD | SWAR MiB/s | vs. handwritten SWAR |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Camera to opaque ARGB | 32,142 | 0.99× | 8,343 | 1.32× |
| V8 | Stereo to offset binary | 32,025 | 1.33× | 8,232 | 1.32× |
| V8 | Inverse-alpha preview | 33,189 | 1.02× | 13,416 | 1.15× |
| JavaScriptCore | Camera to opaque ARGB | 49,972 | 1.01× | 7,435 | 1.22× |
| JavaScriptCore | Stereo to offset binary | 50,861 | 1.09× | 8,474 | 1.43× |
| JavaScriptCore | Inverse-alpha preview | 52,936 | 1.11× | 13,685 | 1.25× |
| Wago | Camera to opaque ARGB | 29,358 | 1.00× | 5,202 | 1.17× |
| Wago | Stereo to offset binary | 30,612 | 1.35× | 5,314 | 1.23× |
| Wago | Inverse-alpha preview | 27,758 | 1.11× | 9,025 | 1.24× |

The selected native builds reached 2.81–4.55× plain SIMD at this
size. The selected SWAR builds reached 0.77–1.52× plain SIMD and
173–402× the previous SIMD-free transform, which repeatedly
materialized vector values on these chains. Two-input native
shuffles fell to 0.33–0.36× prior fused SIMD for V8 camera and inverse
alpha. In Wago the fixed-shuffle variant kept camera near parity in
both measurement orders and improved stereo by 33–38% at 1 MiB.
Eight-vector SWAR batches improved some cases, including Wago stereo,
at the cost of a larger module and lower 64 KiB Wago camera throughput.

[All six candidates, raw timings, module binaries, and host metadata](qualification-results/channel-chains-ryzen.tar.gz).
Reproduce with the commands above on x64, using `x64-$engine` for the
build profiles and `x64` for measurement. For the native comparisons
use the `channel-chain` suite and set `AS_SIMD_MAP_BYTE_CANDIDATE` to
`1`, `swizzle`, or `shuffle`. For SWAR, use the `word-channel-chain`
suite and set `AS_SIMD_MAP_WORD_CHANNEL_WIDTH` to `2`, `4`, or `8`.
Replay any candidate by setting `AS_SIMD_MAP_BUILD_DIR` to its extracted
directory and passing that directory's `results` subdirectory to
`report.mjs`.

### SIMD and GP byte replication

The inverse-alpha preview selects one input byte per 32-bit pixel.
The packed implementation can populate the three color bytes with
one multiplication per 64-bit word. Both pixels fit in independent
32-bit fields of the product. A final XOR inverts the copied bits
and supplies opaque alpha.

The four-vector control uses only SIMD in the group. The mixed build
alternates SIMD and packed integer blocks. The GP build lowers each
block in the group to two word operations. All three use the same
span and overlap checks and the same SIMD remainder. The build
checks the number of vector and word stores in each emitted group.

At 1 MiB on M4 Max the mixed and all-GP groups lost to their matched
SIMD controls. Each cell gives MiB/s of input followed by the ratio to
that control. The same ordering held at 64 KiB.

| Engine | Mixed | All-GP group |
| --- | ---: | ---: |
| V8 | 42,331 (0.89×) | 33,398 (0.70×) |
| JavaScriptCore | 44,064 (0.86×) | 37,219 (0.60×) |
| Wago | 25,488 (0.72×) | 18,919 (0.52×) |

In the mixed group's Wasm, two vector stores and four word stores
replace the control's four vector stores. These throughput measurements
do not resolve whether individual SIMD and GP instructions issued in
the same cycle. The native profiles retain their existing schedules.
[Wasm, timing samples, and summaries](qualification-results/channel-replication-alu-arm64.tar.gz).

```sh
atock -t build -- npm run build:transform
atock -t test -- node corpora/map-fusion/check-byte-map-chains.mjs
schedule=mixed4
export AS_SIMD_MAP_SUITE=channel-chain
export AS_SIMD_MAP_BUILD_DIR="build/map-channel-alu-$schedule"
atock -t test -- sh -eu -c '
  for engine in v8 jsc wago; do
    AS_SIMD_MAP_CHANNEL_BATCH="$1" sh corpora/map-fusion/build.sh "arm64-$engine" channel-chain
  done
' sh "$schedule"
out="$AS_SIMD_MAP_BUILD_DIR/results"
atock -t bench -d 'as-simd: packed byte replication' -e 5m -- \
  sh corpora/map-fusion/measure.sh arm64 build/twitter.min.json "$out" "$WAGO_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json "$out"
```

Set `schedule=gp4` for the all-GP group.

#### Folding the mask into the SWAR multiplier

When both 32-bit pixels keep the same whole-byte lanes, the multiplier
can populate just those lanes. For inverse alpha the coefficient changes
from `0x01010101` to `0x010101`, which lets the compiler drop the AND
that previously cleared the alpha byte after replication.

The measured ARM64 speed profiles enable this fold in SIMD-free builds.
At 1 MiB on M4 Max, paired throughput in MiB/s of input was:

| Engine | Prior SWAR | Packed coefficient | vs. prior SWAR | vs. plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 25,872 | 29,027 | 1.13× | 1.94× |
| JavaScriptCore | 27,979 | 32,318 | 1.15× | 1.80× |
| Wago | 17,639 | 19,119 | 1.08× | 1.53× |

The 64 KiB gains were 14%, 16%, and 8%, respectively. Camera and
stereo stayed within 3% across both sizes. The timed control matches
the previous four-vector default byte for byte.
[Wasm, timing samples, and summary](qualification-results/channel-replication-swar-arm64.tar.gz).

Use the packed channel build commands above with
`AS_SIMD_MAP_WORD_REPLICATION=1` and `AS_SIMD_MAP_SUITE=word-channel-chain`
to pair the coefficient fold with its four-vector SWAR control.
Set `AS_SIMD_WORD_REPLICATE_MASK=0` to disable the fold.

#### Portable and AMD64 defaults

The portable speed build now enables the four-vector packed map and
coefficient fold with both `AS_SIMD_TARGET` and `AS_SIMD_ENGINE` unset.
The same portable Wasm binaries ran on both hosts and all three engines.
At 1 MiB, the inverse-alpha preview produced these results:

| Host | Runtime | MiB/s | vs. plain SIMD | vs. handwritten SWAR | vs. previous portable SWAR |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 29,419 | 2.06× | 1.29× | 462× |
| M4 Max | JavaScriptCore | 32,252 | 1.81× | 1.49× | 425× |
| M4 Max | Wago | 18,129 | 1.45× | 2.03× | 370× |
| Ryzen 9 5950X | V8 | 14,439 | 1.56× | 1.12× | 344× |
| Ryzen 9 5950X | JavaScriptCore | 14,559 | 1.34× | 1.78× | 451× |
| Ryzen 9 5950X | Wago | 8,814 | 1.17× | 1.26× | 272× |

The old portable path allocated temporary vectors in these maps.
Across the three workloads, both sizes, and both hosts, the portable
build beat handwritten SWAR in the paired comparisons. Plain SIMD
still leads on camera and stereo in JavaScriptCore and Wago.

The targeted AMD64 speed profiles also enable the coefficient fold.
Compared with the archived AMD64 four-vector default, inverse-alpha
throughput at 1 MiB rose to **12,919 MiB/s on V8 (1.04×)**,
**15,925 MiB/s on JavaScriptCore (1.10×)**, and **8,686 MiB/s on
Wago (1.33×)**. The Wago gain ranged from 16% to 54% between the two
process orders, and the 64 KiB Wago comparison was within 1% of parity.
The camera and stereo comparisons ranged from 0.95× to 1.01× on Ryzen.

Use `AS_SIMD_MAP_PORTABLE_WORD_CHANNEL=1` with the
`word-channel-chain` suite to reproduce the portable pair. For the
targeted AMD64 coefficient comparison use `x64-$engine` build profiles
and set `AS_SIMD_MAP_WORD_REPLICATION=1`. The archives include Wasm,
raw timings, and validated summaries.
[Portable Apple Silicon](qualification-results/channel-portable-arm64.tar.gz) ·
[Portable and tuned AMD64](qualification-results/channel-portable-ryzen.tar.gz)
