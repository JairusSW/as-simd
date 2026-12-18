# Indexed AssemblyScript SIMD maps

The five programs in [index.ts](index.ts) use ordinary AssemblyScript SIMD
builtins and a `for` loop over vector indices. They cover PCM magnitude,
unsigned saturating brightness, image thresholding, FP32 gain, and FP32 bias.
The transform recognizes 16-byte strides expressed by a shift or multiply,
including an immutable offset local. The SIMD-free path runs the existing
ARM64 packed or scalar-lane stream helper and resumes at the first
unprocessed vector. It preserves vector order and trap behavior for unsafe
overlap and incomplete spans. Shared-memory builds keep the original path.

## M4 Max results

These are input MiB/s for the automatic SIMD-free build at 1 MiB, with
speedup against the previous SIMD-free build in parentheses. Each V8 and
JavaScriptCore comparison ran as a direct pair in both process orders. Wago
rotated all four profiles. The host ran on AC power with active virtualization
and desktop processes. Three control kernels allocated vector intermediates
inside the loop, accounting for the largest ratios.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM magnitude | 24,679 (1.25×) | 26,076 (1.27×) | 13,814 (1.00×) |
| Luma brightness | 20,963 (110.40×) | 22,394 (96.45×) | 11,283 (71.0×) |
| Image threshold | 25,598 (132.87×) | 26,870 (116.32×) | 15,508 (95.1×) |
| FP32 gain | 23,341 (1.40×) | 23,736 (1.46×) | 14,002 (1.22×) |
| FP32 bias | 23,091 (121.95×) | 23,316 (100.42×) | 12,002 (76.0×) |

The four maps other than magnitude improved at 64 KiB on all three
runtimes. The ARM64 profiles now select those operation families by
default in SIMD-free builds. V8 also selects signed 16-bit magnitude,
which gained 1.40× at 64 KiB. At that size magnitude reached 0.98× on
JavaScriptCore and 0.99× on Wago, so those profiles keep their prior
lowering. Set `AS_SIMD_WORD_INDEXED_STREAMS=0` for the control or `1`
to try all supported indexed stream expressions. The automatic SIMD-free
build measured 0.41–0.53× the same source with native SIMD at 1 MiB.
[Raw samples and verified summary](results/arm64.tar.gz).

## Reproduction

Use the repository's `build/twitter.min.json` fixture, or copy
`assembly/__benches__/payloads/twitter.min.json` from the json-as checkout.
The archived input SHA-256 is
`584c28f40d3e00dd6aed43b80cec9f8df9e5c2c9967320f9c41c881fd02c4392`.
The corpus build validates the SIMD-free modules with SIMD disabled and
compares output bytes and traps against the native SIMD build. The Wago
runner independently checks output before it records timing samples.

```sh
npm run build:transform
sh corpora/word-indexed/build.sh arm64
root=build/word-indexed-stream
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: ARM64 indexed SWAR maps' -- \
  sh corpora/word-indexed/measure.sh arm64 build/twitter.min.json "$root/runner/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
```

Extract the archived `results/arm64` directory and pass it to the reporter
to verify the capture against the rebuilt modules.

## Short buffers and ordered tails

The ordered path captures the entire input vector before publishing the
output, checks the last destination lane first, and moves forward one
vector at a time. It computes short buffers, remainders, and overlapping
buffers without allocating vectors. The code-shape check detects any
allocation that reappears in the three affected programs.

At 128 bytes on M4 Max, the table gives input MiB/s and speedup over the
previous indexed lowering. Both variants use the same grouped implementation
for full tiles. Below 256 bytes the grouped path declines the span.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Luma brightness | 6,465 (34.97×) | 9,145 (41.06×) | 396 (3.87×) |
| Image threshold | 6,671 (37.25×) | 9,798 (44.12×) | 403 (3.93×) |
| FP32 bias | 6,640 (36.41×) | 2,301 (11.35×) | 394 (3.84×) |

