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

## Packed channel permutations

The [channel fixtures](channel-streams.ts) cover swapping red and blue
in RGBA pixels, moving alpha from the first byte to the last, and
separating the two channels within four stereo byte frames at a time.
Each output word reads only its corresponding input word. The
transform checks that property before using the grouped word loop.

`AS_SIMD_WORD_PERMUTE_STREAM=4` or `8` chooses the group width. The
optimizer compares shifts and masks with masked rotations and can
exchange disjoint byte pairs using one shared mask. It also reuses
the packed gather for stereo separation. `8-shifts` uses the same
eight-vector group with ordinary shifts and masks. The handwritten
SWAR build computes the same maps independently.

At 1 MiB on M4 Max, the selected schedules improved in both run
orders on all three engines. Rates are MiB/s of input. The ratios
compare with the previous SIMD-free optimizer.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Swap red and blue | 29,540 (1.37×) | 31,605 (1.38×) | 19,211 (1.24×) |
| Move alpha to the end | 35,701 (1.44×) | 38,702 (1.76×) | 21,506 (1.23×) |
| Separate stereo bytes | 12,835 (1.20×) | 13,210 (1.16×) | 9,441 (1.11×) |

The selected schedules reached 1.04–2.11× handwritten SWAR across
these 1 MiB comparisons. V8's alpha relocation also reached 1.18×
plain SIMD in its direct comparison. The other selected builds reached
22–94% of plain SIMD. The eight-vector shift-and-mask control
improved alpha relocation similarly. Stereo benefited more from the
packed gather. Red/blue exchange performed better in four-vector
groups than in eight-vector groups.

At this capture, the ARM64 speed profiles selected four vectors for
two-channel swaps within 32-bit records and eight for 32-bit rotations
and the measured stereo separation pattern. Other in-word permutations
were opt-in; the later cost-based rule is described below.
Set `AS_SIMD_WORD_PERMUTE_STREAM=0` to disable the rule. The tests
check both emitted plans for every permutation of eight bytes and
compare generated Wasm against SIMD for overlapping spans, tails,
and bytes written before traps.
[Raw receipts and verified summaries](channel-streams-arm64.tar.gz)

```sh
export AS_SIMD_UNARY_KIND=permutation
input=build/twitter.min.json
runner=build/swar-permutation/runner
atock -t build -- npm run build:transform
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
atock -t test -- sh -eu -c '
  node corpora/byte-permutations/check-word-plans.mjs
  for width in 4 8 8-shifts; do
    AS_SIMD_WORD_UNARY_WIDTH="$width" AS_SIMD_UNARY_MODULES="build/swar-permutation-$width" sh corpora/cohort/word-unary.sh arm64 build
  done
  AS_SIMD_UNARY_MODULES=build/swar-permutation-selected sh corpora/cohort/word-unary.sh arm64 verify-permutation
  node corpora/byte-permutations/check-channel-default.mjs build/swar-permutation-selected/arm64 build/swar-permutation-4/arm64 build/swar-permutation-8/arm64
'
atock -t bench -d 'as-simd: packed color and stereo permutations' -e 4m -- sh -eu -c '
  for width in 4 8 8-shifts; do
    export AS_SIMD_UNARY_MODULES="build/swar-permutation-$width" AS_SIMD_BUFFER_PHASE=0
    sh corpora/cohort/word-unary.sh arm64 measure "$1" "$2"
  done
' sh "$input" "$runner/wago"
for width in 4 8 8-shifts; do
  export AS_SIMD_UNARY_MODULES="build/swar-permutation-$width" AS_SIMD_BUFFER_PHASE=0
  node corpora/stream-cursors/report-tiles.mjs "$input" "$AS_SIMD_UNARY_MODULES/results/arm64"
done
```

### Ryzen 9 5950X

