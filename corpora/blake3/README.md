# BLAKE3 in blake-as

The fixture wraps the pinned blake-as one-shot hash. Its SIMD entry point processes multiple 1 KiB chunks in parallel. The library also has a handwritten SWAR entry point. The two as-simd fallback profiles force the SIMD source with Wasm SIMD disabled, bypassing the library's normal dispatch to its own SWAR code.

```sh
npm run build:transform
sh corpora/blake3/build.sh /path/to/blake-as
node corpora/blake3/run.mjs build/corpora/blake3 check-polyfill
```

The build verifies all five profiles around block and chunk boundaries and against independent BLAKE3 digests at 64 KiB and 1 MiB. The original timing harness placed input in raw grown memory, which collided with the AssemblyScript heap when the fallback allocated vector objects. Allocating and pinning the buffers through the AssemblyScript runtime fixes the earlier digest mismatches. The archived timings cover the three non-allocating profiles. Pass `all` after the order argument to time the corrected fallback builds too.

| Ryzen 7 7800X3D | Plain SIMD | Upstream SWAR | as-simd optimization of SIMD source |
| --- | ---: | ---: | ---: |
| 64 KiB, V8 | 1.00× | 0.49× | 1.02× |
| 1 MiB, V8 | 1.00× | 0.46× | 0.99× |
| 64 KiB, JavaScriptCore | 1.00× | 1.02× | 1.27× |
| 1 MiB, JavaScriptCore | 1.00× | 1.01× | 1.31× |

Ratios use the geometric mean of the per-process median throughput comparisons with reversed profile order. The measured transform revision was `66fa9ed`, using AssemblyScript 0.28.20. Disabling `AS_SIMD_MIXED_LANES` produced the same optimized SIMD binary byte-for-byte. [V8 forward](../results/hub-blake3-node-forward.jsonl), [V8 reverse](../results/hub-blake3-node-reverse.jsonl), [JavaScriptCore forward](../results/hub-blake3-bun-forward.jsonl), [JavaScriptCore reverse](../results/hub-blake3-bun-reverse.jsonl).

Under the shared host lock, run `node corpora/blake3/run.mjs build/corpora/blake3 forward`. Repeat with `reverse` and with Bun.

## Wago

On Hub's Ryzen 7 7800X3D, Wago revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` produced these throughputs with Go 1.22.2.

| Input | Plain SIMD | Upstream SWAR | as-simd optimized SIMD |
| --- | ---: | ---: | ---: |
| 64 KiB | 2,048 MiB/s | 905 MiB/s (0.44×) | 1,605 MiB/s (0.78×) |
| 1 MiB | 2,201 MiB/s | 906 MiB/s (0.41×) | 1,702 MiB/s (0.77×) |

For the three original profiles, the runner enlarges only the initial memory declaration to reserve the same space as the JavaScript runner. With the optional `all` argument it also runs both SIMD-free fallback profiles and pins their buffers using AssemblyScript runtime exports. Use `check` in place of the order to verify the digests without timing. It records the input Wasm digests before that edit, verifies all three output digests, and times calls after compilation and instantiation. Each process measures nine rounds, rotating the order, and the table combines medians from two processes with reversed profile order. [Forward samples](../results/hub-blake3-wago-forward.jsonl), [reverse samples](../results/hub-blake3-wago-reverse.jsonl).

Build the runner in a temporary Go module with the pinned Wago checkout. Use absolute paths for the checkout, runner, and Wasm directory. Run both sample orders under the host benchmark lock.

```sh
export GOWORK=off
go mod init blake3-wago
go mod edit -require=github.com/wago-org/wago@v0.0.0 -replace=github.com/wago-org/wago=/path/to/wago
cp /path/to/as-simd/corpora/blake3/wago.go .
go build -mod=mod -o blake3-wago .
./blake3-wago /path/to/as-simd/build/corpora/blake3 forward 227dfd64ddb3760ae8547eb69a27da38c6cd8676
./blake3-wago /path/to/as-simd/build/corpora/blake3 reverse 227dfd64ddb3760ae8547eb69a27da38c6cd8676
```

With `AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago`, the transform emits byte-identical Wasm to plain AssemblyScript for this BLAKE3 source. The transform tried the optimization pipeline on a copy and found no specialized rewrites. In pass-by-pass comparisons, disabling the vector rewrites, SWAR rewrites, or loop-constant hoisting left the earlier slower Wasm unchanged. The generic Binaryen exposure and cleanup stages accounted for the code changes. The Wago profile still applies matched rewrites, including automatic copy-and-checksum fusion in the zlib encoder.