At 1,008 bytes these maps gained 4.96–6.04× on V8, 3.57–5.84× on
JavaScriptCore, and 1.90–1.91× on Wago. At 1 MiB the range was
0.96–0.99× on V8, 0.85–1.01× on JavaScriptCore, and 1.08–1.12× on
Wago. JavaScriptCore's threshold retains the previous default because
of its 1 MiB regression. The other listed profiles select the ordered
path by default. `AS_SIMD_WORD_INDEXED_TAIL=0` restores the original
tail and `=1` enables the ordered path for every matched indexed map.
The host ran on AC power with background virtualization and desktop
activity. [Raw samples and verified summary](results/arm64-ordered.tar.gz).

To rebuild and verify the separate tail comparison, append `1` to the
corpus build and measurement commands above. Its files use the `ordered`
subdirectory. Set `AS_SIMD_UNARY_MODULES="$root/ordered"` when running the
reporter, and give it `"$root/ordered/results/arm64"` as the results directory.

## Native SIMD scheduling

The native rewrite turns an indexed SIMD map into an ordered count-down
loop with one advancing cursor per buffer. That exposes the same bounds
and overlap checks, load pipelines, and grouped vector stores used for
pointer-based loops. It matches closed SIMD expressions over up to three
loads. The original access order still applies when a span could trap or
when a grouped iteration would change which bytes an overlapping load sees.
The native fixture adds indexed PCM mix, bitmap difference, and RAID parity
to the five single-input programs. [AssemblyScript sources](native.ts).

The table gives geometric means across the eight programs on M4 Max.
The control uses the previous transform with native SIMD enabled, plain
SIMD uses no transform, and hand uses the existing handwritten SIMD
variants. Timings below use the explicit `AS_SIMD_NATIVE_INDEXED_STREAMS=1`
build, which schedules all eight programs. The default is selected per
operation family and runtime.

| Runtime | Size | vs. control | vs. plain SIMD | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 1.11× | 1.29× | 1.16× |
| V8 | 1 MiB | 1.10× | 1.08× | 1.13× |
| JavaScriptCore | 64 KiB | 1.42× | 1.58× | 0.97× |
| JavaScriptCore | 1 MiB | 1.00× | 1.21× | 1.00× |
| Wago | 64 KiB | 1.44× | 1.65× | 1.43× |
| Wago | 1 MiB | 1.38× | 1.63× | 1.40× |

At 1 MiB, Wago reached 56,554–56,922 MiB/s on the five single-input
kernels, 38,022 MiB/s on PCM mix, 38,187 on bitmap difference, and
28,273 on RAID parity. V8 measured 55,995–57,059 MiB/s on the five
single-input kernels. JavaScriptCore measured 94,763–104,984 MiB/s on
those kernels at 64 KiB. The host was on AC power with virtual machine
and desktop activity. [Raw samples and verified summary](results/arm64-native.tar.gz).

The ARM64 Wago defaults select all eight measured patterns. V8 selects
the five single-input families. JavaScriptCore excludes FP32 bias from
the default because it reached 0.92× the control at 1 MiB. Set
`AS_SIMD_NATIVE_INDEXED_STREAMS=0` to restore the previous lowering.
The x64 opt-in modules also passed the output, overlap, and trap checks
on M4 Max. The timing capture covers ARM64.

```sh
npm run build:transform
sh corpora/word-indexed/build-native.sh arm64
root=build/word-indexed-stream
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: native indexed SIMD scheduling' -- \
  sh corpora/word-indexed/measure.sh arm64 build/twitter.min.json "$root/runner/wago" native
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_INDEXED_NATIVE=1 AS_SIMD_UNARY_MODULES="$root/native" \
  node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/native/results/arm64"
```

### Portable indexed builds

The portable sweep builds all eight [named-value kernels](native-locals.ts)
with the same Wasm for both hosts. The control keeps the indexed
addresses. The `cursor` candidate applies
`AS_SIMD_NATIVE_INDEXED_STREAMS=1`. The `grouped` candidate also sets
`AS_SIMD_PORTABLE_STREAMS=1` so the unroller can group multi-input maps.
Both candidates process complete groups in original load and store order.
The stock and handwritten controls use the same [corpus fixtures](native-hand.ts)
as the earlier native measurements.