The same corpus ran on the AMD64 remote under atock with Node 26.4.0,
Bun 1.4.0, and Wago `227dfd64`. The table reports rates in MiB/s
at 1 MiB. Parentheses give the gain over the matched SIMD-free build.
Every selected schedule gained in both module orders at both sizes.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Swap red and blue | 13,028 (1.14×) | 11,972 (1.09×) | 10,431 (1.22×) |
| Move alpha to the end | 15,901 (1.12×) | 14,233 (1.12×) | 11,923 (1.19×) |
| Separate stereo bytes | Previous schedule | Previous schedule | 5,395 (1.05×) |

The AMD64 profiles select `4-serial` for two-channel swaps. It keeps
four vectors per iteration and stores each packed word immediately.
For 32-bit rotations, V8 selects `8`, JavaScriptCore selects
`8-shifts`, and Wago selects `4-serial`. Wago also selects `4`
for the stereo pattern. The selected builds achieved 1.17–1.77×
handwritten SWAR and 0.27–0.76× plain SIMD at 1 MiB.

The matcher accepts typed shuffles such as `i16x8.shuffle` and
`v128.shuffle<u16>` when the underlying byte permutation meets the
same word-local proof. Its indexed loop matching also works on AMD64.
The typed fixtures cover integer and floating-point lanes and check
output and trap behavior against native SIMD.

For an AMD64 capture, use `x64` in the build and measure commands
above and include `4-serial` in the width list. To verify the AMD64
defaults and replay this capture against the rebuilt binaries:

```sh
atock -t test -- sh -eu -c '
  AS_SIMD_UNARY_MODULES=build/swar-permutation-selected sh corpora/cohort/word-unary.sh x64 verify-permutation
  node corpora/byte-permutations/check-channel-default.mjs build/swar-permutation-selected/x64 build/swar-permutation-4/x64 build/swar-permutation-8/x64 build/swar-permutation-4-serial/x64 build/swar-permutation-8-shifts/x64
  AS_SIMD_UNARY_MODULES=build/swar-permutation-typed sh corpora/cohort/word-unary.sh x64 check-permutation-lanes
'
out=build/ryzen-channel-streams/replay
mkdir -p "$out"
tar -xzf corpora/byte-permutations/channel-streams-ryzen.tar.gz -C "$out"
for width in 4 8 8-shifts 4-serial; do
  export AS_SIMD_UNARY_MODULES="build/swar-permutation-$width" AS_SIMD_BUFFER_PHASE=0
  node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results/$width"
done
```

[Ryzen receipts, host snapshot, and verified summaries](channel-streams-ryzen.tar.gz)

## General word-local byte permutations

The SIMD-free default now groups two structural classes beyond the previously
selected channel layouts: any permutation repeated within four-byte records,
and any single byte-pair exchange repeated within each 64-bit word. The
planner requires identical maps in both 64-bit words and a bounded scalar
move cost. It leaves identity, cheap rotations, and byte reversals to their
existing lowerings. In that capture, the additional default applied to V8 and
JavaScriptCore; the Wago builds retained their previous schedule.

The sweep builds all 24 permutations of four bytes and all 28 choices of a
byte pair within one word. It compares the previous committed optimizer
(`f2f79e19`) with `000b9498` using the same AssemblyScript 0.28.21 source,
1 MiB input, 4 MiB per round, nine paired samples, and both module orders.
Entries are geometric throughput gains over the 24 or 28 programs. The
pixel set includes identity and maps already handled by the prior optimizer.

| Host | Map class | V8 | JavaScriptCore |
| --- | --- | ---: | ---: |
| M4 Max | 24 pixel permutations | 1.099× | 1.100× |
| M4 Max | 28 word byte swaps | 1.410× | 1.398× |
| Ryzen 9 5950X | 24 pixel permutations | 1.149× | 1.085× |
| Ryzen 9 5950X | 28 word byte swaps | 1.440× | 1.423× |

