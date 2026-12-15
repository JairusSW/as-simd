# Grouped copy and Adler-32

The transform recognizes a vector copy followed by a chunked Adler-32
checksum over the same bytes. It can copy and checksum in one traversal
when the complete input and output spans are valid and disjoint. The
original loops handle overlap, possible traps, and address wrap.

Each group computes a byte sum and a position-weighted sum. A SIMD slice
uses the loaded vector for both its store and its checksum. A GP slice
uses the same two 64-bit words for its stores and packed arithmetic.
The mixed schedules keep independent totals in each register class
throughout the loop and combine them at the end. The group weights
preserve the original position of every byte within the checksum.

The experiments compare the previous fused encoder with two or four
SIMD slices (`vec2`, `vec4`), one GP slice in a two- or four-slice
group (`mix2`, `mix4`), and two GP slices (`gp2`). They run the
complete zlib stored-block encoder, including headers and the trailer.
The handwritten comparison includes the original one-vector fused
loop and an explicit two-slice mixed loop.

## Throughput

Complete encoder throughput in MiB/s at 1 MiB. Each rate combines
medians from opposite module orders. For the JS engines, the previous
transform column comes from the paired comparison with the selected
schedule. The plain and handwritten columns have their own pairs.

| Host and engine | Plain AssemblyScript | Handwritten fused SIMD | Previous transform | Automatic schedule | Automatic |
| --- | ---: | ---: | ---: | --- | ---: |
| Ryzen V8 | 3,302 | 9,986 | 10,253 | Two SIMD slices | 13,497 |
| Ryzen JavaScriptCore | 3,662 | 12,360 | 12,274 | Two SIMD slices | 13,218 |
| Ryzen Wago | 2,056 | 8,777 | 8,853 | Four SIMD slices | 10,350 |
| M4 V8 | 3,130 | 13,823 | 14,165 | Three SIMD, one GP | 17,855 |
| M4 JavaScriptCore | 3,268 | 17,351 | 17,444 | Three SIMD, one GP | 24,252 |
| M4 Wago | 2,769 | 12,857 | 13,712 | Two SIMD slices | 14,324 |

On M4 JavaScriptCore, the automatic two-slice mixed schedule reached
22,875 MiB/s against 18,371 MiB/s for the handwritten mixed implementation.
The four-slice mixed schedule also gained about 13% over the previous
transform on Ryzen V8. Two SIMD slices were faster there. The GP-only
schedule required shorter-lived accumulators for the pinned ARM64 Wago
compiler. [Archived measurements](schedule-results).

The portable profile selects two SIMD slices. With a matching native
deployment hint, ARM64 V8 and JavaScriptCore select the four-slice mixed
schedule and x64 Wago selects four SIMD slices.

### Share byte-pair sums in the SIMD slices

For two consecutive bytes with weights `k` and `k - 1`, the weighted
sum is `(k - 1) × (a + b) + a`. The compiler uses the same pair sum
for the ordinary checksum and the weighted one. This removes one
halfword dot product per SIMD slice. The GP slice still processes its
own bytes alongside the SIMD slices.

Complete zlib encoder throughput on M4 Max in MiB/s of input. Each
comparison combines median times from both module orders.

| Engine | 64 KiB, prior → paired weights | 1 MiB, prior → paired weights |
| --- | ---: | ---: |
| V8 | 17,746 → 21,268 (+20%) | 17,505 → 20,739 (+18%) |
| JavaScriptCore | 23,668 → 30,240 (+28%) | 23,418 → 30,011 (+28%) |
| Wago | 13,796 → 14,159 (+3%) | 14,297 → 14,643 (+2%) |

ARM64 V8 and JavaScriptCore now emit the measured paired weights by
default. Wago keeps its existing schedule. The M4 ran on AC power with
VM and indexing activity visible in the samples. The build verified
both architectures against an independent inflater and checked overlap
and writes before traps. [Raw samples](pair-weight-results/arm64).