At 1 MiB on Ryzen 5950X, the grouped version improved all eight
programs across the three engines and both placements. The geometric
means below give aligned / one-byte-offset results, in paired runs
with both module orders.

| Host | Runtime | vs. indexed control | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| Ryzen 5950X | V8 | 1.05× / 1.11× | 1.31× / 1.19× | 1.15× / 1.09× |
| Ryzen 5950X | JavaScriptCore | 1.08× / 1.11× | 1.15× / 1.11× | 1.01× / 1.01× |
| Ryzen 5950X | Wago | 1.65× / 1.47× | 1.73× / 1.56× | 1.06× / 1.03× |
| M4 Max | V8 | 0.96× / 0.97× | 0.96× / 0.84× | 1.02× / 1.00× |
| M4 Max | JavaScriptCore | 1.02× / 0.98× | 1.16× / 1.07× | 1.06× / 1.02× |
| M4 Max | Wago | 1.01× / 1.01× | 1.20× / 1.20× | 1.02× / 1.01× |

Cursor lowering without grouping slowed several AMD64 JavaScriptCore
and Wago multi-input loops. The slowest Wago map at 1 MiB ran at
0.65× the control with one-byte-offset buffers. Grouping kept the
same access order and shared the cursor updates and backedge across
four stores. On M4 Max, grouped PCM mix and bitmap difference reached
0.64–0.81× the indexed control in V8 across the captured sizes and
placements. Cursor lowering alone averaged 0.92–0.94× on M4 Max Wago
at 1 MiB. The sweep's portable schedules remain opt-in.
[Ryzen Wasm, input, and paired samples](results/portable-native-indexed-x64.tar.gz) ·
[M4 Max Wasm, input, and paired samples](results/portable-native-indexed-arm64.tar.gz).

```sh
root=build/portable-native-indexed
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/indexed-twitter.json
atock -t build -- sh -ec '
  npm run build:transform
  sh corpora/word-indexed/portable-native.sh build build/indexed-twitter.json
  GOTOOLCHAIN=go1.27.1 sh corpora/word-indexed/portable-native.sh runner
'
atock -t bench -d 'as-simd: portable indexed SIMD' -e 3m -- \
  sh corpora/word-indexed/portable-native.sh measure arm64 "$root/runner/wago"
for profile in cursor grouped; do
  sh corpora/word-indexed/portable-native.sh report arm64 "$profile"
done
```

On Ryzen, stage the same modules, input, scripts, and
`runner-amd64/wago` with their relative paths. Use `x64` as the
architecture and run the measure command through `atock --on remote`.
To replay either archive, extract it into a directory, set
`AS_SIMD_PORTABLE_INDEXED_DIR` to that directory, and run the two
report commands for its architecture.

### AMD64 pointwise defaults

With `AS_SIMD_TARGET=x64` and `-O3`, the native transform lowers
indexed loops with a small, single-use vector expression over up to
three distinct streams. It leaves neighboring reads, vector division,
and larger expressions to the existing optimizer. The measured
three-input case updates the destination in place. An engine hint
selects the existing backend-specific unroller. The generic AMD64 build
can run on all three engines.

The Ryzen 5950X capture paired the previous and new builds at 1 KiB,
64 KiB, and 1 MiB. The table gives geometric means across eight kernels
at 1 MiB for 64-byte-aligned / one-byte-offset buffers.

| AMD64 profile | Runtime | MiB/s | vs. previous transform | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| Generic | V8 | 32,002 / 28,710 | 1.07× / 1.07× | 1.10× / 1.19× | 1.03× / 1.06× |
| Generic | JavaScriptCore | 38,238 / 31,409 | 1.19× / 1.12× | 1.21× / 1.13× | 0.99× / 1.01× |
| Generic | Wago | 33,322 / 26,940 | 1.64× / 1.41× | 1.77× / 1.56× | 1.07× / 1.03× |
| Engine hint | V8 | 30,153 / 26,787 | 1.05× / 1.12× | 1.15× / 1.24× | 1.04× / 1.12× |
| Engine hint | JavaScriptCore | 37,999 / 30,179 | 1.18× / 1.10× | 1.21× / 1.10× | 1.01× / 1.02× |
| Engine hint | Wago | 33,336 / 25,949 | 1.55× / 1.37× | 1.81× / 1.55× | 1.09× / 1.03× |

