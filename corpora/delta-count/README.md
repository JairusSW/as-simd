# Difference output with whole-record counts

Delta encoders and tile comparisons can write an XOR difference
and count unchanged or changed 16-byte records in the same pass.
The ARM64 speed profile recognizes loops that count the stored XOR
or compare the captured inputs with a full integer mask. It uses the
difference for both purposes, packs four record predicates into SIMD
lanes, and reduces the counters once before the original tail.

The staged schedule loads and computes four differences before storing
them. It proves both input spans and the output span fit in memory.
The output must be disjoint from each input or exactly coincide with
that input. Partial overlaps and unchecked spans keep their original
ordered loop and trap behavior. The ordered experiment retains load
and store order inside each group and also accepts partial overlap.

## Apple M4 Max

Rates count bytes from one input. The fixture contains two spans
derived from the same payload with some records changed. Both timings
are for the staged schedule at 1 MiB.

| Runtime | Changed-record count | vs. plain SIMD | Matching-record count | vs. plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 36,017 MiB/s | 1.09× | 35,523 MiB/s | 1.37× |
| JavaScriptCore | 38,100 MiB/s | 1.30× | 41,432 MiB/s | 2.20× |
| Wago | 26,813 MiB/s | 1.47× | 27,246 MiB/s | 2.01× |

On those runs the matching-record count improved 1.41×, 1.61×, and
1.28× over the previous as-simd profile. Both Wago cases beat the
handwritten four-record loop by about 13%. V8 and JavaScriptCore
matched it at 1 MiB. At 64 KiB the staged matching-record count ran
at 1.19×, 2.78×, and 1.88× stock SIMD, respectively. The V8
matching-record case at that size trailed the handwritten loop by 6%.
[Raw paired samples, rates, and host snapshots](arm64-samples.tar.gz).

The byte oracle checks unaligned inputs, exact and partial overlaps
in both directions, and partial writes when a later read or store
traps. A separate fixture checks live cursors, the post-decremented
counter, and the last stored delta. The Wago runner independently
checks both result counts and the complete output buffer.
The previous read-only record count binaries and all nine builds of
the existing 24-program cohort remained byte-identical.

## Split counting on V8

The V8 ARM64 speed profile keeps all four XORs and stores in SIMD.
It counts two records via packed SIMD comparisons and extracts the
remaining two records' halves for integer OR and zero tests. Each
counter is reduced at the end of the grouped loop. The comparison
below uses the four-record all-SIMD schedule as its baseline.

| Input | Changed-record count | Speedup | Matching-record count | Speedup |
| --- | ---: | ---: | ---: | ---: |
| 64 KiB | 41,980 MiB/s | 1.44× | 44,588 MiB/s | 1.50× |
| 1 MiB | 36,885 MiB/s | 1.05× | 37,343 MiB/s | 1.05× |

JavaScriptCore used the all-SIMD schedule in that comparison. Its results were close
at 64 KiB and the split lost 1–6% at 1 MiB. Wago also keeps all SIMD.
On Wago the split reached 78–80% of the all-SIMD baseline across the
two sizes and both kernels.

The `mixed` and `mixed8` experiments move complete records' loads,
XORs, stores, and counts to integer registers. Both lost to all SIMD
at matched group widths. For instance, at 1 MiB the eight-record
mixed loop reached 91–92% of the eight-record all-SIMD schedule on
V8, 94–95% on JavaScriptCore, and 78–79% on Wago.
[Raw paired samples for the split, mixed, and wider schedules](arm64-mixed-samples.tar.gz).

The measured split module is byte-identical to the ARM64 V8 default.
The four-record all-SIMD module remains the ARM64 Wago default.

## Packing raw differences

Signed narrowing preserves whether a lane is zero. The transform can
pack four raw XOR differences with two signed 32-to-16-bit packs and
one signed 16-to-8-bit pack. The resulting four 32-bit lanes each
contain the narrowed bytes of one record. One vector comparison tests
all four records, replacing the four separate comparisons used before
packing. The eight-record GP variant extracts two four-record masks
and uses one integer popcount.