```sh
npm run build:transform
arch=arm64
out=build/adler-pair-weights/results/$arch
sh corpora/zlib/build-pair-weights.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Adler byte-pair weights' -- \
  env AS_SIMD_HALFWORD_SUITE=adler-pair-weights sh corpora/dot/measure-halfword.sh \
  "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Set `AS_SIMD_ADLER_PAIR_WEIGHTS=0` to restore the original weights or
`1` to try the pair sum on another target. A selected Relaxed SIMD byte
dot schedule still takes precedence.

### Adler-32 without a copy

The same grouping applies to the ordinary byte loop that computes
Adler-32 without copying data. The fixture reduces both running sums
every 5,552 bytes. Its independent reference uses the checksum from
Node zlib's stream trailer, including at chunk boundaries.

MiB/s at 1 MiB on M4 Max. Each JavaScript comparison ran in both
process orders against the same prior transform. Wago ran all four
variants in both orders.

| Engine | Conventional SIMD | Handwritten paired SIMD | Prior transform | Grouped by as-simd |
| --- | ---: | ---: | ---: | ---: |
| V8 | 14,424 | 20,542 | 14,656 | **22,961** |
| JavaScriptCore | 17,015 | 21,979 | 17,387 | **30,877** |
| Wago | 13,100 | 16,384 | 15,265 | **16,504** |

The ARM64 V8 and JavaScriptCore `-O3` profiles select the measured
schedule for matching loops in functions without memory writes. It
reached 1.59× and 1.81× conventional SIMD in those engines. The M4
snapshots recorded an active background VM. The scan also passed an
end-of-memory trap check. [Raw samples](scan-results/arm64).

Use `sh corpora/zlib/build-pair-weights.sh "$arch" adler-scan` with the
reproduction commands above. Set `AS_SIMD_HALFWORD_SUITE=adler-scan`
and the corresponding output directory when measuring. Use
`AS_SIMD_ADLER_SCAN_GROUPS=0` to disable grouping, or `1` to test it
on another profile.

### Keep the weighted terms in halfwords through the group

`AS_SIMD_ADLER_NARROW_REDUCTIONS=1` keeps SIMD byte-pair sums and
weighted terms in unsigned 16-bit lanes until the end of a safe slice
batch. For each lane the transform bounds the largest weighted term
from the original byte positions. It starts a new batch before an
addition could carry out of that lane. The ordinary sums need one
widening step for all SIMD slices in the group.
The setting applies to the strict SIMD path with paired weights. On
profiles that use the older weights, select `AS_SIMD_ADLER_PAIR_WEIGHTS=1`
to try it.

In the 64-byte mixed loop this reduces the widening pairwise sums from
six to two. Three halfword multiplies take the place of three widening
dot products. The GP slice keeps the same two word loads and arithmetic,
and the encoder reuses each load for the copy. The four-vector build
uses three widening pairwise sums instead of eight because its weighted
terms need two batches. Both builds retain the previous 32-bit running
accumulators, checksum chunking, and tail handling.

At 1 MiB on M4 Max, the new ARM64 defaults produced these input rates.
Parentheses show the paired speedup against the same SIMD/GP layout
with the previous widening. Wago also reached 1.33× its old default on
both the encoder and read-only checksum.

| Runtime | Default layout | Complete zlib encoder, MiB/s | Adler-32 scan, MiB/s |
| --- | --- | ---: | ---: |
| V8 | Four SIMD slices | 23,629 (1.12×) | 29,066 (1.24×) |
| JavaScriptCore | Three SIMD slices and one GP slice | 36,059 (1.25×) | 43,307 (1.44×) |
| Wago | Four SIMD slices | 16,642 (1.12×) | 19,915 (1.15×) |

JavaScriptCore's direct narrow mixed versus narrow all-SIMD pair reached
1.26× for encoding and 1.29× for the checksum. Against the conventional
SIMD fixture, its mixed schedule reached about 3.16× for the encoder
and 2.57× for the checksum by the ratio of measured throughputs. V8 and
Wago favored the narrow all-SIMD schedule in both workloads and at both
sizes. The host was on AC power with a VM and desktop activity.

The default builds reproduce all three selected binaries byte for byte.
`AS_SIMD_ADLER_NARROW_REDUCTIONS=0` restores the previous default layout
and widening. The build checks byte weights, wrapping seeds, all-255
input, overlap, and preceding writes on traps against the original
loops and Node zlib. Wago also checked both complete workloads at
1 MiB. The five 24-program cohort modules rebuilt byte for byte.
[Raw samples and module hashes](narrow-reduction-results/arm64.tar.gz).

```sh
npm run build:transform
out=build/adler-narrow-reductions
sh corpora/zlib/build-narrow-reductions.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
export AS_SIMD_HALFWORD_SUITE=adler-narrow-reductions
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: Adler checksum widening' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$out/results" "$out/runner/wago" 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results"
```

### Factor the position weights across slices

`AS_SIMD_ADLER_FACTOR_WEIGHTS=1` works with the strict SIMD narrow
reductions for the `vec4` and `mix4` schedules. All SIMD slices
share one halfword multiply for the local pair weights. The slice
offsets of 48, 32, 16, and zero use adds and a shift. The mixed
schedule computes the missing slice's contributions in GP registers
as before.

The common weighted term reaches at most 31,620 in a halfword, and
the extra positional term reaches at most 48,960. The all-SIMD
schedule widens them separately. The mixed schedule combines them
before widening because the GP slice lowers their combined maximum
to 56,355. The transformation preserves wrapping 32-bit running
states, chunk boundaries, and the order of loads and stores.

The corpus compares the two factored schedules with their matching
controls and includes direct pairs with conventional and handwritten
SIMD. The checks cover all-255 blocks, wrapping seeds, exact
checksums, complete stream inflation, overlapping copies, and traps.

At 1 MiB on M4 Max, these are MiB/s of input. Each ratio compares
the factored schedule with the same layout using the prior weights.

| Runtime and layout | Complete encoder | Adler-32 scan |
| --- | ---: | ---: |
| V8, four SIMD slices | 38,839 (1.48×) | 41,148 (1.32×) |
| JavaScriptCore, three SIMD slices and one GP slice | 37,421 (1.01×) | 44,228 (1.005×) |
| Wago, four SIMD slices | 23,179 (1.32×) | 31,138 (1.45×) |

The ARM64 V8 and Wago speed profiles select factored weights with
four SIMD slices. Both workloads improved in both process orders
at 64 KiB and 1 MiB. At 1 MiB the selected encoder reached
3.53× plain SIMD and 2.69× handwritten SIMD on V8, and
2.51× and 2.17× on Wago. The builds with the default options
match the measured modules byte for byte.

JavaScriptCore retains the earlier mixed schedule. In the direct
factored mixed versus factored all-SIMD comparison, its mixed layout
reached 1.19× for the encoder and 1.26× for the read-only scan.
Against the previous mixed layout, the factored schedule's 1 MiB
gains varied with process order. Set `AS_SIMD_ADLER_FACTOR_WEIGHTS=0`
to restore the previous weights.
[Paired samples and replayed summaries](factor-weight-results/arm64.tar.gz).

```sh
export AS_SIMD_HALFWORD_SUITE=adler-factor-weights
root=build/$AS_SIMD_HALFWORD_SUITE
atock -t build -- npm run build:transform
atock -t test -- sh corpora/zlib/build-narrow-reductions.sh arm64 "$AS_SIMD_HALFWORD_SUITE"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
atock -t bench -d 'as-simd: factored Adler weights' -e 30m -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$root/results" "$root/wago-build/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results"
```

#### Ryzen 9 5950X

AMD64 V8 and Wago speed builds also select the factored all-SIMD
schedule. Both the encoder and checksum improved against the
previous defaults in each process order at all measured sizes and
placements. The rates below are MiB/s of input at 1 MiB. Each
ratio compares with the previous default for that engine.

| Runtime | Encoder, aligned | Scan, aligned | Encoder, one-byte offset | Scan, one-byte offset |
| --- | ---: | ---: | ---: | ---: |
| V8 | 15,402 (1.94×) | 21,311 (2.29×) | 16,689 (2.07×) | 21,368 (2.32×) |
| Wago | 11,069 (1.24×) | 12,818 (1.66×) | 11,390 (1.26×) | 13,562 (1.71×) |

On aligned buffers the encoder reached 2.25× conventional SIMD
and 2.18× handwritten SIMD on V8, and 3.45× and 3.60× on Wago.
JavaScriptCore retains its current defaults. Its factored all-SIMD
encoder reached 11,533 MiB/s, or 1.19× the previous default, and
its factored mixed scan reached 13,615 MiB/s, or 1.33×. Factoring
reduced throughput against the matched unfactored schedules on
that engine.

The capture also includes aligned 1 KiB, plus 64 KiB at both
placements. The commands below build and replay the pinned
benchmark. Stage the modules, payload, Linux AMD64 Wago runner,
and measurement scripts on Ryzen. Submit the capture with
`atock --on remote -t bench` from a working directory that exists
on both machines.
[Raw Ryzen receipts](factor-weight-results/ryzen-5950x.tar.gz) ·
[Module, input and receipt hashes](factor-weight-results/ryzen-5950x-manifest.json).

```sh
export AS_SIMD_HALFWORD_SUITE=adler-factor-weights
root=build/$AS_SIMD_HALFWORD_SUITE
atock -t build -- npm run build:transform
atock -t test -- sh corpora/zlib/build-narrow-reductions.sh x64 "$AS_SIMD_HALFWORD_SUITE"
atock -t build -- env GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
  sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-x64"