All six profiles improved the eight-kernel average at every tested
size and placement. One engine-hinted JavaScriptCore case, PCM
magnitude at 64 KiB and byte offset one, ran at 0.94× its control.
Its optimized function body matched the generic profile, where the
same case reached 1.74×. The fixed-size capture also contains the
per-kernel timings and both module orders.
[AMD64 Wasm, input, and receipts](results/native-indexed-x64.tar.gz).

```sh
atock -t build -- sh -ec '
  npm run build:transform
  sh corpora/word-indexed/native-x64.sh build build/indexed-twitter.json
  GOTOOLCHAIN=go1.27.1 sh corpora/word-indexed/portable-native.sh runner
'
atock -t test -- sh corpora/word-indexed/native-x64.sh verify
atock -t bench -d 'as-simd: AMD64 indexed defaults' -e 2m -- taskset -c 2 sh -ec '
  for profile in generic tuned; do
    sh corpora/word-indexed/native-x64.sh measure "$profile" "$1"
  done
' sh build/portable-native-indexed/runner-amd64/wago
for profile in generic tuned; do
  sh corpora/word-indexed/native-x64.sh report "$profile"
done
```

Generate `build/indexed-twitter.json` with the pinned input command
above. The measurement command runs on AMD64. To replay the archive,
set `AS_SIMD_NATIVE_INDEXED_DIR` to the directory containing its
`input.bin` and run the two report commands. The verification step
checks that the defaults reproduce the measured Wasm. It also tests
cursor wrap in a full 4 GiB memory and partial writes before traps
in signed and unsigned subranges.

### Indexed SIMD with named values

The native rewrite also accepts immutable temporaries inside the loop.
It carries their original initializers into the cursor loop in source
order and rewrites only the indexed load and store addresses. Unknown
calls, mutable locals, and references outside the matched expression
keep the original loop. This lets the same optimizer handle both
inlined operations and code that names its inputs and intermediate
results. [Eight named-value kernels](native-locals.ts).

These are geometric means on M4 Max across the eight kernels, measured
with native SIMD and explicit `AS_SIMD_NATIVE_INDEXED_STREAMS=1`. The
MiB/s column is from the direct pair against plain AssemblyScript.
The control and handwritten ratios come from separate direct pairs.

| Runtime | Input | MiB/s | vs. plain SIMD | vs. previous transform | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 52,244 | 1.24× | 1.11× | 1.15× |
| V8 | 1 MiB | 42,836 | 1.08× | 1.13× | 1.16× |
| JavaScriptCore | 64 KiB | 69,500 | 1.52× | 1.47× | 0.97× |
| JavaScriptCore | 1 MiB | 49,688 | 1.14× | 1.03× | 0.97× |
| Wago | 64 KiB | 39,013 | 1.65× | 1.42× | 1.41× |
| Wago | 1 MiB | 45,478 | 1.67× | 1.42× | 1.41× |

The Wago default emitted the same Wasm byte for byte as its measured
build. V8 and JavaScriptCore use the operation-family selections above.
The capture ran on AC with background VM and compilation activity.
The build checks unaligned pointers, overlaps, boundary traps, and
floating-point special values.
[Raw samples and replay summary](results/arm64-native-locals.tar.gz).

Append `native-locals` to the native build and measurement commands
above. For replay, set `AS_SIMD_UNARY_MODULES="$root/native-locals"`
and pass `"$root/native-locals/results/arm64"` to the reporter.

### Native SIMD over a buffer subrange

The native pass also accepts a nonzero starting index and an exclusive
end. Both bounds must be integer parameters of the same type as the
index. It evaluates the original signed or unsigned comparison before
taking the unsigned distance, then starts the stream cursors at the
first vector. The unrolled and ordered paths keep the same memory
accesses, including when the scaled starting index wraps. The direct
range tests cover negative signed indices, empty and inverted ranges,
crossing zero, overlap, and partial writes before a trap.
[Range kernels](native-range-kernels.ts) · [Benchmark wrappers](native-ranges.ts).