Every word swap improved in these paired runs; the lowest gain was 1.23×
across the four host/runtime combinations. Both sweep classes passed exact
output, tail, unaligned, overlap, trap-prefix, and SIMD-free feature checks
on both target profiles. Wago-targeted sweep modules are byte identical to
the previous optimizer on both profiles. All nine ARM64 24-program deployment
module hashes also remain identical to the prior capture. These are gains
over the previous SIMD-free optimizer, not stock native SIMD. The ARM64 host
snapshot records a concurrently active virtual machine; the Ryzen capture
used Node 26.4.0 and Bun 1.4.5, while the M4 Max used Node 26.4.0 and Bun
1.4.0. [Manifests and raw paired samples](results/general-permutations-000b9498).

Recover the pinned Twitter payload from the [24-program cohort](../cohort/README.md),
then reproduce the builds and a local measurement with:

```sh
atock -t build -- npm run build:transform
arch=arm64
atock -t test -- node corpora/byte-permutations/build-permutation-sweep.mjs "$arch" pixel
atock -t test -- node corpora/byte-permutations/build-permutation-sweep.mjs "$arch" word-swaps
atock -t test -- sh corpora/byte-permutations/build-previous-sweeps.sh "$arch"
atock -t bench -d 'as-simd: byte permutation sweep' -e 5m -- sh -ec '
  sh corpora/byte-permutations/measure-sweeps.sh "$1" v8 node build/twitter.min.json "build/permutation-prior/$1" previous
  sh corpora/byte-permutations/measure-sweeps.sh "$1" jsc bun build/twitter.min.json "build/permutation-prior/$1" previous
' sh "$arch"
node corpora/byte-permutations/report-sweeps.mjs "build/permutation-prior/$arch"
```

The `x64` builds run in the same way; transfer the built Wasm modules, payload,
measurement script, and `corpora/applications/run.mjs` plus
`corpora/host-snapshot.mjs` to the AMD64 host before measuring there under
`atock --on remote`. The archived manifests verify the exact modules used.

## General 64-bit word-local shuffles

The first cost-based SIMD-free rule grouped byte permutations confined to
each 64-bit word when the two words used the same map and the scalar move plan
had enough work to amortize grouping. The minimum move cost is 7 for V8,
JavaScriptCore, and AMD64 Wago, and 13 for ARM64 Wago. Byte reversals keep
their existing packed lowering. The decision uses only the map, target, and
engine profile; it does not recognize application names or specific kernels.

The [cost sweep](build-cost-sweep.mjs) deterministically samples 127 maps
across 13 move-cost buckets after excluding the previously selected four-byte
records and pair swaps. Both emitted word plans were checked over all 40,320
eight-byte permutations. Every sampled module was checked against native SIMD
for exact outputs, unaligned spans, overlaps, and trap prefixes on both
targets, with strict SIMD-free validation for the transformed variants.
For selected maps, the default function body matches the measured grouped
trial. The table gives geometric throughput ratios at 1 MiB, combining nine
paired samples in each module order. `control` disables grouping and `plain`
uses stock native SIMD. The value in parentheses is the lowest individual
map ratio in that group.

| Host | Runtime | Trial / control, cost 7–11 | Trial / control, cost 13–23 | Trial / native SIMD, cost 13–23 |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.379× (1.143×) | 60.114× (43.815×) | 0.459× |
| M4 Max | JavaScriptCore | 1.289× (1.171×) | 58.080× (40.751×) | 0.257× |
| M4 Max | Wago | 1.094× (0.895×) | 57.951× (44.411×) | 0.424× |
| Ryzen 9 5950X | V8 | 1.514× (1.092×) | 55.092× (34.448×) | 0.324× |
| Ryzen 9 5950X | JavaScriptCore | 1.247× (1.001×) | 58.965× (37.346×) | 0.212× |
| Ryzen 9 5950X | Wago | 1.363× (1.148×) | 65.455× (45.778×) | 0.469× |

ARM64 Wago retains the prior default at costs 7–11 because several sampled
maps regressed; the table shows the forced trial at these costs. Cost 5 is
also excluded from the new default. For costs 13–23, the control allocates a
boxed vector on every iteration, which explains the large SIMD-free gain.
These shuffles remain slower than stock native SIMD in aggregate; the sweep
does not establish the 1.5× native-SIMD goal.