mkdir -p "$root/replay-ryzen"
tar -xzf corpora/zlib/factor-weight-results/ryzen-5950x.tar.gz -C "$root/replay-ryzen"
for phase in 0 1; do
  AS_SIMD_BUFFER_PHASE="$phase" node corpora/stream-cursors/report-tiles.mjs \
    build/twitter.min.json "$root/replay-ryzen/results/phase-$phase"
done
```

## Reproduce

Use the [pinned compiler and Twitter payload](../README.md#build-the-24-standalone-programs)
and the [Wago stream runner](../stream-order#reproduce) at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Set `WAGO_STREAM_RUNNER`
to its executable path.

```sh
npm run build:transform
arch=x64
input=build/twitter.min.json
out=build/adler-groups/receipts
sh corpora/zlib/build-schedules.sh "$arch"
node corpora/zlib/check-adler-groups.mjs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: grouped Adler encoders' -- \
  sh corpora/zlib/measure-schedules.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER" \
    4096 65536 1048576
node corpora/stream-cursors/report-tiles.mjs "$input" "$out"
```

Use `arch=arm64` on Apple Silicon. The build checks complete streams
with Node's independent inflater, overlapping buffers, and writes before
traps. The additional checksum test checks both architectures' code
generation with wrapping seeds and all-255 inputs.
Set `AS_SIMD_ADLER_SCHEDULE=0` to isolate the new schedules. To verify
the original timings, pass `corpora/zlib/schedule-results` as the
receipt directory.

With Relaxed SIMD enabled, the transform can use byte dot products for
the Adler-32 weights and, on selected engines, for the ordinary byte sum.
[Complete encoder rates and reproduction](../dot).

## Forward copy without Wasm SIMD

The SIMD-free transform can replace the encoder's forward vector
copy with one bulk copy per stored block. The Adler-32 pass is
the same in both SIMD-free builds. Rates below are MiB/s at 1 MiB
on an M4 Max. For the JavaScript engines, the two comparisons each
have their own paired medians.

| Engine | Plain SIMD | SWAR fallback | SWAR + bulk copy | Gain over SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 3,168 | 8,536 | 10,323 | 21% |
| JavaScriptCore | 3,198 | 8,212 | 10,362 | 26% |
| Wago | 2,878 | 6,125 | 6,055 | −1% |

At 64 KiB the gains over SWAR were 16% on V8, 47% on
JavaScriptCore, and 55% on Wago. The pass remains opt-in using
`AS_SIMD_FORWARD_WORD_BULK=1`. The capture ran on AC power
with a background VM. The build checks fifteen stream lengths per
profile with Node's inflater, and the timing runner compares output
bytes before measuring.
[Raw samples](forward-results/arm64)

```sh
npm run build:transform
arch=arm64
input=build/twitter.min.json
sh corpora/zlib/forward-bulk.sh "$arch" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: zlib forward copy' -- \
  sh corpora/zlib/forward-bulk.sh "$arch" measure "$input" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs "$input" "build/zlib-forward/$arch/results"