The benchmark wrappers start at block 19 and exercise eight maps over
the specified input length. These are M4 Max geometric means with
cursor lowering explicitly enabled. Wago's default module is
byte-identical to the measured build. The V8 default selects five of
the measured bodies, and JavaScriptCore selects seven. The manifest
lists the matching bodies.

| Runtime | Size | Output MiB/s | vs. plain SIMD | vs. previous transform | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 58,562 | 1.28× | 1.11× | 1.16× |
| V8 | 1 MiB | 47,267 | 1.08× | 1.10× | 1.09× |
| JavaScriptCore | 64 KiB | 80,753 | 1.80× | 1.69× | 0.96× |
| JavaScriptCore | 1 MiB | 48,000 | 1.12× | 1.01× | 1.01× |
| Wago | 64 KiB | 42,074 | 1.63× | 1.42× | 1.42× |
| Wago | 1 MiB | 48,509 | 1.66× | 1.40× | 1.40× |

At 1 MiB Wago cleared 1.5× plain SIMD on all five single-input maps
and beat handwritten SIMD on all eight programs. Its PCM magnitude
reached 61,161 MiB/s, 1.99× plain SIMD. The direct JavaScript ratios
against the previous transform and handwritten SIMD come from
separate pairs. The M4 ran on AC with background indexing and desktop
activity. [Raw timings](results/native-ranges/arm64.tar.gz),
[per-kernel summary](results/native-ranges/summary.jsonl),
[module hashes and default identity](results/native-ranges/manifest.json).

Use revision `3a72711b` and append `native-ranges` to the native build
and measurement commands above. For replay,
set `AS_SIMD_UNARY_MODULES="$root/native-ranges"` and pass the directory
containing the extracted samples to the reporter.

The native matcher also visits indexed loops in nested statement
blocks, including loops inside a range check. It replaces the loop
in its enclosing block so the original condition still controls
whether the loop runs. When a local can hide a function parameter,
the matcher limits itself to the function body. The range fixture
checks both forms and compares exact memory after overlapping writes
and traps.

### Byte offsets

The ARM64 Wago speed profile schedules
`for (let offset: u32 = start; offset < end; offset += 16)` and equivalent
`usize` and `i32` loops on wasm32. The pass rounds the byte distance up to the number
of complete vector accesses performed by the original loop. An end above
`0xfffffff0` for unsigned offsets or `0x7ffffff0` for signed offsets
uses the original loop because its offset can wrap. The usual
cursor bounds and overlap checks also apply. Set
`AS_SIMD_NATIVE_BYTE_STRIDE=0` to disable the rule. The JavaScript profiles
keep this experiment opt-in. Set both `AS_SIMD_NATIVE_INDEXED_STREAMS=1`
and `AS_SIMD_NATIVE_BYTE_STRIDE=1` to reproduce the all-kernel candidate.
[AssemblyScript kernels](native-byte-kernels.ts) · [Benchmark wrappers](native-bytes.ts).

These M4 Max rates are geometric means across the eight maps. JavaScript
rates against plain SIMD use a separate direct pair from the previous
transform comparison.

| Runtime | Input | MiB/s | vs. plain SIMD | vs. previous transform |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 55,461 | 1.18× | 1.09× |
| V8 | 1 MiB | 39,731 | 1.04× | 1.07× |
| JavaScriptCore | 64 KiB | 71,047 | 1.70× | 1.34× |
| JavaScriptCore | 1 MiB | 45,168 | 1.15× | 1.01× |
| Wago | 64 KiB | 39,871 | 1.45× | 1.34× |
| Wago | 1 MiB | 40,504 | 1.39× | 1.26× |