[Pinned maps, module hashes, and raw V8, JavaScriptCore, and Wago samples](results/word-cost-sweep)
are archived with a manifest. Rebuild and recheck the modules with:

```sh
atock -t test -- npm run test:permutations
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh build/word-cost-sweep/wago-runner corpora/stream-order/wago.go
atock -t bench -d 'as-simd: word shuffle cost sweep' -e 10m -- \
  sh corpora/byte-permutations/measure-cost-sweep.sh arm64 \
    build/twitter.min.json build/word-cost-sweep/wago-runner/wago
node corpora/byte-permutations/report-cost-sweep.mjs arm64
```

Use `x64` on the AMD64 host with the built modules and runner staged there;
run its measurement through `atock --on remote`. The report reads the
archived captures after extracting `samples.tar.gz` in
`build/word-cost-sweep/<arch>`. The Wago runner uses
`corpora/stream-order/wago.go` at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`; use
`AS_SIMD_STREAM_SWEEP_BYTES=1048576` and `AS_SIMD_COHORT_ROUND_BYTES=4194304`
with suite `word-cost-sweep`. The input is the pinned Twitter payload from
the 24-program cohort. Run `archive-cost-sweep.mjs` after collecting both
architectures to verify the receipt hashes and write the compact archive.

## Different maps in the two words

The grouped loop also accepts two different byte permutations when each stays
within its own 64-bit word. Its profitability check uses the cheaper of the
two scalar move plans. The loop already generates a separate expression for
each word, so this extends the default selection without adding a new
lowering or application-specific pattern.

The asymmetric fixture samples 32 pairs from eight move-cost buckets. Both
word plans are checked over all 40,320 eight-byte permutations by the common
planner test. For every sampled pair and all three engine profiles on both
targets, the build checks exact output, overlaps, trap prefixes, and strict
SIMD-free validation. The selected default bodies equal the explicit grouped
trial bodies. The table reports 1 MiB paired throughput ratios, combining
nine samples in each module order. The control is the previous SIMD-free
fallback; plain is stock native SIMD.

| Host | Runtime | Trial / control, cost 7–11 | Trial / control, cost 13–23 | Trial / native SIMD, cost 13–23 |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.430× | 65.675× | 0.494× |
| M4 Max | JavaScriptCore | 1.311× | 63.966× | 0.285× |
| M4 Max | Wago | 1.120× | 62.100× | 0.452× |
| Ryzen 9 5950X | V8 | 1.375× | 50.844× | 0.345× |
| Ryzen 9 5950X | JavaScriptCore | 1.171× | 68.481× | 0.227× |
| Ryzen 9 5950X | Wago | 1.376× | 65.457× | 0.474× |

ARM64 Wago does not select the cost 7–11 maps; its forced trial included one
0.983× control case. AMD64 JavaScriptCore selected one map at 0.995× control,
which is inconclusive at this precision. All other selected samples exceeded
control in these runs. The high-cost fallback allocates a vector per
iteration, so those ratios should not be read as gains over native SIMD.
[Map lists, module hashes, and raw paired samples](results/word-asymmetric-sweep)
are archived for both hosts.

```sh
atock -t test -- npm run test:permutations
atock -t bench -d 'as-simd: asymmetric word shuffles' -e 10m -- \
  sh corpora/byte-permutations/measure-cost-sweep.sh arm64 \
    build/twitter.min.json build/word-asymmetric-sweep/wago-runner/wago \
    word-asymmetric-sweep
node corpora/byte-permutations/report-cost-sweep.mjs arm64 \
  build/word-asymmetric-sweep/arm64
```

Build the Wago runner as in the previous section. Use the `x64` build and
measurement on AMD64 under `atock --on remote`. After collecting both hosts,
`node corpora/byte-permutations/archive-cost-sweep.mjs word-asymmetric-sweep`
checks their receipt hashes and writes the archive.