```

## Shared GP reductions for 16 bytes

The 16-byte ARM64 schedule widens the recognized eight-byte checksum
loop. Both halves use one set of pair weights.
The first eight bytes have eight more units of weight, which the
transform folds into the even-byte correction. The ordinary and
weighted sums share the packed pair sums, using three GP multiplies
per 16 bytes. The original eight-byte and byte loops handle the tail.

The measured V8 and Wago profiles defer the cross-block contribution
and add it back when the packed loop finishes. JavaScriptCore updates
both Adler states per 16 bytes. Each comparison uses the eight-byte SWAR build and the
selected profile, in input MiB/s at 1 MiB on M4 Max. Both encoders
use `AS_SIMD_FORWARD_WORD_BULK=1` for their forward copy.

| Runtime | Complete stored-block encoder | Read-only Adler-32 |
| --- | ---: | ---: |
| V8 | 9,875 → **11,281** | 11,561 → **13,403** |
| JavaScriptCore | 10,023 → **12,681** | 12,231 → **15,405** |
| Wago | 7,521 → **9,542** | 8,824 → **11,650** |

ARM64 V8 also uses the same arithmetic in the GP slice of the
mixed SIMD/GP loop. The complete encoder went from 20,669 to
**21,880 MiB/s** and the read-only scan from 22,235 to **24,096 MiB/s**
against the prior mixed schedule. JavaScriptCore and Wago were near
parity for this mixed-loop change and can select it explicitly.
The archive includes the 64 KiB runs, a handwritten GP checksum, and
a conventional SIMD encoder. Both module orders were measured on AC
power with background VM and indexing activity.

The build checks wrapping 32-bit arithmetic in the running states,
maximum byte values, exact output via Node's zlib inflater, overlap,
and preceding writes on traps. The SIMD-free modules validate with
SIMD features disabled, and the selected builds match the timed
modules byte for byte. [Raw samples and host snapshots](word-group-results/arm64.tar.gz).

```sh
npm run build:transform
arch=arm64
out=build/adler-word-group
sh corpora/zlib/build-word-groups.sh "$arch"
sh corpora/json-as/digit-runs/build-wago.sh "$out/runner"
export AS_SIMD_HALFWORD_SUITE=adler-word-group
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: Adler word groups' -- \
  sh corpora/dot/measure-halfword.sh "$arch" build/twitter.min.json "$out/results" "$out/runner/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results"