Wago improved all eight maps against the previous profile at both sizes.
At 1 MiB the individual gains ranged from 1.10× for RAID parity to 1.33×
for thresholding, which reached 1.81× plain SIMD. The threshold, luma
brightness, and vector gain maps all reached at least 1.50× plain SIMD
at that size. The direct checks cover unsigned
offsets, partial final vectors, overlap, and writes before a trap,
including an offset that wraps near the top of the address space.
[Archived Wasm and raw timing receipts](results/native-bytes/arm64.tar.gz),
[hashes](results/native-bytes/sha256.txt), [summary](results/native-bytes/summary.jsonl).

```sh
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/word-indexed/build-native.sh arm64 native-bytes
'
atock -t bench -d 'as-simd: byte-offset maps' -e 4m -- \
  sh corpora/word-indexed/measure.sh arm64 build/twitter.min.json "$WAGO_RUNNER" native-bytes
root=build/word-indexed-stream/native-bytes
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_INDEXED_NATIVE=1 AS_SIMD_UNARY_MODULES="$root" \
  node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
```

#### Byte offsets without SIMD

The ARM64 speed profiles lower the same byte ranges to packed integer
or scalar floating-point loops when Wasm SIMD is disabled. Set
`AS_SIMD_WORD_BYTE_STRIDE=0` to restore the previous SIMD-free lowering.
Both the checked ordered tail and the option that resumes the original
loop retain the byte stride. The range check compares output memory and
trap behavior against the original SIMD source, including negative
signed starts and casts written as `<usize>offset` or `offset as usize`.

These M4 Max rates are geometric means across the eight maps. MiB/s
comes from the plain SIMD pair, and the previous SIMD-free comparison
has its own control and timings on the JavaScript engines.

| Runtime | Input | MiB/s | vs. previous SIMD-free | vs. plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 21,202 | 65.27× | 0.44× |
| V8 | 1 MiB | 21,162 | 65.12× | 0.47× |
| JavaScriptCore | 64 KiB | 22,019 | 56.64× | 0.48× |
| JavaScriptCore | 1 MiB | 21,931 | 55.34× | 0.50× |
| Wago | 64 KiB | 10,867 | 42.17× | 0.39× |
| Wago | 1 MiB | 11,209 | 41.49× | 0.38× |

The shipped defaults match the archived `auto.wasm` files byte for byte.
[Archived Wasm and raw timing receipts](results/swar-bytes/arm64.tar.gz),
[hashes](results/swar-bytes/sha256.txt), [summary](results/swar-bytes/summary.jsonl).

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  sh corpora/word-indexed/build.sh arm64 bytes
'
atock -t bench -d 'as-simd: SIMD-free byte-offset maps' -e 4m -- \
  sh corpora/word-indexed/measure.sh arm64 build/twitter.min.json "$WAGO_RUNNER" swar-bytes
root=build/word-indexed-stream/swar-bytes
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_INDEXED_NATIVE=1 AS_SIMD_UNARY_MODULES="$root" \
  node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