AMD64 V8 uses the eight-record GP schedule. AMD64 JavaScriptCore uses
eight-record SIMD accumulation. AMD64 Wago and ARM64 JavaScriptCore
use four-record SIMD accumulation. The default binaries match the
measured variants. On M4 JavaScriptCore, packing raw differences
improved the prior four-record loop by 7–15% at 64 KiB and was within
1% at 1 MiB.

Matching-record counts on the alternating equal/changed fixture:

| Host | Runtime | 64 KiB aligned MiB/s | 64 KiB vs. stock | 1 MiB aligned MiB/s | 1 MiB vs. stock |
| --- | --- | ---: | ---: | ---: | ---: |
| Ryzen 5950X | V8 | 34,285 | 1.68–1.83× | 22,439 | 1.20–1.41× |
| Ryzen 5950X | JavaScriptCore | 37,499 | 1.79–2.27× | 22,940 | 1.38–1.42× |
| Ryzen 5950X | Wago | 22,466 | 2.24–2.57× | 15,788 | 1.72–1.92× |
| M4 Max | JavaScriptCore | 60,875 | 2.54–3.13× | 35,293 | 1.83–1.90× |

Ranges cover aligned and one-byte-offset buffers. The 64 KiB Ryzen
JavaScriptCore changed-record comparison against handwritten SIMD was
sensitive to measurement order. The captured reverse pair took about
six times as long per candidate round as the forward pair. Wago's
matched-record result on Ryzen beat handwritten SIMD by 6–26% across
the measured sizes and alignments.

The [packed schedule capture](packed-schedules-results.tar.gz) contains
the exact modules and paired samples for both CPUs. All eight reports
replay against saved hashes. To reproduce, set `AS_SIMD_DELTA_PACKED=1`,
`AS_SIMD_DELTA_TARGET` to `x64` or `arm64`, and `AS_SIMD_DELTA_DIR` to
the build directory. Use `AS_SIMD_BUFFER_PHASE=0` or `1` for each
placement. Pin Ryzen to logical CPU 2. Pick `narrow`, `narrow8`, or
`narrow-gp8` with `AS_SIMD_DELTA_COUNT` to force a layout.

## Reproduction

```sh
npm run build:transform
AS_SIMD_DELTA_VERIFY_DEFAULT=1 sh corpora/delta-count/build.sh
for engine in v8 jsc wago; do node corpora/delta-count/check.mjs "build/delta-count/$engine"; done
bun corpora/delta-count/check.mjs build/delta-count/jsc
node corpora/delta-count/check-live.mjs
root=build/delta-count
rev=227dfd64ddb3760ae8547eb69a27da38c6cd8676
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > "$root/twitter.min.json"
node corpora/vector-equality/full-input.mjs "$root/twitter.min.json" "$root/input-64k.bin" 65536
node corpora/vector-equality/full-input.mjs "$root/twitter.min.json" "$root/input-1m.bin" 1048576
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go "$rev"
atock -t bench -d 'as-simd: fused delta counts' -e 6m -- sh -ec '
  sh corpora/delta-count/measure.sh "$1/input-64k.bin" "$1/results/65536" 65536 "$1/wago-build/wago" "$2"
  sh corpora/delta-count/measure.sh "$1/input-1m.bin" "$1/results/1048576" 1048576 "$1/wago-build/wago" "$2"
' sh "$root" "$rev"
```

Set `AS_SIMD_DELTA_COUNT=0` to disable the pass, or `ordered` to use
the load-then-store order for each record. Set it to `staged` to
force the four-record all-SIMD schedule. To reproduce the mixed
comparison, export `AS_SIMD_DELTA_MIXED=1` before building, testing,
and measuring, and use separate receipt directories.