```

Set `AS_SIMD_ADLER_WORD_GROUP=0` to select the previous eight-byte
loop, `16` for immediate state updates, or `defer16` for deferred
accumulation. Use `AS_SIMD_ADLER_GP_PAIR_WEIGHTS=0` or `1` to
control the independent change to the mixed loop. For archive replay,
extract the archive into `"$out"` in place of the timing step.

## Packed reductions for 64 bytes

The ARM64 SIMD-free profile keeps the byte-pair columns packed
over four 16-byte groups. It tracks how often each group's bytes
contribute to later groups. Two widening multiplies then produce
the byte sum and the local weighted sum together. The weighted sum
is at most 65,280, so it fits below the byte-sum field without
carrying into it. Two more multiplies reduce the correction fields.
The 16-byte, eight-byte, and byte loops handle the remainder.

These M4 Max rates are MiB/s of input at 1 MiB. The 16-byte
and 64-byte profiles both use `AS_SIMD_FORWARD_WORD_BULK=1` in the
complete encoder. The handwritten comparison uses the eight-byte
SWAR checksum with the same copy setting.

| Runtime | Encoder, 16 → 64 bytes | Adler scan, 16 → 64 bytes | Handwritten encoder |
| --- | ---: | ---: | ---: |
| V8 | 11,255 → **14,747** | 13,182 → **18,416** | 8,717 |
| JavaScriptCore | 12,928 → **15,825** | 15,166 → **20,056** | 9,777 |
| Wago | 9,284 → **10,163** | 11,480 → **12,732** | 6,635 |

The encoder gained 9–31% over the prior SWAR profile and the
read-only scan gained 11–40%. Against plain SIMD, the complete
encoder reached 1.01× on V8, 1.17× on JavaScriptCore, and 0.97×
on Wago. The scan reached 0.89×, 0.93×, and 0.78× respectively.
JavaScript rates come from independent paired comparisons with
a common control. The host was on AC with Spotlight indexing and
a VM active. [Raw samples and host snapshot](word-group-results/arm64-batch.tar.gz).

The build checks every byte position across two 64-byte groups,
the maximum byte value at every tail position, wrapping seeded
states, independent inflation, and overlap and trap behavior.
The ARM64 V8 and JavaScriptCore defaults select the 64-byte arithmetic.
Set `AS_SIMD_ADLER_WORD_GROUP=defer64` to reproduce it on Wago,
`defer16` to select the earlier V8 and Wago arithmetic, or `16` for
the earlier JavaScriptCore schedule.

```sh
npm run build:transform
arch=arm64
out=build/adler-word-batch
sh corpora/zlib/build-word-groups.sh "$arch" adler-word-batch
sh corpora/json-as/digit-runs/build-wago.sh "$out/runner"
AS_SIMD_HALFWORD_SUITE=adler-word-batch python3 ~/benchmark-lock.py --wait --planned-minutes 3 \
  --owner 'as-simd: 64-byte packed Adler throughput' -- \
  sh corpora/dot/measure-halfword.sh "$arch" build/twitter.min.json "$out/results" "$out/runner/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results"