```

### SIMD-free buffer subranges

The packed unary, floating-point, and multi-input maps use the same
signed or unsigned range proof. They rebase each pointer to the first
vector and pass the remaining count to the existing SWAR helper.
The default ordered tail reads the whole input vector and preserves
the vector store's trap boundary. When the ordered tail is explicitly
disabled, the original loop resumes at the original start plus the
number of complete blocks the helper processed.

The eight range kernels passed the output checks in both tail modes,
including empty ranges, signed indices crossing zero, overlap, and
writes before traps. Their default exports contain no allocation calls.
All three ARM64 default modules match the explicitly enabled builds
byte for byte and validate with SIMD and relaxed SIMD disabled.

These M4 Max rates are geometric means across the eight workloads.
The SIMD-free control uses the previous transform path with indexed
lowering disabled. The JavaScript rates come from the pair against
plain SIMD. Wago times all four profiles in the same rounds.

| Runtime | Size | Output MiB/s | vs. SIMD-free control | vs. plain SIMD | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,367 | 63.36× | 0.46× | 0.42× |
| V8 | 1 MiB | 19,999 | 62.28× | 0.48× | 0.48× |
| JavaScriptCore | 64 KiB | 21,420 | 56.89× | 0.50× | 0.27× |
| JavaScriptCore | 1 MiB | 21,033 | 54.23× | 0.51× | 0.46× |
| Wago | 64 KiB | 12,238 | 47.30× | 0.50× | 0.43× |
| Wago | 1 MiB | 12,894 | 48.34× | 0.49× | 0.41× |

V8 FP32 gain reached 24,928 MiB/s and 124.13× its SIMD-free
control at 64 KiB in separate pairs. The M4 ran on AC with indexing
and desktop activity. [Raw timings](results/swar-ranges/arm64.tar.gz),
[per-kernel summary](results/swar-ranges/summary.jsonl),
[module hashes](results/swar-ranges/manifest.json).

At revision `37e6a729`, build with `sh corpora/word-indexed/build.sh arm64 ranges`
and append `ranges` to the measurement command above. For replay,
set `AS_SIMD_UNARY_MODULES="$root/ranges"` and use the directory
containing the extracted samples.

### SIMD-free wrapping arithmetic and rounded averages

The ARM64 profiles recognize ordinary indexed loops that combine two
or three vector streams with wrapping integer add and subtract, rounded
unsigned byte and halfword averages, or bitwise operations around those
results. The generated loop reuses the `v64` packed arithmetic. The
ordered tail reads each full input vector before writing and preserves
the original loop's behavior for overlapping spans and memory traps.

The subrange fixture covers 8-, 16-, 32-, and 64-bit lanes, named and
inline loads, and repeated use of one stream. It compares the ordered
and default lowerings against the native SIMD reference and validates
the generated Wasm with both SIMD features disabled.

```sh
npm run build:transform
sh corpora/word-indexed/build.sh arm64 ranges
export AS_SIMD_EQUAL_INPUT_SUITE=equal-indexed-swar
sh corpora/bulk-memory/equal-inputs.sh arm64 build
atock -t bench -d 'as-simd: indexed PCM residual and luma blend' -- \
  sh corpora/bulk-memory/equal-inputs.sh arm64 measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
for layout in separate equal; do
  if [ "$layout" = equal ]; then export AS_SIMD_INPUT_ALIAS=equal
  else unset AS_SIMD_INPUT_ALIAS; fi
  AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
    build/twitter.min.json "build/equal-indexed-swar/results/arm64/$layout"