```sh
AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago node_modules/.bin/asc build/corpora/blake3/entry.ts \
  --config none --enable bulk-memory --enable simd -O3 --use USE_SWAR=0 \
  --transform ./transform -o build/corpora/blake3/wago-profile.wasm
cmp build/corpora/blake3/plain-simd.wasm build/corpora/blake3/wago-profile.wasm
```

## SIMD for short hashes and two-chunk tails

The x64 JavaScriptCore profile vectorizes the scalar single-block compressor and uses it for the two-chunk tail. On the pinned v0.2.0 source, the automatic 4 KiB hash reached 676 MiB/s from 355 MiB/s in plain SIMD. [Code, complete hash comparisons and reproduction](columns).

The ARM64 JavaScriptCore profile fills all four SIMD lanes during two-chunk compression, including inputs with a partial second chunk. At 2,047 bytes it reaches 920 MiB/s, up from 673 MiB/s with the previous transform. [Partial-chunk comparisons](columns#a-partial-second-chunk).

## SIMD scheduling for sibling parent nodes

After a four-chunk batch, two independent parent compressions consume the
four leaf chaining values. The existing schedule calls the handwritten
scalar compressor for both parents. `AS_SIMD_BLAKE_PARENTS=pair` places
both parents in one SIMD schedule with two columns from each parent in each
vector. `AS_SIMD_BLAKE_PARENTS=columns` compresses each parent with its
own four-column SIMD state. Both reuse the pinned tree's scratch buffers
and preserve its leaf schedule, parent ordering, and root flags.

Rates are complete-hash MiB/s on M4 Max. The reporter combines the median
rates from opposite profile orders.

| Runtime | Size | Plain SIMD | Existing transform | Paired SIMD parents | Separate SIMD parents |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 4 KiB | 947 | **1,764** | 1,717 | 1,688 |
| V8 | 64 KiB | 1,636 | **1,733** | 1,703 | 1,671 |
| V8 | 1 MiB | 1,718 | 1,710 | 1,710 | 1,661 |
| Wago | 4 KiB | 813 | **1,359** | 1,234 | 1,325 |
| Wago | 64 KiB | 1,355 | **1,468** | 1,302 | 1,396 |
| Wago | 1 MiB | 1,440 | **1,455** | 1,309 | 1,399 |

Both candidates remain opt-in. Wago's paired build also lost 57% at
4,095 bytes in both profile orders. The M4 ran on AC with background
VM activity. The builds compare all three transform profiles against
independent BLAKE3 digests at 158 lengths, and check overlaps and traps
at the memory boundary. [Samples and host snapshot](parent-results/arm64.tar.gz).

```sh
npm run build:transform
root=build/blake-parents
for engine in v8 wago; do
  python3 corpora/blake3/columns/build-transpose.py ../blake-as "$engine" parents arm64
done
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/blake3/wago.go
for engine in v8 wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: ARM64 BLAKE3 parents $engine" -- \
    sh corpora/blake3/columns/measure-tree.sh arm64 "$engine" "$root/results" "$root/wago-build/wago" parents
  node corpora/blake3/report.mjs "$root/arm64-$engine" "$root/results/arm64-$engine" batch-parents
done
```

## Scheduling SIMD rotates

BLAKE3's four-chunk compressor uses SIMD across chunks and has four independent
state updates in each half-round. Interleaving those updates, moving selected
rotates through GP registers, and spilling transposed messages were all checked
with the complete hash. The GP experiment extracts four 32-bit lanes, rotates
them and rebuilds the vector. It reached 0.65× plain SIMD on Ryzen/V8, 0.82×
on JavaScriptCore and 0.55× on Wago. The handwritten spill variants stayed
within 5% of plain SIMD. [Schedule samples](../results/hub-blake-schedule-node-forward.jsonl),
[JavaScriptCore samples](../results/hub-blake-schedule-bun-forward.jsonl),
[Wago samples](../results/hub-blake-schedule-wago-forward.jsonl).

In the best V8 variant, the 8-bit rotation uses two vector shifts and an OR and
the 16-bit rotation keeps its shuffle. Set `AS_SIMD_ROTATE8_SHIFTS=1` to select
that lowering automatically from an ordinary constant shuffle. The rule matches
one-byte left and right rotations within 32-bit lanes. The original first
operand is evaluated once, including a live local write. An unused second
operand still blocks the rewrite if it might have an effect.

| Ryzen 7 7800X3D, 1 MiB input, MiB/s | Plain SIMD | Handwritten shifts | x64 V8 transform control | x64 V8 transform with shifts |
|---|---:|---:|---:|---:|
| V8 | 2,025 | 2,197 | 2,020 | 2,189 |
| JavaScriptCore | 532 | 415 | 694 | 646 |
| Wago | 2,191 | 2,188 | 1,689 | 1,720 |

Each rate combines median throughputs from opposite module orders. All engines
ran the same Wasm, including the binaries built for V8. The automatic rule gained
8.3% against its V8 control and came within 0.4% of the handwritten shifts.
JavaScriptCore lost 6.9% against the matched pipeline. The rule stays opt-in.
The Wago stock profile continues to preserve plain SIMD for this compressor.
[V8 timings](../results/hub-blake-rotate-node-forward.jsonl),
[JavaScriptCore timings](../results/hub-blake-rotate-bun-forward.jsonl),
[Wago timings](../results/hub-blake-rotate-wago-forward.jsonl).

The same x64-profile binaries on M4 Max measured 1,797 → 1,680 MiB/s in V8 and
1,086 → 968 MiB/s in JavaScriptCore against the matched transform controls.
The laptop was on battery with desktop and build activity. [M4 V8 timings](../results/arm64-blake-rotate-node-forward.jsonl),
[M4 JavaScriptCore timings](../results/arm64-blake-rotate-bun-forward.jsonl).

Build from the as-simd root with AssemblyScript 0.28.20.

```sh
npm run build:transform
python3 corpora/blake3/build-schedules.py ../blake-as rotate
python3 ~/benchmark-lock.py --wait --owner 'as-simd: BLAKE3 rotates' -- \
  node corpora/blake3/run.mjs build/corpora/blake3-schedules forward rotate
```

Repeat with `reverse` and with Bun. The build checks reference digests at both
benchmark sizes and around chunk boundaries. The Wago runner above takes
`rotate` as its last argument. Use `schedule` or `pressure` in both the build
and runner to reproduce the other handwritten experiments. For the archived
receipts, pass the file stem to `report.mjs` with its `-forward.jsonl` or
`-reverse.jsonl` suffix removed.

## Pinned fallback measurements

The corrected Hub runs used the same pinned source and allocator-backed buffers for both SIMD-free fallback builds. These archived results precede the packed shuffle implementation below.

| Runtime and input | Plain SIMD | Upstream SWAR | Standard optimized SIMD | Generic fallback | Optimized fallback |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8, 64 KiB | 1,837 | 899 | 1,868 | 2.01 | 2.03 |
| V8, 1 MiB | 1,889 | 905 | 1,879 | 2.00 | 2.04 |
| Wago, 64 KiB | 1,992 | 889 | 1,566 | 1.63 | 1.63 |
| Wago, 1 MiB | 2,013 | 896 | 1,568 | 1.63 | 1.63 |

Values are MiB/s, calculated from the geometric mean of the two medians in opposite module orders. [V8 samples](../results/hub-blake3-pinned-node-forward.jsonl), [Wago samples](../results/hub-blake3-pinned-wago-forward.jsonl).

## Removing shuffle allocations

The old fallback created a vector object each time it inserted a lane into the result of a generic shuffle. The current fallback inserts directly into two integer words and allocates the final vector once. The opt-in `AS_SIMD_WORD_SHUFFLE_VALUES=1` transform also compiles constant shuffles into masks and shifts when their result is assigned or passed on. It reuses the lane mapping already used for fused stores and avoids allocating a variadic lane array.

At 1 MiB, the generic fallback went from **13,454,080 managed allocations to 5,573,376**, and the constant-shuffle transform brought that to **4,385,536**. The counter increments inside `__new` and excludes allocation of the input and output buffer. The instrumented run checks its digest against an independent reference.

After building this corpus, keep `polyfill.wasm` from revision `48eb959` as `boxed-shuffle.wasm` and use the current `polyfill.wasm` as `packed-shuffle.wasm`. Compile the constant-shuffle candidate as follows.

```sh
AS_SIMD_TARGET=x64 AS_SIMD_WORD_SHUFFLE_VALUES=1 node_modules/.bin/asc \
  build/corpora/blake3/entry.ts --config none --enable bulk-memory --disable simd -O3 \
  --use USE_SWAR=0 --transform ./transform --exportRuntime -o build/corpora/blake3/constant-shuffle.wasm
node corpora/blake3/count-allocations.mjs build/corpora/blake3/boxed-shuffle.wasm \
  build/corpora/blake3/packed-shuffle.wasm build/corpora/blake3/constant-shuffle.wasm
```

Pass `shuffles` as the final argument to either runner to compare all three builds under the host lock.

The experimental `AS_SIMD_WORD_VALUES=1` pass also keeps intermediate results of nested integer shifts, bitwise operations, and lane arithmetic in integer words. It allocates the vector only when returning the result of the expression. Adding this flag to the constant-shuffle build command reduced the 1 MiB count further to **3,009,280**, down 78% from the original fallback. The full hash and isolated tests compare the result with native SIMD, including shift counts that wrap at the lane width.

On the M4 Max with V8, the nested expression build reached **10.86 MiB/s at 1 MiB**, up from **2.41 MiB/s** for the original fallback. The generic packed shuffle reached 5.74 MiB/s and the constant-shuffle build reached 7.66 MiB/s. At 64 KiB the four builds reached 2.42, 5.74, 7.60, and 10.91 MiB/s respectively. Plain native SIMD reached 1,783 MiB/s and upstream SWAR reached 1,042 MiB/s at 1 MiB. The fallback results use the same Wasm built with `AS_SIMD_TARGET=x64` on both architectures. The M4 measurements ran on AC power.

Use `word-values` as the last argument to include `word-values.wasm`, built with both experimental flags enabled. To verify archived timings against the input binaries and print MiB/s, run `node corpora/blake3/report.mjs WASM_DIR RECEIPT_STEM` with the order suffix omitted. [M4 forward](../results/arm64-blake3-word-values-node-forward.jsonl), [M4 reverse](../results/arm64-blake3-word-values-node-reverse.jsonl).

The Hub constant-shuffle build reached **6.49 MiB/s on V8 and 5.26 MiB/s on Wago** at 1 MiB, versus 2.07 and 1.59 MiB/s for the original boxed shuffle. The packed shuffle without constant specialization reached 4.74 and 3.58 MiB/s respectively. [Hub V8 forward](../results/hub-blake3-shuffles-node-forward.jsonl), [Hub V8 reverse](../results/hub-blake3-shuffles-node-reverse.jsonl), [Hub Wago forward](../results/hub-blake3-shuffles-wago-forward.jsonl), [Hub Wago reverse](../results/hub-blake3-shuffles-wago-reverse.jsonl).

With `AS_SIMD_WORD_ASSIGNMENTS=1` in addition to both experimental flags, consecutive writes to the same vector local can share the packed result of the first expression. The pass recognizes small unary helpers made from a constant shuffle or complementary shifts. At 1 MiB revision `ad970ee` reduced allocations to **2,435,840** and increased paired throughput from **10.75 to 13.37 MiB/s** on M4/V8. The 64 KiB comparison went from 10.78 to 13.47 MiB/s. Both timing processes ran on AC power. To reproduce, build the combined profile as `assignments.wasm` and use `assignments` as the final argument to either runner. [M4 forward](../results/arm64-blake3-assignments-node-forward.jsonl), [M4 reverse](../results/arm64-blake3-assignments-node-reverse.jsonl).

Following inferred vector aliases in revision `ff14620` reduced BLAKE3 further to **2,321,152** managed allocations at 1 MiB. The full digest check passed for this build. The paired throughput above describes the earlier revision.

The same assignment-fusion binary reached **11.56 MiB/s on Hub V8** and **9.34 MiB/s on Hub Wago** at 1 MiB. The expression-only build reached 9.33 and 7.53 MiB/s respectively. The direct paired gains were 1.24× on both engines. [Hub V8 forward](../results/hub-blake3-assignments-node-forward.jsonl), [Hub V8 reverse](../results/hub-blake3-assignments-node-reverse.jsonl), [Hub Wago forward](../results/hub-blake3-assignments-wago-forward.jsonl), [Hub Wago reverse](../results/hub-blake3-assignments-wago-reverse.jsonl).

Add `AS_SIMD_WORD_REUSE_RESULTS=1` to the assignment build to reuse a private result slot across loop iterations. The pass requires each use of the vector to be an assignment or a known value consumer. Copying the vector into another local or passing it to an unknown function leaves its allocation in place. The packed arithmetic completes before the slot is updated. A saved-alias regression test checks that earlier values survive subsequent iterations.

The 1 MiB hash dropped from **2,321,152 to 923,648** managed allocations with slot reuse. The corresponding digests agreed with the independent reference at every checked boundary, including 1 MiB. Build the reuse candidate as `reuse-results.wasm` and run either runner with `reuse` as the last argument to compare it with `assignments.wasm` built at the same revision with slot reuse disabled.

```sh
npm run build:transform
sh corpora/blake3/build.sh /path/to/blake-as reuse
```

The `reuse` build emits and checks all five modules used in the slot reuse comparison.

At 1 MiB, Hub slot reuse raised throughput from **12.07 to 23.25 MiB/s on V8** and **9.81 to 20.50 MiB/s on Wago**. Plain native SIMD reached 1,933 and 2,143 MiB/s in those same runs. [Hub V8 forward](../results/hub-blake3-reuse-node-forward.jsonl), [Hub V8 reverse](../results/hub-blake3-reuse-node-reverse.jsonl), [Hub Wago forward](../results/hub-blake3-reuse-wago-forward.jsonl), [Hub Wago reverse](../results/hub-blake3-reuse-wago-reverse.jsonl).

The same five Wasm binaries ran on Hub in one reservation with Node 26.10.0 and Bun 1.3.14. Each throughput is the geometric mean of the median MiB/s from processes with opposite module orders. Slot reuse improved the SIMD-free transform by 1.93× on V8 and 2.13× on JavaScriptCore at 1 MiB. [V8 forward](../results/hub-blake3-reuse-js-node-forward.jsonl), [V8 reverse](../results/hub-blake3-reuse-js-node-reverse.jsonl), [JavaScriptCore forward](../results/hub-blake3-reuse-js-bun-forward.jsonl), [JavaScriptCore reverse](../results/hub-blake3-reuse-js-bun-reverse.jsonl).

| Runtime and input | Plain SIMD | Upstream SWAR | Optimized SIMD | SIMD-free assignments | SIMD-free slot reuse |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8, 64 KiB | 1,873 | 908 | 1,899 | 12.03 | 23.17 |
| V8, 1 MiB | 1,972 | 913 | 1,968 | 12.05 | 23.20 |
| JavaScriptCore, 64 KiB | 512 | 529 | 648 | 13.05 | 27.71 |
| JavaScriptCore, 1 MiB | 519 | 529 | 665 | 13.08 | 27.81 |

Under the timing lock, run `node corpora/blake3/run.mjs build/corpora/blake3 forward reuse`. Repeat with `reverse` and with Bun. Run `node corpora/blake3/report.mjs build/corpora/blake3 corpora/results/hub-blake3-reuse-js-bun` to verify the archived JavaScriptCore samples against the Wasm hashes and recalculate MiB/s. Use the `-node` receipt stem for V8.

## Keeping vector locals in two words

The experimental `AS_SIMD_WORD_LOCALS=1` option keeps eligible SIMD-free vector locals in two Wasm `i64` locals. The transform checks all reads and writes before changing a local's representation. Copies between eligible locals take independent snapshots of both words. Passing a value to an opaque function or using an unsupported operation preserves boxed storage for the affected locals.

```sh
npm run build:transform
sh corpora/blake3/build.sh /path/to/blake-as locals
node corpora/blake3/count-allocations.mjs build/corpora/blake3/reuse-results.wasm build/corpora/blake3/word-locals.wasm
```

For a 1 MiB hash, the candidate cut managed allocations from **923,648 to 135,168**. Use `locals` as the final argument to either timing runner to compare both builds with the existing profiles. The build checks the digest at block boundaries, chunk boundaries and both benchmark sizes.

| Ryzen 7 7800X3D, 1 MiB | Plain SIMD | Upstream SWAR | SWAR slot reuse | SWAR two-word locals | Gain over slot reuse |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,951 | 902 | 25.77 | 128.13 | 4.97× |
| JavaScriptCore | 519 | 531 | 27.67 | 126.45 | 4.57× |
| Wago | 2,129 | 897 | 20.50 | 94.46 | 4.61× |

The table reports MiB/s from paired medians in both module orders. At 64 KiB, two-word locals reached 127.09 MiB/s in V8, 125.38 MiB/s in JavaScriptCore and 93.94 MiB/s in Wago. All three used the same six Wasm binaries. [Hub V8](../results/hub-blake3-word-locals-node-forward.jsonl), [Hub JavaScriptCore](../results/hub-blake3-word-locals-bun-forward.jsonl), [Hub Wago](../results/hub-blake3-word-locals-wago-forward.jsonl).

`AS_SIMD_WORD_LOCAL_SCOPES=1` lets the pass distinguish an inner block's vector from a function-local vector with the same name. BLAKE3 uses this pattern for the shuffle temporaries in both chunk compression functions. The 1 MiB hash makes **zero managed allocations during the hash call** with this option. Use `scopes` as the build and timing suite to include this variant and an all-inline experiment on the original two-word build.

```sh
sh corpora/blake3/build.sh /path/to/blake-as scopes
node corpora/blake3/count-allocations.mjs build/corpora/blake3/word-locals.wasm build/corpora/blake3/word-locals-scoped.wasm
```

| Ryzen 7 7800X3D, 1 MiB | Plain SIMD | Upstream SWAR | SWAR slot reuse | Two-word locals | All helpers inlined | Scope-aware locals |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,977 | 912 | 25.75 | 127.74 | 134.47 | 352.16 |
| JavaScriptCore | 528 | 531 | 27.31 | 126.54 | 79.87 | 136.60 |
| Wago | 2,177 | 903 | 20.51 | 94.58 | 86.90 | 188.49 |

The scope-aware build reached **13.68×, 5.00× and 9.19×** slot reuse in V8, JavaScriptCore and Wago, respectively. The all-inline experiment retained 135,168 allocations and expanded the module from 86,203 to 146,671 bytes. It gained 5% on V8 and lost 37% on JavaScriptCore and 8% on Wago. The scope-aware module was 125,800 bytes. Both new variants matched plain SIMD on 384 randomly sized inputs in addition to the standard digest checks. [V8 samples](../results/hub-blake3-word-scopes-node-forward.jsonl), [JavaScriptCore samples](../results/hub-blake3-word-scopes-bun-forward.jsonl), [Wago samples](../results/hub-blake3-word-scopes-wago-forward.jsonl).

## Keeping overwritten scratch values in locals

`AS_SIMD_WORD_SCRATCH=1` moves a private 64-bit global write and its readers to a local when straight-line integer code overwrites the global before any call, trap or control-flow boundary. This gives the Wasm optimizer access to the high-word values across inlined helpers. The pass leaves the last write before an observable boundary in the global. The control build uses `AS_SIMD_WORD_SCRATCH=expose` to run the same preparatory inlining and optimization pipeline without the rewrite.

```sh
npm run build:transform
sh corpora/blake3/build.sh /path/to/blake-as scratch
node corpora/blake3/count-allocations.mjs build/corpora/blake3/word-locals-scratch-expose.wasm build/corpora/blake3/word-locals-scratch-1.wasm
```

Use `scratch` as the final argument to either timing runner. Both variants allocate zero managed objects during the 1 MiB hash. The candidate lowered the static count of Wasm global writes from 4,730 to 2,150 and global reads from 3,006 to 1,974. The emitted module shrank from 125,514 to 112,234 bytes.

| Ryzen 7 7800X3D, 1 MiB | Plain SIMD | Upstream SWAR | Scope-aware locals | Matched inlining control | Scratch locals |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 2,011 | 916 | 354.72 | 356.96 | 395.47 |
| JavaScriptCore | 527 | 532 | 136.53 | 137.07 | 163.71 |
| Wago | 2,186 | 906 | 188.54 | 188.74 | 212.72 |

Throughput in MiB/s combines the median rates from opposite module orders. The scratch rewrite gained **10.8% on V8, 19.4% on JavaScriptCore and 12.7% on Wago** against the matched inlining control. [V8 samples](../results/hub-blake3-word-scratch-node-forward.jsonl), [JavaScriptCore samples](../results/hub-blake3-word-scratch-bun-forward.jsonl), [Wago samples](../results/hub-blake3-word-scratch-wago-forward.jsonl).

On the M4 Max, the same Wasm gained **22.8% on V8** (480.78 to 590.37 MiB/s) and **86.7% on JavaScriptCore** (66.16 to 123.50 MiB/s) for the 1 MiB hash. The host was on AC power with background desktop and VM work. Each process order independently gave nearly the same candidate-to-control ratio. [V8 samples](../results/arm64-blake3-word-scratch-node-forward.jsonl), [JavaScriptCore samples](../results/arm64-blake3-word-scratch-bun-forward.jsonl).

## Packed additions and rotations

`AS_SIMD_WORD_ADD32=lanes` computes wrapping adds directly on both 32-bit lanes of each word. `carry` adds the full words and subtracts the carry from the widened sum of their low lanes. Both forms can combine nested vector adds into one three-input word expression when every input already lives in local words. `fused` limits the experiment to those three-input expressions. The transform preserves the intermediate scratch value when a subsequent operand can trap.

`AS_SIMD_WORD_ROTATE32=scalar` maps complementary shifts and lane-contained byte shuffles in recognized unary helpers to two Wasm `i32.rotr` instructions per word.

```sh
npm run build:transform
sh corpora/blake3/build.sh /path/to/blake-as arithmetic
```

Use `arithmetic` as the final argument to either timing runner. The `combined` suite builds and checks both addition forms with scalar lane rotations as well. All measured variants allocate zero managed objects during the 1 MiB hash.

| 1 MiB input, MiB/s | Scratch locals | Fused adds only | Independent lanes | Carry correction | Scalar rotates |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ryzen V8 | 391.93 | 428.11 | 463.08 | 462.75 | 424.46 |
| Ryzen JavaScriptCore | 163.47 | 257.39 | 266.39 | 200.50 | 276.40 |
| Ryzen Wago | 213.19 | 240.98 | 238.63 | 254.82 | 223.60 |
| M4 Max V8 | 589.36 | 704.89 | 728.57 | 674.13 | 576.52 |
| M4 Max JavaScriptCore | 123.75 | 234.70 | 235.33 | 259.83 | 225.06 |

The table combines median throughputs from both module orders. The M4 runs used AC power with background desktop and VM work. Compared with the 112,234-byte scratch build, the fused, independent-lane, and carry builds were 90,966, 82,898, and 86,364 bytes. [Ryzen V8](../results/hub-blake3-arithmetic-node-forward.jsonl), [Ryzen JavaScriptCore](../results/hub-blake3-arithmetic-bun-forward.jsonl), [Ryzen Wago](../results/hub-blake3-arithmetic-wago-forward.jsonl), [M4 V8](../results/arm64-blake3-arithmetic-node-forward.jsonl), [M4 JavaScriptCore](../results/arm64-blake3-arithmetic-bun-forward.jsonl).

| Ryzen 7 7800X3D, 1 MiB, MiB/s | Scratch locals | Independent lanes and rotates | Carry correction and rotates |
| --- | ---: | ---: | ---: |
| V8 | 390.97 | 500.39 | 505.07 |
| JavaScriptCore | 164.84 | 316.66 | 211.48 |
| Wago | 212.77 | 253.61 | 268.43 |

The combined independent-lane and carry modules were 75,730 and 79,196 bytes. Both arithmetic forms reduced module size and improved V8 throughput. JavaScriptCore favored independent lanes, so the x64 preset uses that form there and in V8. The Wago preset uses carry correction. [Ryzen V8](../results/hub-blake3-arithmetic-combined-node-forward.jsonl), [Ryzen JavaScriptCore](../results/hub-blake3-arithmetic-combined-bun-forward.jsonl), [Ryzen Wago](../results/hub-blake3-arithmetic-combined-wago-forward.jsonl).

| M4 Max, 1 MiB, MiB/s | Scratch locals | Independent lanes | Independent lanes and rotates | Carry correction and rotates |
| --- | ---: | ---: | ---: | ---: |
| V8 | 593.60 | 736.45 | 706.70 | 647.60 |
| JavaScriptCore | 122.69 | 236.08 | 276.60 | 313.44 |

On ARM64 the profile chooses independent lanes for V8 and carries plus scalar rotates for JavaScriptCore. The M4 ran on AC power with background VM and desktop activity. [M4 V8](../results/arm64-blake3-arithmetic-combined-node-forward.jsonl), [M4 JavaScriptCore](../results/arm64-blake3-arithmetic-combined-bun-forward.jsonl).

To select the full SIMD-free profile, compile ordinary SIMD source with `AS_SIMD_WORD_ARITHMETIC=1`, its deployment architecture and the engine hint. For example, run the command below after building the pinned corpus to populate its source fixture. The x64 JavaScriptCore profile includes immediate offsets, measured in the next section. Set `AS_SIMD_WORD_IMMEDIATE_OFFSETS=0` to reproduce its arithmetic-only build above.

```sh
AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=jsc AS_SIMD_WORD_ARITHMETIC=1 \
  node_modules/.bin/asc build/corpora/blake3/entry.ts --config none \
  --enable bulk-memory --disable simd -O3 --use USE_SWAR=0 --transform ./transform \
  --exportRuntime -o build/corpora/blake3/arithmetic-profile.wasm
```

## Using literal vector offsets

The immediate-offset rewrite emits 64-bit Wasm loads and stores with literal offsets for eligible 128-bit accesses. Stores keep whole-span trap behavior by writing the higher address first on private memory. BLAKE3 goes from 39 to 5 static `memory.size` instructions and still allocates zero managed objects during a 1 MiB hash.

| Ryzen 7 7800X3D, 1 MiB, MiB/s | Arithmetic control | Immediate offsets |
| --- | ---: | ---: |
| V8 | 502.22 | 509.41 |
| JavaScriptCore | 315.90 | 328.43 |
| Wago | 269.12 | 280.81 |

Build with `sh corpora/blake3/build.sh /path/to/blake-as offsets` and use `offsets` as the final runner argument. The x64 JavaScriptCore arithmetic preset emits its measured candidate byte-for-byte. Set `AS_SIMD_WORD_IMMEDIATE_OFFSETS=1` to select the measured offset schedule for V8 or Wago. [V8 samples](../results/hub-blake3-offsets-node-forward.jsonl), [JavaScriptCore samples](../results/hub-blake3-offsets-bun-forward.jsonl), [Wago samples](../results/hub-blake3-offsets-wago-forward.jsonl).

## Private scratch

The `privacy` suite compares the x64 packed-word arithmetic and literal-offset
build with four variants. `word-private-expose` inlines the word helpers and
runs cleanup. `word-private-inline` adds private scratch localization to the
same build. `word-private-expose-masks` and `word-private-masks` make the
same comparison with the extra inlining limited to mask helpers.
The suite also includes plain SIMD, upstream SWAR, and optimized SIMD.

```sh
sh corpora/blake3/build.sh ../blake-as privacy
python3 ~/benchmark-lock.py --wait --owner 'as-simd: BLAKE3 private scratch' -- \
  node corpora/blake3/run.mjs build/corpora/blake3 forward privacy
```

Repeat with `reverse` and with Bun. Pass `privacy` as the last argument to
the Wago runner. The build checks reference digests before measuring the
64 KiB and 1 MiB hashes.

### M4 Max throughput

The table shows MiB/s for complete 1 MiB hashes. The same Wasm was used in all
three engines, including the x64 packed-word schedule. Each rate combines
median timings from both module orders.

| Engine | Plain SIMD | Packed baseline | Full inline control | Private scratch | Mask inline control | Private scratch with mask inlining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,739 | 728 | 583 | 707 | 583 | 629 |
| JavaScriptCore | 987 | 280 | 290 | 260 | 290 | 288 |
| Wago | 1,497 | 305 | 204 | 385 | 215 | 211 |

With full inlining, private scratch improved the paired V8 and Wago rates
by 21% and 89%. Against the existing packed baseline, it gained 26% on
Wago and lost 3% on V8. JavaScriptCore favored the full-inlining control
over privatization. Plain SIMD led the fallback variants on all three
engines. The M4 ran on AC power with background VM activity.
[Raw samples](privacy-results/arm64).

### Ryzen 7 7800X3D throughput

For the same complete 1 MiB hashes, private scratch raised the matched
full-inlining fallback from 429 to 522 MiB/s on V8, from 326 to 326 on
JavaScriptCore, and from 236 to 302 on Wago. The existing packed baseline
reached 508, 325, and 256 MiB/s respectively. Plain SIMD reached 1,923,
524, and 2,189 MiB/s. [Ryzen samples](privacy-results/x64).

## Scalar chunk batches

The pinned v0.2.0 SIMD compressor also has an automatic GP schedule for
SIMD-free x64 builds. At 1 MiB it reached 1.97×, 2.94× and 3.43× the prior
packed fallback on V8, JavaScriptCore and Wago respectively. [Sources,
absolute throughput and reproduction](scalar-batches).

On ARM64 with SIMD disabled, the automatic profiles reached 1,068 MiB/s
on V8 and 952 MiB/s on Wago at 1 MiB. [ARM64 comparison](scalar-batches#arm64-comparison).

The no-hint SIMD-free build at `-O3` now uses scalar calls for the pinned
compressor, reaching 1,029 MiB/s on V8, 669 on JavaScriptCore, and 948
on Wago at 1 MiB on M4 Max. [Default build comparison](scalar-batches#default-simd-free-build).