```

To replay the capture, extract the archive into `"$out"` after
building the modules and run the reporter on the extracted results.

## Packed reductions for 128 bytes

`AS_SIMD_ADLER_WORD_GROUP=defer128` keeps two independent 64-byte
banks during the load and copy phase. The packed prior sums account
for the higher weights of earlier bytes. Their maximum combined
column is 61,200, so the compiler widens after merging the banks and
before scaling the correction. The byte sum and the local weighted
sum share two 64-bit multiplies. The loop retains 64-, 16-, and
eight-byte paths and the ordinary byte tail for shorter spans.

The tests compare complete streams with Node zlib, including all-255
input, wrapping seeds, chunk boundaries, overlaps, and writes before
traps. The Wago runner compares the full encoder output and the
read-only checksum. Every SIMD-free build passes validation with SIMD
disabled.

The ARM64 Wago profile now selects this schedule automatically in
SIMD-free builds. The V8 and JavaScriptCore defaults keep the 64-byte
schedule. The table gives 1 MiB rates in MiB/s on M4 Max. Ratios use
paired sample medians against the 64-byte SIMD-free control.

| Runtime | 128-byte zlib encoder | vs. 64-byte | 128-byte Adler scan | vs. 64-byte |
| --- | ---: | ---: | ---: | ---: |
| V8 | 17,342 | 1.01× | 20,125 | 1.06× |
| JavaScriptCore | 12,459 | 0.70× | 16,493 | 0.84× |
| Wago | 11,810 | 1.14× | 14,843 | 1.17× |

Wago gained about 3% on both workloads at 1 KiB and 15–16% at
64 KiB. Its tuned native SIMD modules reached 17,313 MiB/s for the
encoder and 19,935 MiB/s for the scan at 1 MiB. V8's 1 KiB encoder
reached 0.96× the 64-byte control. JavaScriptCore's 128-byte profile
slowed down at every size. The host ran on AC power with background VM
and desktop activity. The default builds reproduced the selected
measured modules byte for byte.
[Raw samples and module hashes](wide-word-results/arm64.tar.gz).

```sh
npm run build:transform
out=build/adler-word-wide
sh corpora/zlib/build-word-groups.sh arm64 adler-word-wide
sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
export AS_SIMD_HALFWORD_SUITE=adler-word-wide
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: 128-byte SIMD-free Adler schedules' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$out/results" "$out/runner/wago" 1024 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results"
```

## Fusing a bulk copy with the packed checksum

The SIMD-free ARM64 V8 and JavaScriptCore speed profiles recognize an
ordinary `memory.copy` followed by a chunked weighted-byte checksum
over the same source. The packed Adler loop uses each loaded word for
both the destination store and the two checksum sums. It retains
`memory.copy` and the separate scan for overlapping ranges and possible
traps. The encoder fixture selects the bulk-copy version with
`--use AS_SIMD_ADLER_BULK_COPY=1`.

Complete stored-block encoder throughput at 1 MiB on M4 Max, in MiB/s.
The previous SWAR profile uses the original vector source with SIMD
disabled. Its nested copy loop used the per-vector fallback in this
capture. The separate and fused
columns come from the directly paired comparison. The JavaScript SIMD
and previous SWAR rates come from separate pairs.

| Runtime | Plain SIMD | Tuned SIMD | Previous SWAR | Separate bulk copy and SWAR checksum | Fused SWAR |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 14,538 | 22,391 | 12,009 | 14,168 | 17,090 |
| JavaScriptCore | 13,700 | 29,933 | 11,498 | 15,201 | 17,766 |
| Wago | 10,469 | 12,884 | 8,531 | 10,208 | 9,740 |

The fused schedule improved V8 by 9–21% and JavaScriptCore by 10–17%
across the three sizes, with gains in both orders at each size.
Loading and storing two words together before computing their sums
reached 10,452 MiB/s on Wago at 1 MiB, but fell 5% below separate passes
at 64 KiB. Wago retains separate passes by default. Set
`AS_SIMD_BULK_COPY_CHECKSUM=0` to disable fusion, `1` to try fusion on
another profile, or `paired` to try adjacent loads and stores.

The December 13, 2026 capture used AssemblyScript 0.28.20, Node 26.4.0,
Bun 1.4.0, and Wago `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.
The host reported AC power with background VM and indexing activity.
Independent inflation checked complete streams. The differential
checks also cover wrapping checksum states, overlapping copies,
and preceding writes on traps.
[Raw samples and host snapshots](bulk-copy-results/arm64.tar.gz),
[all rates and sizes](bulk-copy-results/arm64-summary.jsonl).