done
```

The benchmark builds the same indexed PCM residual and luma blend with
plain SIMD, the previous SIMD-free lowering, and the optimized SIMD-free
lowering. It also includes handwritten SIMD and an unchanged bitwise map
as controls.

On M4 Max at 1 MiB with disjoint inputs, the optimized build produced
the following input throughputs. The JavaScript throughput column uses
the direct pair with plain SIMD. Wago timed all four profiles in the
same rounds.

| Runtime | Kernel | Optimized SWAR (MiB/s) | vs. prior SWAR | vs. plain SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | PCM residual | 20,982 | 105.77× | 0.57× | 0.59× |
| V8 | Luma blend | 13,466 | 67.97× | 0.36× | 0.38× |
| JavaScriptCore | PCM residual | 21,799 | 93.68× | 0.58× | 0.59× |
| JavaScriptCore | Luma blend | 14,064 | 60.33× | 0.39× | 0.38× |
| Wago | PCM residual | 12,209 | 76.62× | 0.48× | 0.43× |
| Wago | Luma blend | 6,645 | 41.87× | 0.25× | 0.24× |

The old fallback allocated vector objects in the hot loop. The packed
build removes those allocations and retains the ordered tail. With both
inputs pointing to the same span, the optimized build measured
43.77–121.89× the old fallback and 0.26–0.54× plain SIMD at 1 MiB.
Both 64 KiB and 1 MiB captures ran in both module orders. The host was
on AC power with a background VM and build activity.
[Raw samples and replayed summaries](results/indexed-arithmetic-arm64.tar.gz).

The pointer-walking versions of those kernels use three cursors in
`while (blocks--)` loops. Set `AS_SIMD_WORD_CURSOR_ARITHMETIC=1` to
try the packed lowering, or use `AS_SIMD_EQUAL_INPUT_SUITE=equal-cursor-swar`
in the commands above and substitute `equal-cursor-swar` in the results
path. The build checks the native and packed arithmetic on overlapping
spans and at the memory boundary.

### SIMD-free indexed loops with named values

The SIMD-free transform also recognizes named immutable values in an
indexed single-input map. Each temporary must be used once in the
matched expression. An unused initializer may contain a trapping load,
so that case keeps the original loop. The packed helper reads and
writes Wasm integer or floating-point scalars and keeps the ordered
fallback for inputs whose spans might trap or overlap unsafely.

The [five-kernel SIMD-free fixture](swar-locals.ts) reuses the same
AssemblyScript sources as the native fixture. The build checks that
the explicit ordered path allocates no vector objects and that all
SIMD-free binaries validate with both SIMD features disabled.

At 1 MiB on M4 Max, the geometric means across the five kernels were:

| Runtime | Optimized SIMD-free MiB/s | vs. previous SIMD-free profile | vs. same-source native SIMD |
| --- | ---: | ---: | ---: |
| V8 | 22,721 | 73.53× | 0.49× |
| JavaScriptCore | 23,862 | 62.48× | 0.49× |
| Wago | 13,457 | 53.44× | 0.49× |

The throughput column comes from the native SIMD comparison. The
geometric means against the previous SIMD-free profile at 128 bytes
were 23.41×, 15.45×, and 2.81× respectively. Every kernel improved
at all three tested sizes. The host ran on AC with background VM and
compilation activity.

The ARM64 defaults for these named-value patterns emit the measured
allocation-free binaries byte for byte. Set
`AS_SIMD_WORD_INDEXED_STREAMS=0` to restore the previous path.
[Raw samples and replay summary](results/arm64-swar-locals.tar.gz).

```sh
npm run build:transform
sh corpora/word-indexed/build.sh arm64 locals
root=build/word-indexed-stream
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: indexed SWAR with named values' -- \
  sh corpora/word-indexed/measure.sh arm64 build/twitter.min.json "$root/runner/wago" locals
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_UNARY_MODULES="$root/locals" \
  node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/locals/results/arm64"
```

### Packed multi-input maps

The indexed SIMD-free transform also matches bitwise expressions
over two or three input streams, including XOR into the old destination
and three-input bitselect. It recognizes signed saturating add and
subtract in byte and halfword lanes. Separate 64-bit words carry the
two halves of each vector. The ordered path snapshots the inputs before
storing the high destination half first, preserving the original vector
store's trap behavior.

The fast loop checks the full spans and rejects forward overlap that
could feed a store into a later load. Wago stages each word's computation
and store on that path to limit the number of live GP registers.

Append `multi` to the corpus build and measurement commands above. The
eight-kernel fixture adds PCM mix, bitmap difference, and RAID parity
to the five single-input controls. The SIMD-free control sets
`AS_SIMD_WORD_INDEXED_MULTI=0` so the comparison isolates the three new
maps. Set `AS_SIMD_INDEXED_NATIVE=1` and
`AS_SIMD_UNARY_MODULES="$root/multi"` when reporting
`"$root/multi/results/arm64"`.

The ARM64 speed profiles select this lowering for indexed maps with
named immutable values. The build checks that those defaults emit the
measured Wasm byte for byte. Wago uses two-vector groups with staged
stores. Its allocator rejected versions that kept the group's packed
results live through the last load.

At 1 MiB on M4 Max, the geometric means below cover the three
multi-input kernels. Throughput is input MiB/s against the same-source
native SIMD pair. Speedups use the SIMD-free control, which already
enables the single-input schedules.

| Runtime | Optimized SIMD-free MiB/s | vs. SIMD-free control | vs. native SIMD |
| --- | ---: | ---: | ---: |
| V8 | 13,949 | 46.77× | 0.41× |
| JavaScriptCore | 14,627 | 40.96× | 0.41× |
| Wago | 10,822 | 43.57× | 0.45× |

At 128 bytes the corresponding gains over the SIMD-free control
were 20.31×, 7.67×, and 2.87×. At 64 KiB they were 51.02×, 44.92×,
and 42.33×. The host ran on AC with a background VM and build activity.
[Raw results and replay summary](results/arm64-swar-multi.tar.gz).