Use the [pinned input fixture](../README.md#build-the-24-standalone-programs)
to reproduce the archived rates.

```sh
npm run build:transform
root=build/adler-bulk-copy
sh corpora/zlib/build-word-groups.sh arm64 adler-bulk-copy
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
export AS_SIMD_HALFWORD_SUITE=adler-bulk-copy
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: zlib bulk copy and checksum' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$root/results" "$root/runner/wago" \
  1024 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results"
```

## Fusing the original SIMD copy loop in SIMD-free builds

The ARM64 speed profiles also recognize the original indexed
`v128.load`/`v128.store` loop, its byte tail, and the chunked checksum
that follows. Compile the original AssemblyScript with the transform
and Wasm SIMD disabled. No source switch is required.

The compiler matches the two word loads and stores in the portable
copy, then uses the same words for the copy and packed Adler sums.
It restores the last vector's saved high word and temporary values
when a whole vector was copied. The original loops handle overlapping
buffers, wraparound addresses, and possible traps.

Complete stored-block encoder throughput at 1 MiB on M4 Max, in MiB/s.
The two SIMD-free columns are the direct paired rates for V8 and
JavaScriptCore. Wago measured the complete profile set in both orders.

| Runtime | Plain SIMD | Tuned SIMD | Previous SIMD-free | Default SIMD-free | Speedup vs previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 14,488 | 21,947 | 11,533 | 17,060 | 1.48× |
| JavaScriptCore | 13,850 | 29,878 | 11,357 | 17,738 | 1.56× |
| Wago | 10,333 | 12,890 | 8,460 | 10,326 | 1.22× |

Wago issues two adjacent loads and stores before their packed
arithmetic. V8 and JavaScriptCore copy each word as it is loaded.
The defaults at the measured revision reproduce its modules byte for byte.
The capture includes 1 KiB, 64 KiB, and 1 MiB. Each selected variant
improved in both orders at all three sizes. At 64 KiB, JavaScriptCore's
previous path varied across the pairs. Its direct comparison with the
default still gained 2.22–2.34×. The host reported AC power with
background VM and desktop activity.
The 24-program SIMD-free cohort rebuilt byte for byte with the new
rule enabled and disabled on all three engines.

The regression test reads the portable scratch value after successful
copies and traps. The build also compares complete zlib streams with
Node's inflater and checks wrapping checksum seeds, overlapping copies,
and memory-boundary writes. [Raw samples](indexed-copy-results/arm64.tar.gz),
[all rates](indexed-copy-results/arm64-summary.jsonl).

Set `AS_SIMD_INDEXED_COPY_CHECKSUM=0` to isolate the previous vector-copy
fallback. The values `1` and `paired` select the two schedules explicitly.
Use the same pinned input and Wago revision as the bulk-copy comparison.

```sh
npm run build:transform
root=build/adler-indexed-copy
sh corpora/zlib/build-word-groups.sh arm64 adler-indexed-copy
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
export AS_SIMD_HALFWORD_SUITE=adler-indexed-copy
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: indexed zlib copy and checksum' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$root/results" "$root/runner/wago" \
  1024 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results"
```
